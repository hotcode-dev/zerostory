import type {
  AnyCharacterAssetManifest,
  AssetManifestEntry,
  AudioAssetManifestEntry,
  GameState,
  GlobalChunk,
  IdentityPool,
  LocaleChunk,
  ResolvedPersonaView,
  Storylet,
  StoryletChunk,
  WorldManifest,
} from "@zerostory/schema";
import { ENGINE_SCHEMA_VERSION } from "./constants.ts";
import { type InterpolationContext, interpolateText } from "./interpolate.ts";
import { isRecord } from "./json-guards.ts";
import { evaluatePredicate } from "./predicate-eval.ts";

function assertWorldManifest(raw: unknown): WorldManifest {
  if (
    !isRecord(raw) ||
    raw.schemaVersion !== ENGINE_SCHEMA_VERSION ||
    typeof raw.worldHash !== "string" ||
    typeof raw.slug !== "string" ||
    raw.slug.length === 0 ||
    typeof raw.initialChunkId !== "string" ||
    typeof raw.defaultLocale !== "string" ||
    !Array.isArray(raw.locales) ||
    !isRecord(raw.chunks) ||
    !isRecord(raw.assets)
  ) {
    throw new Error(
      `Invalid WorldManifest payload (expected schemaVersion ${ENGINE_SCHEMA_VERSION} and non-empty slug)`,
    );
  }
  return raw as unknown as WorldManifest;
}

function assertGlobalChunk(raw: unknown): GlobalChunk {
  if (
    !isRecord(raw) ||
    raw.schemaVersion !== ENGINE_SCHEMA_VERSION ||
    typeof raw.worldHash !== "string" ||
    typeof raw.ticksPerPhase !== "number" ||
    !Array.isArray(raw.milestones) ||
    !Array.isArray(raw.endings)
  ) {
    throw new Error(
      `Invalid GlobalChunk payload (expected schemaVersion ${ENGINE_SCHEMA_VERSION} and milestones[])`,
    );
  }
  return raw as unknown as GlobalChunk;
}

function assertStoryletChunk(raw: unknown): StoryletChunk {
  if (!isRecord(raw) || typeof raw.chunkId !== "string" || !Array.isArray(raw.storylets)) {
    throw new Error("Invalid StoryletChunk payload");
  }
  return raw as unknown as StoryletChunk;
}

function assertLocaleChunk(raw: unknown): LocaleChunk {
  if (!isRecord(raw)) {
    throw new Error("Invalid LocaleChunk payload");
  }
  return raw as LocaleChunk;
}

function assertIdentityPool(raw: unknown): IdentityPool {
  if (
    !isRecord(raw) ||
    raw.schemaVersion !== 1 ||
    !Array.isArray(raw.countries) ||
    raw.countries.length === 0 ||
    !isRecord(raw.jobs)
  ) {
    throw new Error("Invalid IdentityPool payload");
  }
  return raw as unknown as IdentityPool;
}

function assertCharacterAssetManifest(raw: unknown): AnyCharacterAssetManifest {
  if (!isRecord(raw)) {
    throw new Error("Invalid CharacterAssetManifest payload");
  }
  if (raw.schemaVersion === 2) {
    if (!Array.isArray(raw.slots) || !isRecord(raw.parts) || !isRecord(raw.canvas)) {
      throw new Error("Invalid CharacterRigAssetManifest payload");
    }
    return raw as unknown as AnyCharacterAssetManifest;
  }
  if (!isRecord(raw.entries)) {
    throw new Error("Invalid CharacterAssetManifest payload");
  }
  return raw as unknown as AnyCharacterAssetManifest;
}

export interface FetchResponse {
  ok: boolean;
  status: number;
  json(): Promise<unknown>;
  text(): Promise<string>;
}

export type Fetcher = (url: string) => Promise<FetchResponse>;

