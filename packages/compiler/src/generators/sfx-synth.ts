import { createHash } from "node:crypto";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import type { AudioSfxPreset, WorldSourceConfig } from "@zerostory/schema";
import { confinePath, writeFileAtomic } from "../fs-security.ts";
import { probeAudioBuffer } from "../media/image-probe.ts";

/**
 * Deterministic, zero-dependency 16-bit mono PCM `.wav` synthesizer intended for
 * **mock / placeholder / test** audio during world authoring and automated checks.
 *
 * Production worlds should supply real `.mp3`, `.ogg`, or `.wav` assets created
 * with dedicated sound tools (e.g., ElevenLabs or sound libraries) under
 * `assets/audio/<tag>.<ext>`, just as production imagery can come from PixelLab.
 */

const AMBIENT_PRESETS = new Set<AudioSfxPreset>(["rain", "wind", "waves", "hum", "storm"]);

const DEFAULT_DURATION_SEC: Record<AudioSfxPreset, number> = {
  rain: 2.4,
  wind: 2.4,
  waves: 2.4,
  hum: 2.0,
  storm: 2.4,
  click: 0.08,
  confirm: 0.18,
  danger: 0.45,
  chime: 0.55,
  victory: 0.75,
  failure: 0.75,
};

export interface SynthesizeWavOptions {
  preset: AudioSfxPreset;
  seed: string;
  durationSec?: number;
  sampleRate?: number;
  loop?: boolean;
}

export interface SingleSfxTrackInput {
  tag: string;
  preset: AudioSfxPreset;
  seed?: string;
  durationSec?: number;
  sampleRate?: number;
  loop?: boolean;
}

export interface GeneratedAudioFile {
  tag: string;
  path: string;
  preset: AudioSfxPreset;
  bytes: number;
  sha256: string;
  loop: boolean;
}

export function isAmbientPreset(preset: AudioSfxPreset): boolean {
  return AMBIENT_PRESETS.has(preset);
}

function hashSeed(input: string): number {
  let h = 2166136261;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function encodeWavPcm16Mono(samples: Float32Array, sampleRate: number): Uint8Array {
  const numSamples = samples.length;
  const dataBytes = numSamples * 2;
  const buf = new ArrayBuffer(44 + dataBytes);
  const view = new DataView(buf);

  const writeAscii = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i++) {
      view.setUint8(offset + i, str.charCodeAt(i));
    }
  };

  writeAscii(0, "RIFF");
  view.setUint32(4, 36 + dataBytes, true);
  writeAscii(8, "WAVE");
  writeAscii(12, "fmt ");
  view.setUint32(16, 16, true); // PCM chunk size
  view.setUint16(20, 1, true); // PCM format
  view.setUint16(22, 1, true); // Mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true); // Byte rate
  view.setUint16(32, 2, true); // Block align
  view.setUint16(34, 16, true); // Bits per sample
  writeAscii(36, "data");
  view.setUint32(40, dataBytes, true);

  let offset = 44;
  for (let i = 0; i < numSamples; i++) {
    const clamped = Math.max(-1, Math.min(1, samples[i] ?? 0));
    view.setInt16(offset, Math.round(clamped * 32767), true);
    offset += 2;
  }
  return new Uint8Array(buf);
}

