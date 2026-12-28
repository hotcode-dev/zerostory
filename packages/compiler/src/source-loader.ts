import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { basename, extname, join } from "node:path";
import type { SourceProvenanceMap, WorldBundleData } from "@zerostory/harness";
import {
  type ChunkManifestEntry,
  type GlobalChunk,
  type HarnessDiagnostic,
  type IdentityPool,
  IdentityPoolSchema,
  type LocaleChunk,
  LocaleChunkSchema,
  type Predicate,
  SCHEMA_VERSION,
  type Storylet,
  type StoryletChunk,
  StoryletSourceSchema,
  type WorldManifest,
  type WorldSourceConfig,
  WorldSourceConfigSchema,
} from "@zerostory/schema";
import { confinePath } from "./fs-security.ts";
import { type BundledAssetsResult, bundleWorldAssets } from "./media/asset-bundler.ts";

export class LegacyWorldError extends Error {
  readonly code = "LEGACY_RECIPE_ONLY";
  constructor(worldDir: string) {
    super(
      `Directory "${worldDir}" contains v1 recipe.json without world.json. ZeroStory v2 has no backwards compatibility with v1 recipe.json; migrate to world.json and storylets/<chunkId>/<id>.json.`,
    );
    this.name = "LegacyWorldError";
  }
}

export function buildChunkTrigger(
  strategy: WorldSourceConfig["chunkStrategy"],
  chunkId: string,
  index: number,
): Predicate {
  if (strategy === "single") {
    return { op: "cmp_phase", cmp: "gte", value: 1 };
  }
  if (strategy === "by_day" || strategy === "by_phase") {
    const match = chunkId.match(/(\d+)$/);
    const phaseVal = match?.[1] ? Number.parseInt(match[1], 10) : index + 1;
    return { op: "cmp_phase", cmp: "gte", value: Math.max(1, phaseVal) };
  }
  return index === 0
    ? { op: "cmp_phase", cmp: "gte", value: 1 }
    : { op: "has_flag", flag: `entered_${chunkId}` };
}

export function computeWorldHash(files: ReadonlyMap<string, Buffer>): string {
  const hasher = createHash("sha256");
  const sortedPaths = [...files.keys()].sort();
  for (const relPath of sortedPaths) {
    const buf = files.get(relPath);
    if (!buf) continue;
    const fileDigest = createHash("sha256").update(buf).digest("hex");
    hasher.update(`${relPath}:${fileDigest}\n`);
  }
  return hasher.digest("hex").slice(0, 12);
}

export function serializePackFiles(
  manifest: WorldManifest,
  globalChunk: GlobalChunk,
  chunks: Record<string, StoryletChunk>,
  locales: Record<string, Record<string, LocaleChunk>>,
  assetFiles: Map<string, Buffer>,
  identityPool?: IdentityPool,
): Map<string, Buffer> {
  const out = new Map<string, Buffer>();

  // Strip worldHash from manifest when hashing so hash is deterministic and self-consistent
  const manifestForHash = { ...manifest, worldHash: "" };
  out.set("manifest.json", Buffer.from(JSON.stringify(manifestForHash, null, 2), "utf8"));
  const globalForHash = { ...globalChunk, worldHash: "" };
  out.set("chunks/global.json", Buffer.from(JSON.stringify(globalForHash, null, 2), "utf8"));

  for (const chunkId of Object.keys(chunks).sort()) {
    const chunk = chunks[chunkId];
    if (!chunk) continue;
    out.set(`chunks/${chunkId}.json`, Buffer.from(JSON.stringify(chunk, null, 2), "utf8"));
  }
  for (const lang of Object.keys(locales).sort()) {
    const langMap = locales[lang];
    if (!langMap) continue;
    for (const chunkKey of Object.keys(langMap).sort()) {
      const data = langMap[chunkKey];
      if (!data) continue;
      out.set(
        `locales/${lang}/${chunkKey}.json`,
        Buffer.from(JSON.stringify(data, null, 2), "utf8"),
      );
    }
  }
  for (const relPath of [...assetFiles.keys()].sort()) {
    const buf = assetFiles.get(relPath);
    if (buf) out.set(relPath, buf);
  }
  if (identityPool) {
    out.set(
      "assets/identity-pool.json",
      Buffer.from(JSON.stringify(identityPool, null, 2), "utf8"),
    );
  }
  return out;
}

export interface LoadedWorldSource {
  worldDir: string;
  world: WorldSourceConfig;
  bundle: WorldBundleData;
  worldHash: string;
  assetFiles: Map<string, Buffer>;
  provenance: SourceProvenanceMap;
  diagnostics: HarnessDiagnostic[];
  hasLegacyCache: boolean;
}

