import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { EntityIdSchema, type WorldSourceConfig } from "@zerostory/schema";
import { z } from "zod";
import { confinePath, writeFileAtomic } from "../fs-security.ts";
import { probeAudioBuffer } from "../media/image-probe.ts";

const ELEVENLABS_BASE_URL = "https://api.elevenlabs.io";
const DEFAULT_MIN_CREDITS = 1_000;
const DEFAULT_MAX_TRACK_BYTES = 2 * 1024 * 1024; // 2 MB
const MAX_RETRIES_PER_TRACK = 1;

export const AudioPromptTrackSchema = z.object({
  tag: EntityIdSchema,
  kind: z.enum(["bgm", "sfx"]),
  prompt: z.string().min(1).max(1000),
  durationSeconds: z.number().min(0.5).max(30),
  loop: z.boolean().optional(),
  promptInfluence: z.number().min(0).max(1).optional(),
});
export type AudioPromptTrack = z.infer<typeof AudioPromptTrackSchema>;

const AudioPromptMapEntrySchema = AudioPromptTrackSchema.omit({ tag: true });

export interface ElevenLabsCredits {
  characterCount: number;
  characterLimit: number;
  remainingCredits: number;
  tier?: string;
}

export interface ElevenLabsGeneratedFile {
  tag: string;
  kind: "bgm" | "sfx";
  status: "generated" | "skipped" | "planned";
  endpoint?: "music" | "sound-generation";
  path: string;
  bytes: number;
  sha256?: string;
  normalized?: boolean;
  loop: boolean;
}

export interface ElevenLabsGenerateOptions {
  apiKey?: string;
  promptsPath?: string;
  skipExisting?: boolean;
  only?: ReadonlyArray<string>;
  dryRun?: boolean;
  minRemainingCredits?: number;
  maxBytesPerTrack?: number;
  normalizeLoudness?: boolean;
  fetchImpl?: typeof fetch;
  onStatus?: (message: string) => void;
}

export interface ElevenLabsGenerateResult {
  provider: "elevenlabs";
  dryRun: boolean;
  outDir: string;
  promptsPath: string;
  creditsBefore: ElevenLabsCredits;
  creditsAfter: ElevenLabsCredits;
  creditsSpent: number;
  sufficientCredits: boolean;
  files: ElevenLabsGeneratedFile[];
}

export function loadAudioPromptManifest(
  worldDir: string,
  explicitPath?: string,
): { promptsPath: string; tracks: AudioPromptTrack[] } {
  const candidates = explicitPath
    ? [explicitPath]
    : ["data/audio-prompts.json", "audio-prompts.json"];

  let resolvedAbs: string | null = null;
  for (const rel of candidates) {
    const safeAbs = confinePath(worldDir, rel, "audio prompts manifest");
    if (existsSync(safeAbs)) {
      resolvedAbs = safeAbs;
      break;
    }
  }

  if (!resolvedAbs) {
    throw new Error(
      `Missing audio prompts manifest. Expected "${candidates.join('" or "')}" inside the world directory (or pass --prompts <path>).`,
    );
  }

  const raw = JSON.parse(readFileSync(resolvedAbs, "utf8")) as unknown;
  let tracks: AudioPromptTrack[];
  if (Array.isArray(raw)) {
    tracks = z.array(AudioPromptTrackSchema).min(1).parse(raw);
  } else if (raw && typeof raw === "object" && "tracks" in raw) {
    const obj = z.object({ tracks: z.array(AudioPromptTrackSchema).min(1) }).parse(raw);
    tracks = obj.tracks;
  } else if (raw && typeof raw === "object") {
    const rec = z.record(EntityIdSchema, AudioPromptMapEntrySchema).parse(raw);
    tracks = Object.entries(rec).map(([tag, entry]) => ({ tag, ...entry }));
    if (tracks.length === 0) {
      throw new Error("Audio prompts manifest contains no tracks.");
    }
  } else {
    throw new Error("Invalid audio prompts manifest format.");
  }

  const seen = new Set<string>();
  for (const t of tracks) {
    if (seen.has(t.tag)) {
      throw new Error(`Duplicate audio prompt tag "${t.tag}" in ${resolvedAbs}.`);
    }
    seen.add(t.tag);
  }

  return { promptsPath: resolvedAbs, tracks };
}