function synthAmbient(
  preset: AudioSfxPreset,
  rng: () => number,
  sampleRate: number,
  numSamples: number,
): Float32Array {
  const out = new Float32Array(numSamples);
  let lp = 0;
  let lp2 = 0;
  let hpPrev = 0;
  let pink = 0;
  const duration = numSamples / sampleRate;

  for (let i = 0; i < numSamples; i++) {
    const t = i / sampleRate;
    const cycle = (t / duration) * Math.PI * 2;
    const white = rng() * 2 - 1;
    let s = 0;

    if (preset === "rain") {
      pink = pink * 0.94 + white * 0.06;
      const high = white - hpPrev;
      hpPrev = white * 0.6 + hpPrev * 0.4;
      const drop = rng() > 0.9965 ? (rng() * 2 - 1) * 0.35 : 0;
      s = pink * 0.55 + high * 0.14 + drop;
    } else if (preset === "wind") {
      const mod = 0.03 + 0.055 * (0.5 + 0.5 * Math.sin(cycle * 2));
      lp += mod * (white - lp);
      lp2 += mod * 0.6 * (lp - lp2);
      s = lp2 * 1.15 * (0.65 + 0.35 * Math.sin(cycle));
    } else if (preset === "waves") {
      const swell = 0.25 + 0.75 * (0.5 - 0.5 * Math.cos(cycle * 2)) ** 1.4;
      lp += 0.07 * (white - lp);
      s = lp * 0.95 * swell;
    } else if (preset === "hum") {
      const lfo = 0.85 + 0.15 * Math.sin(cycle * 3);
      const baseFreq = 55;
      s =
        (0.28 * Math.sin(2 * Math.PI * baseFreq * t) +
          0.14 * Math.sin(2 * Math.PI * baseFreq * 2 * t) +
          0.07 * Math.sin(2 * Math.PI * baseFreq * 3 * t) +
          0.025 * white) *
        lfo;
    } else {
      // storm
      const gust = 0.55 + 0.45 * Math.sin(cycle);
      lp += (0.04 + 0.05 * gust) * (white - lp);
      const rumble = 0.16 * Math.sin(2 * Math.PI * 46 * t) + 0.09 * Math.sin(2 * Math.PI * 69 * t);
      const drizzle = white - hpPrev;
      hpPrev = white * 0.55 + hpPrev * 0.45;
      s = lp * 0.85 * gust + rumble * (0.7 + 0.3 * Math.cos(cycle * 2)) + drizzle * 0.08;
    }
    out[i] = Math.max(-0.95, Math.min(0.95, s));
  }

  // Seamless crossfade over the loop boundary (~12% tail blended into start)
  const fadeLen = Math.min(Math.floor(numSamples * 0.12), Math.floor(sampleRate * 0.35));
  if (fadeLen > 16) {
    const loopLen = numSamples - fadeLen;
    const blended = out.slice(0, loopLen);
    for (let i = 0; i < fadeLen; i++) {
      const ratio = i / fadeLen;
      const a = out[i] ?? 0;
      const b = out[loopLen + i] ?? 0;
      blended[i] = a * ratio + b * (1 - ratio);
    }
    return blended;
  }
  return out;
}

function synthOneShot(
  preset: AudioSfxPreset,
  rng: () => number,
  sampleRate: number,
  numSamples: number,
): Float32Array {
  const out = new Float32Array(numSamples);
  const duration = numSamples / sampleRate;

  const noteEnv = (localT: number, len: number): number => {
    if (localT < 0 || localT > len) return 0;
    const attack = Math.min(0.008, len * 0.12);
    const fadeIn = localT < attack ? localT / attack : 1;
    const decay = Math.exp((-4.2 * localT) / Math.max(0.01, len));
    return fadeIn * decay;
  };

  for (let i = 0; i < numSamples; i++) {
    const t = i / sampleRate;
    const white = rng() * 2 - 1;
    let s = 0;

    if (preset === "click") {
      const env = Math.exp(-t * 58);
      const tone = Math.sin(2 * Math.PI * (760 - t * 2400) * t);
      s = (tone * 0.65 + white * 0.22) * env;
    } else if (preset === "confirm") {
      const half = duration * 0.45;
      const e1 = noteEnv(t, half);
      const e2 = noteEnv(t - half * 0.72, duration - half * 0.72);
      s =
        e1 * 0.48 * Math.sin(2 * Math.PI * 523.25 * t) +
        e2 * 0.52 * Math.sin(2 * Math.PI * 659.25 * (t - half * 0.72));
    } else if (preset === "danger") {
      const env = Math.exp(-t * 5.2) * Math.min(1, t / 0.012);
      s =
        (0.42 * Math.sin(2 * Math.PI * 130.81 * t) +
          0.34 * Math.sin(2 * Math.PI * 185.0 * t) +
          0.12 * white) *
        env;
    } else if (preset === "chime") {
      const env = Math.exp(-t * 4.5) * Math.min(1, t / 0.008);
      s =
        (0.46 * Math.sin(2 * Math.PI * 880 * t) +
          0.22 * Math.sin(2 * Math.PI * 1320 * t) +
          0.12 * Math.sin(2 * Math.PI * 1760 * t)) *
        env;
    } else if (preset === "victory") {
      const freqs = [392.0, 493.88, 587.33, 783.99];
      const step = duration / freqs.length;
      for (let n = 0; n < freqs.length; n++) {
        const start = n * step * 0.72;
        const localT = t - start;
        const env = noteEnv(localT, duration - start);
        const f = freqs[n] ?? 440;
        s +=
          env *
          0.28 *
          (Math.sin(2 * Math.PI * f * localT) + 0.25 * Math.sin(4 * Math.PI * f * localT));
      }
    } else {
      // failure
      const freqs = [293.66, 261.63, 220.0];
      const step = duration / freqs.length;
      for (let n = 0; n < freqs.length; n++) {
        const start = n * step * 0.8;
        const localT = t - start;
        const env = noteEnv(localT, duration - start);
        const f = freqs[n] ?? 220;
        s +=
          env *
          0.34 *
          (Math.sin(2 * Math.PI * f * localT) + 0.18 * Math.sin(3 * Math.PI * f * localT));
      }
    }

    // Gentle end-of-clip anti-click fade
    const tailFadeSamples = Math.min(Math.floor(sampleRate * 0.015), Math.floor(numSamples * 0.15));
    const rem = numSamples - 1 - i;
    const endFade = rem < tailFadeSamples ? rem / Math.max(1, tailFadeSamples) : 1;
    out[i] = Math.max(-0.95, Math.min(0.95, s * endFade));
  }

  return out;
}