export function createFetchFetcher(baseUrl = "."): { fetcher: Fetcher; baseUrl: string } {
  const globalFetch = (globalThis as { fetch?: (input: string) => Promise<FetchResponse> }).fetch;
  if (typeof globalFetch !== "function") {
    throw new Error("globalThis.fetch is not available; pass a custom fetcher.");
  }
  return {
    baseUrl,
    fetcher: (url: string) => globalFetch(url),
  };
}

export interface ChunkLoaderOptions {
  fetcher: Fetcher;
  baseUrl?: string;
  retryDelaysMs?: readonly number[];
  sleep?: (ms: number) => Promise<void>;
}

const DEFAULT_RETRY_DELAYS_MS = [500, 1500] as const;

function defaultSleep(ms: number): Promise<void> {
  const g = globalThis as {
    setTimeout?: (cb: () => void, delay: number) => unknown;
  };
  if (typeof g.setTimeout === "function") {
    const timer = g.setTimeout;
    return new Promise((resolve) => {
      timer(resolve, ms);
    });
  }
  return Promise.resolve();
}

export class ChunkLoadError extends Error {
  readonly url: string;
  readonly status?: number;

  constructor(message: string, url: string, status?: number) {
    super(message);
    this.name = "ChunkLoadError";
    this.url = url;
    this.status = status;
  }
}

export class ChunkLoader {
  private readonly fetcher: Fetcher;
  private readonly baseUrl: string;
  private readonly retryDelaysMs: readonly number[];
  private readonly sleep: (ms: number) => Promise<void>;

  private manifest: WorldManifest | null = null;
  private globalChunk: GlobalChunk | null = null;
  private identityPool: IdentityPool | null = null;
  private characterPack: AnyCharacterAssetManifest | null = null;
  private characterPacks = new Map<string, AnyCharacterAssetManifest>();
  private currentLocale = "";
  private readonly storyletChunks = new Map<string, StoryletChunk>();
  private readonly localeChunks = new Map<string, Map<string, LocaleChunk>>();
  private readonly svgCache = new Map<string, string>();
  private readonly inflightPrefetches = new Set<string>();

  constructor(options: ChunkLoaderOptions) {
    this.fetcher = options.fetcher;
    this.baseUrl = (options.baseUrl ?? ".").replace(/\/+$/, "");
    this.retryDelaysMs = options.retryDelaysMs ?? DEFAULT_RETRY_DELAYS_MS;
    this.sleep = options.sleep ?? defaultSleep;
  }

  private buildUrl(relativePath: string, versionToken: string | boolean = true): string {
    const cleanPath = relativePath.replace(/^\/+/, "");
    const base = this.baseUrl === "" ? cleanPath : `${this.baseUrl}/${cleanPath}`;
    if (versionToken === false) {
      return base;
    }
    const token =
      typeof versionToken === "string" && versionToken.length > 0
        ? versionToken
        : this.manifest?.worldHash;
    if (!token) {
      return base;
    }
    const separator = base.includes("?") ? "&" : "?";
    return `${base}${separator}v=${encodeURIComponent(token)}`;
  }

  private async fetchWithRetry<T>(
    url: string,
    extract: (res: FetchResponse) => Promise<T>,
  ): Promise<T> {
    let lastError: unknown;
    const totalAttempts = 1 + this.retryDelaysMs.length;
    for (let attempt = 0; attempt < totalAttempts; attempt++) {
      try {
        const res = await this.fetcher(url);
        if (!res.ok) {
          throw new ChunkLoadError(`HTTP ${res.status} fetching ${url}`, url, res.status);
        }
        return await extract(res);
      } catch (err) {
        lastError = err;
        const delay = this.retryDelaysMs[attempt];
        if (delay !== undefined) {
          await this.sleep(delay);
        }
      }
    }
    if (lastError instanceof Error) {
      throw lastError;
    }
    throw new ChunkLoadError(`Failed to fetch ${url}`, url);
  }