export async function fetchElevenLabsCredits(
  apiKey: string,
  fetchImpl: typeof fetch = fetch,
): Promise<ElevenLabsCredits> {
  const res = await fetchImpl(`${ELEVENLABS_BASE_URL}/v1/user/subscription`, {
    method: "GET",
    headers: {
      "xi-api-key": apiKey,
      Accept: "application/json",
    },
  });
  if (!res.ok) {
    throw new Error(
      `ElevenLabs subscription check failed (HTTP ${res.status}). Check ELEVENLABS_API_KEY and account status.`,
    );
  }
  const body = (await res.json()) as {
    character_count?: unknown;
    character_limit?: unknown;
    tier?: unknown;
  };
  const characterCount =
    typeof body.character_count === "number" && Number.isFinite(body.character_count)
      ? body.character_count
      : 0;
  const characterLimit =
    typeof body.character_limit === "number" && Number.isFinite(body.character_limit)
      ? body.character_limit
      : 0;
  return {
    characterCount,
    characterLimit,
    remainingCredits: Math.max(0, characterLimit - characterCount),
    ...(typeof body.tier === "string" ? { tier: body.tier } : {}),
  };
}

function isFfmpegAvailable(): boolean {
  try {
    const res = Bun.spawnSync(["ffmpeg", "-version"], { stdout: "ignore", stderr: "ignore" });
    return res.exitCode === 0;
  } catch {
    return false;
  }
}

function normalizeMp3WithFfmpeg(inputBuf: Buffer, kind: "bgm" | "sfx"): Buffer | null {
  const tmpDir = mkdtempSync(join(tmpdir(), "zs-el-norm-"));
  try {
    const inPath = join(tmpDir, "in.mp3");
    const outPath = join(tmpDir, "out.mp3");
    writeFileSync(inPath, inputBuf);
    const filter =
      kind === "bgm" ? "loudnorm=I=-16:TP=-1.5:LRA=11" : "loudnorm=I=-14:TP=-1.5:LRA=9";
    const res = Bun.spawnSync(
      [
        "ffmpeg",
        "-y",
        "-hide_banner",
        "-loglevel",
        "error",
        "-i",
        inPath,
        "-af",
        filter,
        "-ar",
        "44100",
        "-b:a",
        "128k",
        "-f",
        "mp3",
        outPath,
      ],
      { stdout: "ignore", stderr: "pipe" },
    );
    if (res.exitCode !== 0 || !existsSync(outPath)) {
      return null;
    }
    return readFileSync(outPath);
  } finally {
    rmSync(tmpDir, { recursive: true, force: true });
  }
}

function scrubSecretText(text: string, apiKey: string): string {
  let cleaned = text;
  if (apiKey.length >= 4) {
    cleaned = cleaned.replaceAll(apiKey, "[REDACTED]");
  }
  return cleaned.replace(/\bsk_[A-Za-z0-9_-]{8,}\b/g, "[REDACTED]");
}

async function callEndpointWithRetry(
  url: string,
  apiKey: string,
  payload: Record<string, unknown>,
  fetchImpl: typeof fetch,
): Promise<{ ok: true; buffer: Buffer } | { ok: false; status: number; detail: string }> {
  let lastStatus = 0;
  let lastDetail = "Unknown network error";

  for (let attempt = 0; attempt <= MAX_RETRIES_PER_TRACK; attempt++) {
    try {
      const res = await fetchImpl(url, {
        method: "POST",
        headers: {
          "xi-api-key": apiKey,
          "Content-Type": "application/json",
          Accept: "audio/mpeg",
        },
        body: JSON.stringify(payload),
      });
      if (res.ok) {
        const arrBuf = await res.arrayBuffer();
        return { ok: true, buffer: Buffer.from(arrBuf) };
      }
      lastStatus = res.status;
      // Read brief error snippet and strictly scrub any credential echoes
      const text = scrubSecretText((await res.text().catch(() => "")).slice(0, 240), apiKey);
      lastDetail = text || `HTTP ${res.status}`;
      // Retry only on transient rate-limit / server errors
      const retryable = res.status === 429 || res.status >= 500;
      if (!retryable || attempt >= MAX_RETRIES_PER_TRACK) {
        return { ok: false, status: lastStatus, detail: lastDetail };
      }
    } catch (err) {
      lastStatus = 0;
      lastDetail = scrubSecretText(err instanceof Error ? err.message : String(err), apiKey);
      if (attempt >= MAX_RETRIES_PER_TRACK) {
        return { ok: false, status: lastStatus, detail: lastDetail };
      }
    }
  }
  return { ok: false, status: lastStatus, detail: lastDetail };
}