export function synthesizeWavBuffer(opts: SynthesizeWavOptions): Uint8Array {
  const sampleRate = Math.max(8000, Math.min(48000, Math.round(opts.sampleRate ?? 22050)));
  const durationSec = opts.durationSec ?? DEFAULT_DURATION_SEC[opts.preset];
  const clampedDur = Math.max(0.04, Math.min(15, durationSec));
  const numSamples = Math.max(1, Math.round(sampleRate * clampedDur));
  const rng = mulberry32(hashSeed(`${opts.seed}:${opts.preset}:${sampleRate}:${clampedDur}`));

  const samples = isAmbientPreset(opts.preset)
    ? synthAmbient(opts.preset, rng, sampleRate, numSamples)
    : synthOneShot(opts.preset, rng, sampleRate, numSamples);

  return encodeWavPcm16Mono(samples, sampleRate);
}

export function generateSfxAssets(
  worldDir: string,
  world: WorldSourceConfig,
  singleTrack?: SingleSfxTrackInput,
): { outDir: string; files: GeneratedAudioFile[] } {
  const outDir = confinePath(worldDir, "assets/audio", "assets/audio");
  mkdirSync(outDir, { recursive: true });
  const maxAudioBytes = world.media?.maxAudioBytes ?? 5_242_880;
  const cfg = world.audio?.generator;

  const tracks: Array<{
    tag: string;
    preset: AudioSfxPreset;
    seed: string;
    durationSec?: number;
    sampleRate: number;
    loop: boolean;
  }> = [];

  if (singleTrack) {
    tracks.push({
      tag: singleTrack.tag,
      preset: singleTrack.preset,
      seed: singleTrack.seed ?? cfg?.seed ?? world.slug,
      durationSec: singleTrack.durationSec,
      sampleRate: singleTrack.sampleRate ?? cfg?.sampleRate ?? 22050,
      loop: singleTrack.loop ?? isAmbientPreset(singleTrack.preset),
    });
  } else if (cfg) {
    for (const t of cfg.tracks) {
      tracks.push({
        tag: t.tag,
        preset: t.preset,
        seed: t.seed ?? `${cfg.seed}:${t.tag}`,
        durationSec: t.durationSec,
        sampleRate: cfg.sampleRate,
        loop: t.loop ?? isAmbientPreset(t.preset),
      });
    }
  } else {
    throw new Error(
      'Missing audio.generator config in world.json. Add audio.generator or pass "--preset <name> --tag <id>".',
    );
  }

  const files: GeneratedAudioFile[] = [];
  for (const track of tracks) {
    const wav = synthesizeWavBuffer({
      preset: track.preset,
      seed: track.seed,
      durationSec: track.durationSec,
      sampleRate: track.sampleRate,
      loop: track.loop,
    });
    const nodeBuf = Buffer.from(wav);
    probeAudioBuffer(nodeBuf, "wav", maxAudioBytes);

    const relPath = `assets/audio/${track.tag}.wav`;
    const absPath = join(outDir, `${track.tag}.wav`);
    writeFileAtomic(absPath, nodeBuf);

    files.push({
      tag: track.tag,
      path: relPath,
      preset: track.preset,
      bytes: nodeBuf.byteLength,
      sha256: createHash("sha256").update(nodeBuf).digest("hex"),
      loop: track.loop,
    });
  }

  return { outDir, files };
}