  private fetchJsonWithRetry(url: string): Promise<unknown> {
    return this.fetchWithRetry(url, (res) => res.json());
  }

  private fetchTextWithRetry(url: string): Promise<string> {
    return this.fetchWithRetry(url, (res) => res.text());
  }

  private getLocaleMap(lang: string): Map<string, LocaleChunk> {
    let map = this.localeChunks.get(lang);
    if (!map) {
      map = new Map<string, LocaleChunk>();
      this.localeChunks.set(lang, map);
    }
    return map;
  }

  async init(preferredLocale?: string): Promise<{
    manifest: WorldManifest;
    globalChunk: GlobalChunk;
    locale: string;
  }> {
    if (this.manifest && this.globalChunk) {
      const targetLocale =
        preferredLocale && this.manifest.locales.includes(preferredLocale)
          ? preferredLocale
          : this.currentLocale || this.manifest.defaultLocale;
      if (targetLocale !== this.currentLocale) {
        await this.switchLocale(targetLocale, [this.manifest.initialChunkId]);
      }
      return {
        manifest: this.manifest,
        globalChunk: this.globalChunk,
        locale: this.currentLocale,
      };
    }

    const manifestUrl = this.buildUrl("manifest.json", false);
    const rawManifest = await this.fetchJsonWithRetry(manifestUrl);
    const manifest = assertWorldManifest(rawManifest);
    this.manifest = manifest;

    const chosenLocale =
      preferredLocale && manifest.locales.includes(preferredLocale)
        ? preferredLocale
        : manifest.defaultLocale;

    const identityPoolPromise: Promise<IdentityPool | null> = manifest.identityPool?.path
      ? this.fetchJsonWithRetry(this.buildUrl(manifest.identityPool.path))
          .then((raw) => assertIdentityPool(raw))
          .catch((err) => {
            const globalConsole = (
              globalThis as { console?: { error?: (...args: unknown[]) => void } }
            ).console;
            globalConsole?.error?.("[zerostory]", {
              assetKind: "identity-pool",
              path: manifest.identityPool?.path,
              err,
            });
            return null;
          })
      : Promise.resolve(null);

    const characterPackPromise: Promise<AnyCharacterAssetManifest | null> = manifest.characterPack
      ?.path
      ? this.fetchJsonWithRetry(this.buildUrl(manifest.characterPack.path))
          .then((raw) => assertCharacterAssetManifest(raw))
          .catch((err) => {
            const globalConsole = (
              globalThis as { console?: { error?: (...args: unknown[]) => void } }
            ).console;
            globalConsole?.error?.("[zerostory]", {
              assetKind: "character-pack",
              path: manifest.characterPack?.path,
              err,
            });
            return null;
          })
      : Promise.resolve(null);

    const characterPacksEntries = Object.entries(manifest.characterPacks ?? {});
    const characterPacksPromise: Promise<Array<[string, AnyCharacterAssetManifest | null]>> =
      Promise.all(
        characterPacksEntries.map(async ([profileId, ref]) => {
          try {
            const raw = await this.fetchJsonWithRetry(this.buildUrl(ref.path));
            return [profileId, assertCharacterAssetManifest(raw)] as [
              string,
              AnyCharacterAssetManifest | null,
            ];
          } catch (err) {
            const globalConsole = (
              globalThis as { console?: { error?: (...args: unknown[]) => void } }
            ).console;
            globalConsole?.error?.("[zerostory]", {
              assetKind: "character-pack",
              profileId,
              path: ref.path,
              err,
            });
            return [profileId, null] as [string, AnyCharacterAssetManifest | null];
          }
        }),
      );

    const [
      rawGlobal,
      rawInitialChunk,
      rawGlobalLocale,
      rawInitialLocale,
      loadedIdentityPool,
      loadedCharacterPack,
      loadedCharacterPacks,
    ] = await Promise.all([
      this.fetchJsonWithRetry(this.buildUrl("chunks/global.json")),
      this.fetchJsonWithRetry(this.buildUrl(`chunks/${manifest.initialChunkId}.json`)),
      this.fetchJsonWithRetry(this.buildUrl(`locales/${chosenLocale}/global.json`)),
      this.fetchJsonWithRetry(
        this.buildUrl(`locales/${chosenLocale}/${manifest.initialChunkId}.json`),
      ),
      identityPoolPromise,
      characterPackPromise,
      characterPacksPromise,
    ]);

    const globalChunk = assertGlobalChunk(rawGlobal);
    const initialChunk = assertStoryletChunk(rawInitialChunk);
    const globalLocale = assertLocaleChunk(rawGlobalLocale);
    const initialLocale = assertLocaleChunk(rawInitialLocale);

    this.globalChunk = globalChunk;
    this.identityPool = loadedIdentityPool;
    this.characterPack = loadedCharacterPack;
    this.characterPacks.clear();
    for (const [profileId, pack] of loadedCharacterPacks) {
      if (pack) this.characterPacks.set(profileId, pack);
    }
    this.currentLocale = chosenLocale;
    this.storyletChunks.set(initialChunk.chunkId, initialChunk);

    const localeMap = this.getLocaleMap(chosenLocale);
    localeMap.set("global", globalLocale);
    localeMap.set(initialChunk.chunkId, initialLocale);

    this.prefetchForChunk(manifest.initialChunkId);

    return { manifest, globalChunk, locale: chosenLocale };
  }