async function synthesizeTrackViaElevenLabs(
  track: AudioPromptTrack,
  apiKey: string,
  fetchImpl: typeof fetch,
): Promise<{ buffer: Buffer; endpoint: "music" | "sound-generation" }> {
  if (track.kind === "bgm") {
    const musicUrl = `${ELEVENLABS_BASE_URL}/v1/music?output_format=mp3_44100_128`;
    const musicRes = await callEndpointWithRetry(
      musicUrl,
      apiKey,
      {
        prompt: track.prompt,
        music_length_ms: Math.round(track.durationSeconds * 1000),
        force_instrumental: true,
      },
      fetchImpl,
    );
    if (musicRes.ok) {
      return { buffer: musicRes.buffer, endpoint: "music" };
    }
    // Fall back to looping sound-generation if /v1/music is unavailable or rejected
    if (
      musicRes.status === 400 ||
      musicRes.status === 402 ||
      musicRes.status === 403 ||
      musicRes.status === 404 ||
      musicRes.status === 422
    ) {
      const sfxUrl = `${ELEVENLABS_BASE_URL}/v1/sound-generation?output_format=mp3_44100_128`;
      const fallbackRes = await callEndpointWithRetry(
        sfxUrl,
        apiKey,
        {
          text: track.prompt,
          duration_seconds: Math.min(22, track.durationSeconds),
          loop: track.loop ?? true,
          prompt_influence: track.promptInfluence ?? 0.45,
        },
        fetchImpl,
      );
      if (fallbackRes.ok) {
        return { buffer: fallbackRes.buffer, endpoint: "sound-generation" };
      }
      throw new Error(
        `ElevenLabs BGM generation failed for "${track.tag}" (music HTTP ${musicRes.status}; sound-generation fallback HTTP ${fallbackRes.status}: ${fallbackRes.detail}).`,
      );
    }
    throw new Error(
      `ElevenLabs BGM generation failed for "${track.tag}" (HTTP ${musicRes.status}: ${musicRes.detail}).`,
    );
  }

  const sfxUrl = `${ELEVENLABS_BASE_URL}/v1/sound-generation?output_format=mp3_44100_128`;
  const sfxRes = await callEndpointWithRetry(
    sfxUrl,
    apiKey,
    {
      text: track.prompt,
      duration_seconds: Math.min(22, track.durationSeconds),
      ...(track.loop !== undefined ? { loop: track.loop } : {}),
      prompt_influence: track.promptInfluence ?? 0.45,
    },
    fetchImpl,
  );
  if (!sfxRes.ok) {
    throw new Error(
      `ElevenLabs SFX generation failed for "${track.tag}" (HTTP ${sfxRes.status}: ${sfxRes.detail}).`,
    );
  }
  return { buffer: sfxRes.buffer, endpoint: "sound-generation" };
}