export function loadWorldSource(
  worldDir: string,
  options: { strict?: boolean; skipMedia?: boolean } = {},
): LoadedWorldSource {
  const diagnostics: HarnessDiagnostic[] = [];
  const provenance: SourceProvenanceMap = new Map();
  const hasLegacyCache = existsSync(join(worldDir, ".zerostory-cache"));
  if (hasLegacyCache) {
    diagnostics.push({
      severity: "warning",
      tier: 1,
      code: "LEGACY_CACHE_DETECTED",
      file: ".zerostory-cache",
      message: "Legacy .zerostory-cache directory detected and ignored by ZeroStory v2.",
      hint: "Remove .zerostory-cache once all source files are tracked in Git.",
    });
  }

  const worldJsonPath = join(worldDir, "world.json");
  if (!existsSync(worldJsonPath)) {
    if (existsSync(join(worldDir, "recipe.json"))) {
      throw new LegacyWorldError(worldDir);
    }
    throw new Error(`Missing world.json in "${worldDir}".`);
  }

  const safeWorldPath = confinePath(worldDir, "world.json", "world.json");
  const rawWorld = JSON.parse(readFileSync(safeWorldPath, "utf8")) as unknown;
  const parsedWorld = WorldSourceConfigSchema.safeParse(rawWorld);
  if (!parsedWorld.success) {
    const issueMsgs = parsedWorld.error.issues
      .map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`)
      .join("; ");
    throw new Error(`Invalid world.json: ${issueMsgs}`);
  }
  const world = parsedWorld.data;

  if (world.allowFreeText) {
    diagnostics.push({
      severity: "warning",
      tier: 2,
      code: "FREE_TEXT_WITHOUT_CUSTOM_ROUTER",
      file: "world.json",
      pointer: "/allowFreeText",
      message:
        "allowFreeText is true, but ZeroStory v2 ships no built-in free-text router. The default ActionRouter deflects free text.",
    });
  }

  // Record world.json provenance
  world.stats.forEach((s, i) =>
    provenance.set(`stat:${s.id}`, { file: "world.json", pointer: `/stats/${i}` }),
  );
  world.axes.forEach((a, i) =>
    provenance.set(`axis:${a.id}`, { file: "world.json", pointer: `/axes/${i}` }),
  );
  world.endings.forEach((e, i) =>
    provenance.set(`ending:${e.id}`, { file: "world.json", pointer: `/endings/${i}` }),
  );
  world.archetypes.forEach((a, i) =>
    provenance.set(`arch:${a.id}`, { file: "world.json", pointer: `/archetypes/${i}` }),
  );
  world.milestones?.forEach((m, i) =>
    provenance.set(`m:${m.id}`, { file: "world.json", pointer: `/milestones/${i}` }),
  );
  world.items?.forEach((it, i) =>
    provenance.set(`item:${it.id}`, { file: "world.json", pointer: `/items/${i}` }),
  );

  // Build default-locale global strings
  const defaultGlobalLocale: LocaleChunk = {
    "ui.world_title": world.title,
    ...(world.uiLabels ?? {}),
  };
  provenance.set("locale:ui.world_title", { file: "world.json", pointer: "/title" });
  world.stats.forEach((s, i) => {
    defaultGlobalLocale[`stat.${s.id}`] = s.label;
    provenance.set(`locale:stat.${s.id}`, provenance.get(`stat:${s.id}`) ?? { file: "world.json" });
    if (s.description) {
      const descKey = `stat.${s.id}.desc`;
      defaultGlobalLocale[descKey] = s.description;
      provenance.set(`locale:${descKey}`, {
        file: "world.json",
        pointer: `/stats/${i}/description`,
      });
    }
    s.labelRules?.forEach((rule, j) => {
      const key = `stat.${s.id}.label.${rule.id}`;
      defaultGlobalLocale[key] = rule.label;
      provenance.set(`locale:${key}`, {
        file: "world.json",
        pointer: `/stats/${i}/labelRules/${j}/label`,
      });
    });
  });
  world.axes.forEach((a, i) => {
    defaultGlobalLocale[`axis.${a.id}`] = a.label;
    provenance.set(`locale:axis.${a.id}`, provenance.get(`axis:${a.id}`) ?? { file: "world.json" });
    if (a.description) {
      const descKey = `axis.${a.id}.desc`;
      defaultGlobalLocale[descKey] = a.description;
      provenance.set(`locale:${descKey}`, {
        file: "world.json",
        pointer: `/axes/${i}/description`,
      });
    }
  });
  world.archetypes.forEach((ar, i) => {
    defaultGlobalLocale[`arch.${ar.id}`] = ar.title;
    provenance.set(
      `locale:arch.${ar.id}`,
      provenance.get(`arch:${ar.id}`) ?? { file: "world.json" },
    );
    if (ar.hint) {
      const hintKey = `arch.${ar.id}.hint`;
      defaultGlobalLocale[hintKey] = ar.hint;
      provenance.set(`locale:${hintKey}`, {
        file: "world.json",
        pointer: `/archetypes/${i}/hint`,
      });
    }
  });
  (world.milestones ?? []).forEach((m, i) => {
    defaultGlobalLocale[`m.${m.id}`] = m.label;
    provenance.set(`locale:m.${m.id}`, provenance.get(`m:${m.id}`) ?? { file: "world.json" });
    if (m.hint) {
      const hintKey = `m.${m.id}.hint`;
      defaultGlobalLocale[hintKey] = m.hint;
      provenance.set(`locale:${hintKey}`, {
        file: "world.json",
        pointer: `/milestones/${i}/hint`,
      });
    }
  });
  world.resultCard?.stampRules?.forEach((rule, i) => {
    const key = `card.stamp.${rule.id}`;
    defaultGlobalLocale[key] = rule.label;
    provenance.set(`locale:${key}`, {
      file: "world.json",
      pointer: `/resultCard/stampRules/${i}/label`,
    });
  });
  if (world.focusLoop) {
    provenance.set("focusLoop", { file: "world.json", pointer: "/focusLoop" });
    world.focusLoop.modes.forEach((mode, i) => {
      provenance.set(`focus:${mode.id}`, {
        file: "world.json",
        pointer: `/focusLoop/modes/${i}`,
      });
      const labelKey = `focus.${mode.id}.label`;
      defaultGlobalLocale[labelKey] = mode.label;
      provenance.set(`locale:${labelKey}`, {
        file: "world.json",
        pointer: `/focusLoop/modes/${i}/label`,
      });
      mode.logTexts.forEach((text, j) => {
        const logKey = `focus.${mode.id}.log.${j}`;
        defaultGlobalLocale[logKey] = text;
        provenance.set(`locale:${logKey}`, {
          file: "world.json",
          pointer: `/focusLoop/modes/${i}/logTexts/${j}`,
        });
      });
    });
  }
  for (const it of world.items ?? []) {
    defaultGlobalLocale[`item.${it.id}`] = it.label;
    provenance.set(
      `locale:item.${it.id}`,
      provenance.get(`item:${it.id}`) ?? { file: "world.json" },
    );
    if (it.description) {
      defaultGlobalLocale[`item.${it.id}.desc`] = it.description;
      provenance.set(
        `locale:item.${it.id}.desc`,
        provenance.get(`item:${it.id}`) ?? { file: "world.json" },
      );
    }
  }
  if (world.cast) {
    world.cast.templates.forEach((tpl, i) => {
      provenance.set(`cast_template:${tpl.id}`, {
        file: "world.json",
        pointer: `/cast/templates/${i}`,
      });
      defaultGlobalLocale[`cast.role.${tpl.id}`] = tpl.role;
      provenance.set(`locale:cast.role.${tpl.id}`, {
        file: "world.json",
        pointer: `/cast/templates/${i}/role`,
      });
    });
    world.cast.actions.forEach((act, i) => {
      provenance.set(`cast_action:${act.id}`, {
        file: "world.json",
        pointer: `/cast/actions/${i}`,
      });
      defaultGlobalLocale[`cast.action.${act.id}.label`] = act.label;
      defaultGlobalLocale[`cast.action.${act.id}.outcome`] = act.outcomeText;
      provenance.set(`locale:cast.action.${act.id}.label`, {
        file: "world.json",
        pointer: `/cast/actions/${i}/label`,
      });
      provenance.set(`locale:cast.action.${act.id}.outcome`, {
        file: "world.json",
        pointer: `/cast/actions/${i}/outcomeText`,
      });
    });
  }
  for (const e of world.endings) {
    defaultGlobalLocale[`ending.${e.id}.title`] = e.title;
    defaultGlobalLocale[`ending.${e.id}.epilogue`] = e.epilogue;
    const ep = provenance.get(`ending:${e.id}`);
    if (ep) {
      provenance.set(`locale:ending.${e.id}.title`, {
        file: ep.file,
        pointer: `${ep.pointer}/title`,
      });
      provenance.set(`locale:ending.${e.id}.epilogue`, {
        file: ep.file,
        pointer: `${ep.pointer}/epilogue`,
      });
    }
    if (e.hint) {
      const hintKey = `ending.${e.id}.hint`;
      defaultGlobalLocale[hintKey] = e.hint;
      if (ep) {
        provenance.set(`locale:${hintKey}`, {
          file: ep.file,
          pointer: `${ep.pointer}/hint`,
        });
      }
    }
  }

  const locales: Record<string, Record<string, LocaleChunk>> = {
    [world.defaultLocale]: {
      global: defaultGlobalLocale,
    },
  };

  // Load storylets from storylets/global/ and storylets/<chunkId>/
  const chunks: Record<string, StoryletChunk> = {};
  const defaultLocaleMap = locales[world.defaultLocale] ?? {};
  locales[world.defaultLocale] = defaultLocaleMap;
  for (const ch of world.chunks) {
    chunks[ch.id] = { chunkId: ch.id, storylets: [] };
    defaultLocaleMap[ch.id] = {};
  }
  const globalStorylets: Storylet[] = [];

  const storyletsRoot = join(worldDir, "storylets");
  if (existsSync(storyletsRoot)) {
    const safeStoryletsRoot = confinePath(worldDir, "storylets", "storylets");
    const folderNames = readdirSync(safeStoryletsRoot)
      .filter((name) => statSync(join(safeStoryletsRoot, name)).isDirectory())
      .sort();

    for (const chunkId of folderNames) {
      const folderAbs = confinePath(worldDir, `storylets/${chunkId}`, `storylets/${chunkId}`);
      if (chunkId !== "global" && !chunks[chunkId]) {
        diagnostics.push({
          severity: "error",
          tier: 1,
          code: "UNDECLARED_CHUNK_FOLDER",
          chunkId,
          file: `storylets/${chunkId}`,
          message: `Storylet folder "storylets/${chunkId}" is not declared in world.json chunks[].`,
        });
        continue;
      }

      const jsonFiles = readdirSync(folderAbs)
        .filter((f) => f.endsWith(".json"))
        .sort();
      for (const fileName of jsonFiles) {
        const relFile = `storylets/${chunkId}/${fileName}`;
        const stem = basename(fileName, extname(fileName));
        try {
          const safeFile = confinePath(worldDir, relFile, relFile);
          const raw = JSON.parse(readFileSync(safeFile, "utf8")) as unknown;
          const res = StoryletSourceSchema.safeParse(raw);
          if (!res.success) {
            for (const issue of res.error.issues) {
              diagnostics.push({
                severity: "error",
                tier: 1,
                code: "INVALID_STORYLET_SOURCE",
                file: relFile,
                pointer: `/${issue.path.join("/")}`,
                chunkId,
                message: issue.message,
              });
            }
            continue;
          }
          const src = res.data;
          if (src.id !== stem) {
            diagnostics.push({
              severity: "error",
              tier: 1,
              code: "STORYLET_ID_FILENAME_MISMATCH",
              file: relFile,
              pointer: "/id",
              entityId: src.id,
              chunkId,
              message: `Storylet id "${src.id}" must match filename stem "${stem}".`,
            });
            continue;
          }

          provenance.set(`storylet:${src.id}`, { file: relFile, pointer: "" });
          const targetLocChunk =
            chunkId === "global"
              ? (defaultLocaleMap.global ?? {})
              : (defaultLocaleMap[chunkId] ?? {});
          if (chunkId === "global") defaultLocaleMap.global = targetLocChunk;
          else defaultLocaleMap[chunkId] = targetLocChunk;
          targetLocChunk[`storylet.${src.id}.title`] = src.title;
          targetLocChunk[`storylet.${src.id}.body`] = src.body;
          provenance.set(`locale:storylet.${src.id}.title`, { file: relFile, pointer: "/title" });
          provenance.set(`locale:storylet.${src.id}.body`, { file: relFile, pointer: "/body" });

          const compiledActions = src.actions.map((a, idx) => {
            const labelKey = `storylet.${src.id}.action.${a.id}.label`;
            const outcomeTextKey = `storylet.${src.id}.action.${a.id}.outcome`;
            targetLocChunk[labelKey] = a.label;
            targetLocChunk[outcomeTextKey] = a.outcomeText;
            provenance.set(`locale:${labelKey}`, {
              file: relFile,
              pointer: `/actions/${idx}/label`,
            });
            provenance.set(`locale:${outcomeTextKey}`, {
              file: relFile,
              pointer: `/actions/${idx}/outcomeText`,
            });
            return {
              id: a.id,
              labelKey,
              outcomeTextKey,
              timeCost: a.timeCost,
              ...(a.sfxTag ? { sfxTag: a.sfxTag } : {}),
              ...(a.condition ? { condition: a.condition } : {}),
              effects: a.effects,
            };
          });

          const compiled: Storylet = {
            id: src.id,
            chunkId,
            titleKey: `storylet.${src.id}.title`,
            bodyKey: `storylet.${src.id}.body`,
            bgTag: src.bgTag,
            ...(src.audioTag ? { audioTag: src.audioTag } : {}),
            ...(src.sfxTag ? { sfxTag: src.sfxTag } : {}),
            ...(src.condition ? { condition: src.condition } : {}),
            ...(src.targetNpc ? { targetNpc: src.targetNpc } : {}),
            isBeatCheckpoint: src.isBeatCheckpoint,
            priority: src.priority,
            weight: src.weight,
            ...(src.weightModifiers?.length ? { weightModifiers: src.weightModifiers } : {}),
            cooldownTurns: src.cooldownTurns,
            repeatable: src.repeatable,
            actions: compiledActions,
          };

          if (chunkId === "global") globalStorylets.push(compiled);
          else chunks[chunkId]?.storylets.push(compiled);
        } catch (err) {
          diagnostics.push({
            severity: "error",
            tier: 1,
            code: "STORYLET_PARSE_ERROR",
            file: relFile,
            chunkId,
            message: err instanceof Error ? err.message : String(err),
          });
        }
      }
    }
  }

  // Load secondary locales
  const localesRoot = join(worldDir, "locales");
  if (existsSync(localesRoot)) {
    const safeLocalesRoot = confinePath(worldDir, "locales", "locales");
    for (const lang of readdirSync(safeLocalesRoot).sort()) {
      const langAbs = join(safeLocalesRoot, lang);
      if (!statSync(langAbs).isDirectory()) continue;
      if (lang === world.defaultLocale) {
        diagnostics.push({
          severity: "error",
          tier: 1,
          code: "LOCALE_DEFAULT_OVERLAY_CONFLICT",
          locale: lang,
          file: `locales/${lang}`,
          message: `Secondary locale overlay "locales/${lang}/" conflicts with defaultLocale "${world.defaultLocale}" (default prose belongs inline in world.json and storylets/).`,
        });
        continue;
      }
      const langMap: Record<string, LocaleChunk> = {};
      locales[lang] = langMap;
      let globalStoryletsOverlay: LocaleChunk | undefined;
      for (const fileName of readdirSync(langAbs).sort()) {
        if (!fileName.endsWith(".json")) continue;
        const keyName = basename(fileName, ".json");
        const relFile = `locales/${lang}/${fileName}`;
        try {
          const safeFile = confinePath(worldDir, relFile, relFile);
          const raw = JSON.parse(readFileSync(safeFile, "utf8")) as unknown;
          const res = LocaleChunkSchema.safeParse(raw);
          if (!res.success) {
            diagnostics.push({
              severity: "error",
              tier: 1,
              code: "INVALID_LOCALE_OVERLAY",
              file: relFile,
              locale: lang,
              chunkId: keyName,
              message: res.error.message,
            });
            continue;
          }
          if (keyName === "global_storylets" && !chunks.global_storylets) {
            globalStoryletsOverlay = res.data;
          } else {
            langMap[keyName] = res.data;
          }
        } catch (err) {
          diagnostics.push({
            severity: "error",
            tier: 1,
            code: "LOCALE_PARSE_ERROR",
            file: relFile,
            locale: lang,
            message: err instanceof Error ? err.message : String(err),
          });
        }
      }

      // Optional split overlay: merge locales/<lang>/global_storylets.json into locales/<lang>/global
      // unless the world explicitly declared a chunk named "global_storylets".
      if (globalStoryletsOverlay) {
        const mergedGlobal: LocaleChunk = { ...(langMap.global ?? {}) };
        for (const [key, value] of Object.entries(globalStoryletsOverlay)) {
          if (mergedGlobal[key] !== undefined) {
            diagnostics.push({
              severity: "error",
              tier: 1,
              code: "LOCALE_DUPLICATE_KEY",
              file: `locales/${lang}/global_storylets.json`,
              locale: lang,
              chunkId: "global",
              entityId: key,
              message: `Key "${key}" is defined in both locales/${lang}/global.json and locales/${lang}/global_storylets.json.`,
            });
            continue;
          }
          mergedGlobal[key] = value;
        }
        langMap.global = mergedGlobal;
      }
    }
  }

  // Merge cast.pool.* and cast.trait.* into locales[lang].global AFTER secondary locale overlays
  if (world.cast) {
    for (const lang of world.locales) {
      let langMap = locales[lang];
      if (!langMap) {
        langMap = {};
        locales[lang] = langMap;
      }
      let globalLoc = langMap.global;
      if (!globalLoc) {
        globalLoc = {};
        langMap.global = globalLoc;
      }
      for (const [poolId, poolByLocale] of Object.entries(world.cast.namePools)) {
        const names =
          poolByLocale[lang] ??
          poolByLocale[world.defaultLocale] ??
          Object.values(poolByLocale)[0] ??
          [];
        for (let idx = 0; idx < names.length; idx++) {
          const name = names[idx];
          if (name !== undefined) {
            globalLoc[`cast.pool.${poolId}.${idx}`] = name;
          }
        }
      }
      if (world.cast.traitPool) {
        const traits =
          world.cast.traitPool[lang] ??
          world.cast.traitPool[world.defaultLocale] ??
          Object.values(world.cast.traitPool)[0] ??
          [];
        for (let idx = 0; idx < traits.length; idx++) {
          const trait = traits[idx];
          if (trait !== undefined) {
            globalLoc[`cast.trait.${idx}`] = trait;
          }
        }
      }
    }
  }

  // Load optional identity-pool.json
  let identityPool: IdentityPool | undefined;
  const identityPath = join(worldDir, "identity-pool.json");
  if (existsSync(identityPath)) {
    try {
      const safeIdPath = confinePath(worldDir, "identity-pool.json", "identity-pool.json");
      identityPool = IdentityPoolSchema.parse(JSON.parse(readFileSync(safeIdPath, "utf8")));
      provenance.set("identity-pool", { file: "identity-pool.json", pointer: "" });
    } catch (err) {
      diagnostics.push({
        severity: "error",
        tier: 1,
        code: "INVALID_IDENTITY_POOL",
        file: "identity-pool.json",
        message: err instanceof Error ? err.message : String(err),
      });
    }
  }

  // Bundle media assets
  const mediaRes: BundledAssetsResult = options.skipMedia
    ? { assets: {}, files: new Map(), characterManifests: {}, diagnostics: [] }
    : bundleWorldAssets(worldDir, world, { strict: options.strict });
  diagnostics.push(...mediaRes.diagnostics);
  for (const [tag, entry] of Object.entries(mediaRes.assets)) {
    provenance.set(`asset:${tag}`, { file: entry.path });
  }

  // Build chunk manifest entries
  const chunkEntries: Record<string, ChunkManifestEntry> = {};
  for (let i = 0; i < world.chunks.length; i++) {
    const ch = world.chunks[i];
    if (!ch) continue;
    const nextCh = world.chunks[i + 1];
    let prefetchNext: string[] = [];
    if (Array.isArray(ch.prefetchNext)) {
      prefetchNext = ch.prefetchNext;
    } else if (ch.prefetchNext === false) {
      prefetchNext = [];
    } else if (nextCh) {
      prefetchNext = [nextCh.id];
    }
    chunkEntries[ch.id] = {
      chunkId: ch.id,
      loadTrigger: ch.loadTrigger ?? buildChunkTrigger(world.chunkStrategy, ch.id, i),
      prefetchNext,
    };
  }

  const sceneAspect = world.media?.sceneAspect ?? { width: 1, height: 1, tolerance: 0.05 };
  const draftManifest: WorldManifest = {
    schemaVersion: SCHEMA_VERSION,
    worldHash: "000000000000",
    slug: world.slug,
    defaultLocale: world.defaultLocale,
    locales: [...world.locales],
    chunkStrategy: world.chunkStrategy,
    initialChunkId: world.chunks[0]?.id ?? "",
    allowFreeText: world.allowFreeText,
    enableProseTokens: world.identity?.enableProseTokens ?? false,
    ...(world.identity?.birthReveal ? { birthReveal: true } : {}),
    defaultSceneAspect: { width: sceneAspect.width, height: sceneAspect.height },
    chunks: chunkEntries,
    assets: mediaRes.assets,
    ...(mediaRes.characterManifest
      ? { characterPack: { path: "assets/characters/pack.json" } }
      : {}),
    ...(Object.keys(mediaRes.characterManifests).length > 0
      ? {
          characterPacks: Object.fromEntries(
            Object.keys(mediaRes.characterManifests).map((profileId) => [
              profileId,
              { path: `assets/characters/${profileId}/pack.json` },
            ]),
          ),
        }
      : {}),
    ...(identityPool ? { identityPool: { path: "assets/identity-pool.json" } } : {}),
  };

  const compiledCast = world.cast
    ? (() => {
        const namePoolSizes: Record<string, number> = {};
        for (const [poolId, poolByLocale] of Object.entries(world.cast.namePools)) {
          const list = poolByLocale[world.defaultLocale] ?? Object.values(poolByLocale)[0] ?? [];
          namePoolSizes[poolId] = list.length;
        }
        const traitPoolList = world.cast.traitPool
          ? (world.cast.traitPool[world.defaultLocale] ??
            Object.values(world.cast.traitPool)[0] ??
            [])
          : [];
        return {
          maxCastSize: world.cast.maxCastSize,
          maxSocialActionsPerPhase: world.cast.maxSocialActionsPerPhase,
          namePoolSizes,
          traitPoolSize: traitPoolList.length,
          templates: world.cast.templates.map((t) => ({
            id: t.id,
            category: t.category,
            roleKey: `cast.role.${t.id}`,
            initialCount: t.initialCount,
            initialAffinity: t.initialAffinity,
            namePoolId: t.namePoolId,
            traitCount: t.traitCount,
            ...(t.characterProfileId ? { characterProfileId: t.characterProfileId } : {}),
            ...(t.initialAgeOffset !== undefined ? { initialAgeOffset: t.initialAgeOffset } : {}),
            ...(t.slotOverrides && Object.keys(t.slotOverrides).length > 0
              ? { slotOverrides: t.slotOverrides }
              : {}),
            ...(t.availableCondition ? { availableCondition: t.availableCondition } : {}),
          })),
          actions: world.cast.actions.map((a) => ({
            id: a.id,
            labelKey: `cast.action.${a.id}.label`,
            outcomeTextKey: `cast.action.${a.id}.outcome`,
            categories: a.categories,
            ...(a.condition ? { condition: a.condition } : {}),
            cooldownPhases: a.cooldownPhases,
            ...(a.maxUsesPerRun !== undefined ? { maxUsesPerRun: a.maxUsesPerRun } : {}),
            ...(a.affinityDelta !== undefined ? { affinityDelta: a.affinityDelta } : {}),
            effects: a.effects,
          })),
        };
      })()
    : undefined;

  const draftGlobal: GlobalChunk = {
    schemaVersion: SCHEMA_VERSION,
    worldHash: "000000000000",
    ticksPerPhase: world.ticksPerPhase,
    maxPhase: world.maxPhase,
    ...(world.age ? { age: world.age } : {}),
    stats: world.stats.map((s) => ({
      id: s.id,
      labelKey: `stat.${s.id}`,
      ...(s.description ? { descriptionKey: `stat.${s.id}.desc` } : {}),
      initial: s.initial,
      ...(s.initialRange !== undefined ? { initialRange: s.initialRange } : {}),
      min: s.min,
      ...(s.max !== undefined ? { max: s.max } : {}),
      ...(s.displayMode !== undefined ? { displayMode: s.displayMode } : {}),
      ...(s.labelRules && s.labelRules.length > 0
        ? {
            labelRules: s.labelRules.map((rule) => ({
              id: rule.id,
              condition: rule.condition,
              labelKey: `stat.${s.id}.label.${rule.id}`,
              ...(rule.displayMode !== undefined ? { displayMode: rule.displayMode } : {}),
            })),
          }
        : {}),
      ...(s.partitionByStat !== undefined ? { partitionByStat: s.partitionByStat } : {}),
      ...(s.partitionInitials !== undefined ? { partitionInitials: s.partitionInitials } : {}),
    })),
    axes: world.axes.map((a) => ({
      id: a.id,
      labelKey: `axis.${a.id}`,
      ...(a.description ? { descriptionKey: `axis.${a.id}.desc` } : {}),
      initial: a.initial,
      min: a.min,
      max: a.max,
    })),
    milestones: (world.milestones ?? []).map((m) => ({
      id: m.id,
      labelKey: `m.${m.id}`,
      ...(m.priority !== undefined ? { priority: m.priority } : {}),
      ...(m.era !== undefined ? { era: m.era } : {}),
      ...(m.rare ? { rare: true } : {}),
      ...(m.secret ? { secret: true } : {}),
      ...(m.hint ? { hintKey: `m.${m.id}.hint` } : {}),
    })),
    endings: world.endings.map((e) => ({
      id: e.id,
      priority: e.priority,
      category: e.category,
      ...(e.secret ? { secret: true } : {}),
      ...(e.hint ? { hintKey: `ending.${e.id}.hint` } : {}),
      trigger: e.condition,
      titleKey: `ending.${e.id}.title`,
      epilogueKey: `ending.${e.id}.epilogue`,
      bgTag: e.bgTag,
      ...(e.audioTag ? { audioTag: e.audioTag } : {}),
      ...(e.sfxTag ? { sfxTag: e.sfxTag } : {}),
      ...(e.archetypeId ? { archetypeId: e.archetypeId } : {}),
    })),
    fallbackEndingId: world.fallbackEndingId,
    archetypes: world.archetypes.map((a) => ({
      id: a.id,
      titleKey: `arch.${a.id}`,
      priority: a.priority,
      ...(a.condition ? { condition: a.condition } : {}),
      ...(a.secret ? { secret: true } : {}),
      ...(a.hint ? { hintKey: `arch.${a.id}.hint` } : {}),
    })),
    globalStorylets,
    ...(world.theme ? { theme: world.theme } : {}),
    ...(world.themeRules && world.themeRules.length > 0 ? { themeRules: world.themeRules } : {}),
    ...(world.resultCard
      ? {
          resultCard: {
            ...(world.resultCard.stampRules && world.resultCard.stampRules.length > 0
              ? {
                  stampRules: world.resultCard.stampRules.map((rule) => ({
                    id: rule.id,
                    condition: rule.condition,
                    labelKey: `card.stamp.${rule.id}`,
                  })),
                }
              : {}),
          },
        }
      : {}),
    ...(world.focusLoop
      ? {
          focusLoop: {
            defaultFocusId: world.focusLoop.defaultFocusId,
            ...(world.focusLoop.bgTag ? { bgTag: world.focusLoop.bgTag } : {}),
            ...(world.focusLoop.audioTag ? { audioTag: world.focusLoop.audioTag } : {}),
            defaultInterruptChance: world.focusLoop.defaultInterruptChance,
            minTicksBetweenInterrupts: world.focusLoop.minTicksBetweenInterrupts,
            maxTicksWithoutInterrupt: world.focusLoop.maxTicksWithoutInterrupt,
            maxJournalEntries: world.focusLoop.maxJournalEntries,
            modes: world.focusLoop.modes.map((mode) => ({
              id: mode.id,
              labelKey: `focus.${mode.id}.label`,
              ...(mode.condition ? { condition: mode.condition } : {}),
              timeCost: mode.timeCost,
              effects: mode.effects,
              logTextKeys: mode.logTexts.map((_, idx) => `focus.${mode.id}.log.${idx}`),
              ...(mode.interruptChance !== undefined
                ? { interruptChance: mode.interruptChance }
                : {}),
              ...(mode.bgTag ? { bgTag: mode.bgTag } : {}),
              ...(mode.audioTag ? { audioTag: mode.audioTag } : {}),
              ...(mode.sfxTag ? { sfxTag: mode.sfxTag } : {}),
            })),
          },
        }
      : {}),
    ...(world.character
      ? {
          character: {
            moodRules: world.character.moodRules,
            ...(world.character.ageStages ? { ageStages: world.character.ageStages } : {}),
            defaultMood: world.character.defaultMood,
            ...(world.character.rules ? { rules: world.character.rules } : {}),
          },
        }
      : {}),
    ...(world.characterProfiles && Object.keys(world.characterProfiles).length > 0
      ? {
          characterProfiles: Object.fromEntries(
            Object.entries(world.characterProfiles).map(([profileId, cfg]) => [
              profileId,
              {
                moodRules: cfg.moodRules,
                ...(cfg.ageStages ? { ageStages: cfg.ageStages } : {}),
                defaultMood: cfg.defaultMood,
                ...(cfg.rules ? { rules: cfg.rules } : {}),
              },
            ]),
          ),
        }
      : {}),
    ...(world.items
      ? {
          items: world.items.map((it) => ({
            id: it.id,
            labelKey: `item.${it.id}`,
            ...(it.description ? { descriptionKey: `item.${it.id}.desc` } : {}),
            kind: it.kind,
            ...(it.maxStack !== undefined ? { maxStack: it.maxStack } : {}),
            ...(it.price ? { price: it.price } : {}),
            ...(it.shopCondition ? { shopCondition: it.shopCondition } : {}),
            ...(it.shopLimitPerRun !== undefined ? { shopLimitPerRun: it.shopLimitPerRun } : {}),
            ...(it.useCondition ? { useCondition: it.useCondition } : {}),
            ...(it.useEffects ? { useEffects: it.useEffects } : {}),
            ...(it.giftAffinityDelta !== undefined
              ? { giftAffinityDelta: it.giftAffinityDelta }
              : {}),
            ...(it.giftEffects ? { giftEffects: it.giftEffects } : {}),
            ...(it.onAcquire ? { onAcquire: it.onAcquire } : {}),
            ...(it.passiveCondition ? { passiveCondition: it.passiveCondition } : {}),
            ...(it.passiveEffects ? { passiveEffects: it.passiveEffects } : {}),
          })),
        }
      : {}),
    ...(compiledCast ? { cast: compiledCast } : {}),
    ...(world.maxItemActionsPerPhase !== undefined
      ? { maxItemActionsPerPhase: world.maxItemActionsPerPhase }
      : {}),
    ...(world.itemStoryletBoost !== undefined
      ? { itemStoryletBoost: world.itemStoryletBoost }
      : {}),
  };

  const serialized = serializePackFiles(
    draftManifest,
    draftGlobal,
    chunks,
    locales,
    mediaRes.files,
    identityPool,
  );
  const worldHash = computeWorldHash(serialized);
  const manifest: WorldManifest = { ...draftManifest, worldHash };
  const globalChunk: GlobalChunk = { ...draftGlobal, worldHash };

  return {
    worldDir,
    world,
    bundle: {
      manifest,
      globalChunk,
      chunks,
      locales,
      identityPool,
      ...(mediaRes.characterManifest ? { characterPack: mediaRes.characterManifest } : {}),
      ...(Object.keys(mediaRes.characterManifests).length > 0
        ? { characterPacks: mediaRes.characterManifests }
        : {}),
    },
    worldHash,
    assetFiles: mediaRes.files,
    provenance,
    diagnostics,
    hasLegacyCache,
  };
}