  private async loadChunkAndLocale(chunkId: string, locale: string): Promise<void> {
    const localeMap = this.getLocaleMap(locale);
    const needChunk = !this.storyletChunks.has(chunkId);
    const needLocale = !localeMap.has(chunkId);

    const tasks: Array<Promise<void>> = [];
    if (needChunk) {
      tasks.push(
        this.fetchJsonWithRetry(this.buildUrl(`chunks/${chunkId}.json`)).then((raw) => {
          const parsed = assertStoryletChunk(raw);
          this.storyletChunks.set(chunkId, parsed);
        }),
      );
    }
    if (needLocale) {
      tasks.push(
        this.fetchJsonWithRetry(this.buildUrl(`locales/${locale}/${chunkId}.json`)).then((raw) => {
          const parsed = assertLocaleChunk(raw);
          localeMap.set(chunkId, parsed);
        }),
      );
    }
    await Promise.all(tasks);
  }

  async ensureChunksForState(state: GameState): Promise<string[]> {
    const manifest = this.getManifest();
    const requiredIds = new Set<string>(state.loadedChunkIds);
    requiredIds.add(manifest.initialChunkId);

    for (const entry of Object.values(manifest.chunks)) {
      if (evaluatePredicate(entry.loadTrigger, state)) {
        requiredIds.add(entry.chunkId);
      }
    }

    const idsToLoad = [...requiredIds];
    await Promise.all(idsToLoad.map((id) => this.loadChunkAndLocale(id, this.currentLocale)));

    for (const id of idsToLoad) {
      this.prefetchForChunk(id);
    }

    return idsToLoad;
  }

  async loadAllChunks(): Promise<string[]> {
    const manifest = this.getManifest();
    const allIds = Object.keys(manifest.chunks);
    await Promise.all(allIds.map((id) => this.loadChunkAndLocale(id, this.currentLocale)));
    return allIds;
  }