export async function generateElevenLabsAudio(
  worldDir: string,
  world: WorldSourceConfig,
  options: ElevenLabsGenerateOptions = {},
): Promise<ElevenLabsGenerateResult> {
  const apiKey = (options.apiKey ?? process.env.ELEVENLABS_API_KEY ?? "").trim();
  if (!apiKey) {
    throw new Error(
      "Missing ELEVENLABS_API_KEY environment variable. Set it in your environment or .env file.",
    );
  }

  const fetchImpl = options.fetchImpl ?? fetch;
  const minRemainingCredits = options.minRemainingCredits ?? DEFAULT_MIN_CREDITS;
  const maxBytesPerTrack = Math.min(
    options.maxBytesPerTrack ?? DEFAULT_MAX_TRACK_BYTES,
    world.media?.maxAudioBytes ?? 5_242_880,
  );
  const dryRun = options.dryRun ?? false;
  const skipExisting = options.skipExisting ?? false;

  const { promptsPath, tracks: allTracks } = loadAudioPromptManifest(worldDir, options.promptsPath);

  let selectedTracks = allTracks;
  if (options.only && options.only.length > 0) {
    const onlySet = new Set(options.only);
    const known = new Set(allTracks.map((t) => t.tag));
    for (const tag of onlySet) {
      if (!known.has(tag)) {
        throw new Error(`Unknown audio tag "${tag}" in --only filter.`);
      }
    }
    selectedTracks = allTracks.filter((t) => onlySet.has(t.tag));
  }

  const outDir = confinePath(worldDir, "assets/audio", "assets/audio");
  const creditsBefore = await fetchElevenLabsCredits(apiKey, fetchImpl);
  const sufficientCredits = creditsBefore.remainingCredits >= minRemainingCredits;

  options.onStatus?.(
    `ElevenLabs credits remaining: ${creditsBefore.remainingCredits.toLocaleString()} / ${creditsBefore.characterLimit.toLocaleString()} (used ${creditsBefore.characterCount.toLocaleString()})`,
  );

  if (dryRun) {
    const plannedFiles: ElevenLabsGeneratedFile[] = selectedTracks.map((track) => {
      const relPath = `assets/audio/${track.tag}.mp3`;
      const absPath = confinePath(worldDir, relPath, relPath);
      const exists = existsSync(absPath);
      return {
        tag: track.tag,
        kind: track.kind,
        status: skipExisting && exists ? "skipped" : "planned",
        path: relPath,
        bytes: exists ? statSync(absPath).size : 0,
        loop: track.loop ?? track.kind === "bgm",
      };
    });
    return {
      provider: "elevenlabs",
      dryRun: true,
      outDir,
      promptsPath,
      creditsBefore,
      creditsAfter: creditsBefore,
      creditsSpent: 0,
      sufficientCredits,
      files: plannedFiles,
    };
  }

  if (!sufficientCredits) {
    throw new Error(
      `Aborting ElevenLabs generation: remaining credits (${creditsBefore.remainingCredits}) are below safety floor (${minRemainingCredits}).`,
    );
  }

  mkdirSync(outDir, { recursive: true });
  const canNormalize = (options.normalizeLoudness ?? true) && isFfmpegAvailable();
  const files: ElevenLabsGeneratedFile[] = [];

  for (const track of selectedTracks) {
    const relPath = `assets/audio/${track.tag}.mp3`;
    const absPath = confinePath(outDir, `${track.tag}.mp3`, relPath);
    const loop = track.loop ?? track.kind === "bgm";

    if (skipExisting && existsSync(absPath)) {
      const existingBuf = readFileSync(absPath);
      files.push({
        tag: track.tag,
        kind: track.kind,
        status: "skipped",
        path: relPath,
        bytes: existingBuf.byteLength,
        sha256: createHash("sha256").update(existingBuf).digest("hex"),
        loop,
      });
      continue;
    }

    const { buffer: rawBuf, endpoint } = await synthesizeTrackViaElevenLabs(
      track,
      apiKey,
      fetchImpl,
    );

    let finalBuf = rawBuf;
    let normalized = false;
    if (canNormalize) {
      const normBuf = normalizeMp3WithFfmpeg(rawBuf, track.kind);
      if (normBuf && normBuf.byteLength > 0) {
        finalBuf = normBuf;
        normalized = true;
      }
    }

    if (finalBuf.byteLength >= maxBytesPerTrack) {
      throw new Error(
        `Generated audio "${track.tag}" (${finalBuf.byteLength} bytes) exceeds max track size (${maxBytesPerTrack} bytes).`,
      );
    }
    probeAudioBuffer(finalBuf, "mp3", maxBytesPerTrack);
    writeFileAtomic(absPath, finalBuf);

    files.push({
      tag: track.tag,
      kind: track.kind,
      status: "generated",
      endpoint,
      path: relPath,
      bytes: finalBuf.byteLength,
      sha256: createHash("sha256").update(finalBuf).digest("hex"),
      normalized,
      loop,
    });
  }

  let creditsAfter = creditsBefore;
  try {
    creditsAfter = await fetchElevenLabsCredits(apiKey, fetchImpl);
  } catch {
    // Keep creditsBefore if post-check temporarily fails
  }
  const creditsSpent = Math.max(0, creditsBefore.remainingCredits - creditsAfter.remainingCredits);

  return {
    provider: "elevenlabs",
    dryRun: false,
    outDir,
    promptsPath,
    creditsBefore,
    creditsAfter,
    creditsSpent,
    sufficientCredits,
    files,
  };
}