  /**
   * Lazily fetch only locale JSON files (`locales/<currentLocale>/<chunkId>.json`)
   * without fetching storylet chunks. When `ignoreMissing` is true, chunks that were
   * removed in a newer World Pack version are skipped instead of throwing.
   */
  async ensureLocaleChunks(
    chunkIds: ReadonlyArray<string>,
    options: { ignoreMissing?: boolean } = {},
  ): Promise<string[]> {
    const manifest = this.getManifest();
    const locale = this.currentLocale;
    const localeMap = this.getLocaleMap(locale);
    const ignoreMissing = options.ignoreMissing ?? false;

    const uniqueIds: string[] = [];
    const seen = new Set<string>();
    for (const id of chunkIds) {
      if (!id || id === "global" || seen.has(id)) continue;
      seen.add(id);
      if (ignoreMissing && !Object.hasOwn(manifest.chunks, id)) {
        continue;
      }
      uniqueIds.push(id);
    }

    const loaded: string[] = [];
    await Promise.all(
      uniqueIds.map(async (chunkId) => {
        if (localeMap.has(chunkId)) {
          loaded.push(chunkId);
          return;
        }
        try {
          const raw = await this.fetchJsonWithRetry(
            this.buildUrl(`locales/${locale}/${chunkId}.json`),
          );
          localeMap.set(chunkId, assertLocaleChunk(raw));
          loaded.push(chunkId);
        } catch (err) {
          if (!ignoreMissing) {
            throw err;
          }
        }
      }),
    );

    return loaded;
  }

  private prefetchForChunk(chunkId: string): void {
    const manifest = this.manifest;
    if (!manifest) return;

    const entry = manifest.chunks[chunkId];
    if (entry) {
      for (const nextId of entry.prefetchNext) {
        const key = `chunk:${this.currentLocale}:${nextId}`;
        if (!this.storyletChunks.has(nextId) && !this.inflightPrefetches.has(key)) {
          this.inflightPrefetches.add(key);
          void this.loadChunkAndLocale(nextId, this.currentLocale)
            .catch(() => {
              // Fire-and-forget prefetch ignores transient failures
            })
            .finally(() => {
              this.inflightPrefetches.delete(key);
            });
        }
      }
    }

    const loadedChunk = this.storyletChunks.get(chunkId);
    if (loadedChunk) {
      const seenTags = new Set<string>();
      for (const storylet of loadedChunk.storylets) {
        if (!seenTags.has(storylet.bgTag)) {
          seenTags.add(storylet.bgTag);
          this.prefetchSvg(storylet.bgTag);
        }
      }
    }
  }

  prefetchSvg(bgTag: string): void {
    if (this.svgCache.has(bgTag)) return;
    const key = `svg:${bgTag}`;
    if (this.inflightPrefetches.has(key)) return;
    const manifest = this.manifest;
    const asset = manifest?.assets[bgTag];
    if (!asset || asset.kind !== "image" || asset.format !== "svg") return;

    this.inflightPrefetches.add(key);
    void this.getAssetSvg(bgTag)
      .catch((err) => {
        const g = globalThis as {
          console?: { error?: (...args: unknown[]) => void };
        };
        g.console?.error?.("[zerostory]", { assetKind: "svg", bgTag, err });
      })
      .finally(() => {
        this.inflightPrefetches.delete(key);
      });
  }

  async switchLocale(lang: string, loadedChunkIds: ReadonlyArray<string>): Promise<void> {
    const manifest = this.getManifest();
    if (!manifest.locales.includes(lang)) {
      throw new Error(`Unsupported locale: ${lang}`);
    }
    if (lang === this.currentLocale) {
      return;
    }

    const existing = this.localeChunks.get(lang);
    const staged = new Map<string, LocaleChunk>(existing ? existing.entries() : []);

    const keysToFetch = ["global", ...new Set([...loadedChunkIds, ...this.storyletChunks.keys()])];
    const missingKeys = keysToFetch.filter((key) => !staged.has(key));

    const fetched = await Promise.all(
      missingKeys.map(async (key) => {
        const raw = await this.fetchJsonWithRetry(this.buildUrl(`locales/${lang}/${key}.json`));
        return [key, assertLocaleChunk(raw)] as const;
      }),
    );

    for (const [key, chunk] of fetched) {
      staged.set(key, chunk);
    }

    this.localeChunks.set(lang, staged);
    this.currentLocale = lang;
  }

  async getAssetSvg(bgTag: string): Promise<string> {
    const cached = this.svgCache.get(bgTag);
    if (cached !== undefined) {
      return cached;
    }
    const manifest = this.getManifest();
    const asset = manifest.assets[bgTag];
    if (!asset || asset.kind !== "image" || asset.format !== "svg") {
      throw new Error(`Asset "${bgTag}" is not a declared SVG image asset.`);
    }
    const version = asset.sha256 ? asset.sha256.slice(0, 12) : true;
    const svgText = await this.fetchTextWithRetry(this.buildUrl(asset.path, version));
    this.svgCache.set(bgTag, svgText);
    return svgText;
  }

  getAssetEntry(tag: string): AssetManifestEntry | undefined {
    return this.manifest?.assets[tag];
  }

  getAudioAsset(tag: string): AudioAssetManifestEntry | undefined {
    const asset = this.manifest?.assets[tag];
    if (asset && asset.kind === "audio") {
      return asset;
    }
    return undefined;
  }

  resolveUrl(relativePath: string, versionToken?: string): string {
    return this.buildUrl(relativePath, versionToken ?? true);
  }

  getAssetUrl(bgTag: string): string {
    const manifest = this.getManifest();
    const asset = manifest.assets[bgTag];
    if (!asset) {
      return "";
    }
    const version = asset.sha256 ? asset.sha256.slice(0, 12) : true;
    return this.buildUrl(asset.path, version);
  }

  getManifest(): WorldManifest {
    if (!this.manifest) {
      throw new Error("ChunkLoader has not been initialized");
    }
    return this.manifest;
  }

  getGlobalChunk(): GlobalChunk {
    if (!this.globalChunk) {
      throw new Error("ChunkLoader has not been initialized");
    }
    return this.globalChunk;
  }

  getLocale(): string {
    return this.currentLocale;
  }

  getAllLoadedStorylets(loadedChunkIds: ReadonlyArray<string>): Storylet[] {
    const globalChunk = this.getGlobalChunk();
    const all: Storylet[] = [...globalChunk.globalStorylets];
    const seen = new Set<string>();
    for (const chunkId of loadedChunkIds) {
      if (seen.has(chunkId)) continue;
      seen.add(chunkId);
      const chunk = this.storyletChunks.get(chunkId);
      if (chunk) {
        for (const storylet of chunk.storylets) {
          all.push(storylet);
        }
      }
    }
    return all;
  }

  getIdentityPool(): IdentityPool | null {
    return this.identityPool;
  }

  getCharacterPack(): AnyCharacterAssetManifest | null {
    return this.characterPack;
  }

  getCharacterPackByProfile(profileId?: string): AnyCharacterAssetManifest | null {
    if (!profileId || profileId === "mc") {
      return this.characterPack;
    }
    return this.characterPacks.get(profileId) ?? null;
  }

  getCharacterPacks(): ReadonlyMap<string, AnyCharacterAssetManifest> {
    return this.characterPacks;
  }

  tryTranslate(
    key: string,
    state?: GameState,
    context?: InterpolationContext | ResolvedPersonaView,
  ): string | undefined {
    const localeMap = this.localeChunks.get(this.currentLocale);
    let raw: string | undefined;
    if (localeMap) {
      for (const chunk of localeMap.values()) {
        if (chunk[key] !== undefined) {
          raw = chunk[key];
          break;
        }
      }
    }
    if (raw === undefined) {
      return undefined;
    }
    return state ? interpolateText(raw, state, undefined, context) : raw;
  }

  translate(
    key: string,
    state?: GameState,
    context?: InterpolationContext | ResolvedPersonaView,
  ): string {
    const translated = this.tryTranslate(key, state, context);
    if (translated !== undefined) {
      return translated;
    }
    return state ? interpolateText(key, state, undefined, context) : key;
  }
}
