import type {
  CastConfig,
  GameState,
  IdentityPool,
  NpcCategory,
  NpcRecord,
  NpcStatus,
} from "@zerostory/schema";
import { clampIndex, pickLocalizedValue } from "./identity-resolver.ts";
import { SeededRNG } from "./rng.ts";

export interface CastIdentityRollOptions {
  identityPool?: IdentityPool | null;
  defaultLocale?: string;
  personaCountryIndex?: number;
}

export interface CastIdentityResolveContext {
  pool?: IdentityPool | null;
  locale: string;
  defaultLocale: string;
}

function rollIdentityNameIndices(
  rng: SeededRNG,
  category: NpcCategory,
  opts?: CastIdentityRollOptions,
): { nameIndex: number; countryIndex?: number } {
  const pool = opts?.identityPool;
  if (!pool || pool.countries.length === 0) {
    return { nameIndex: rng.nextInt(0x7fffffff) };
  }
  const countryIndex =
    category === "family" && opts.personaCountryIndex !== undefined
      ? clampIndex(opts.personaCountryIndex, pool.countries.length)
      : (rng.pickWeighted(
          pool.countries.map((country, index) => ({
            item: index,
            weight: country.weight,
          })),
        ) ?? 0);
  const country = pool.countries[clampIndex(countryIndex, pool.countries.length)];
  const defaultLocale = opts.defaultLocale ?? "en";
  const names = country
    ? (pickLocalizedValue(country.names, defaultLocale, defaultLocale) ?? [])
    : [];
  const nameIndex = names.length > 0 ? rng.nextInt(names.length) : 0;
  return { nameIndex, countryIndex };
}

const CAST_INIT_SEED_XOR = 0x3c6ef372;
const CAST_SPAWN_SEED_XOR = 0x6b43a9b5;
const CAST_SPAWN_STEP_MULT = 0x9e3779b1;
export const MAX_CAST_ARCHIVE_SIZE = 32;

export interface ActiveNpcContext {
  name: string;
  role: string;
  affinity: number;
  trait: string;
}

export interface NpcFilter {
  category?: NpcCategory;
  templateId?: string;
  status?: NpcStatus;
  minAffinity?: number;
  maxAffinity?: number;
}

function clampAffinity(value: number): number {
  if (value < 0) return 0;
  if (value > 100) return 100;
  return value;
}

function rollTraitIndices(rng: SeededRNG, traitCount: number, traitPoolSize: number): number[] {
  if (traitCount <= 0 || traitPoolSize <= 0) {
    return [];
  }
  const count = Math.min(traitCount, traitPoolSize);
  const available: number[] = [];
  for (let i = 0; i < traitPoolSize; i++) {
    available.push(i);
  }
  const picked: number[] = [];
  for (let i = 0; i < count; i++) {
    const idx = rng.nextInt(available.length);
    const chosen = available.splice(idx, 1)[0];
    if (chosen !== undefined) {
      picked.push(chosen);
    }
  }
  return picked;
}

export function countLivingNpcs(cast: Record<string, NpcRecord> | undefined): number {
  if (!cast) return 0;
  let count = 0;
  for (const npc of Object.values(cast)) {
    if (npc.status === "alive") {
      count += 1;
    }
  }
  return count;
}

export function rollInitialCast(
  seed: number,
  castConfig: CastConfig,
  identityOpts?: CastIdentityRollOptions,
): { cast: Record<string, NpcRecord>; castSpawnCount: number } {
  const isolatedSeed = (seed ^ CAST_INIT_SEED_XOR) >>> 0;
  const rng = new SeededRNG(isolatedSeed);

  const cast: Record<string, NpcRecord> = {};
  let spawnCount = 0;
  let livingCount = 0;

  for (const template of castConfig.templates) {
    for (let i = 0; i < template.initialCount; i++) {
      if (livingCount >= castConfig.maxCastSize || spawnCount >= MAX_CAST_ARCHIVE_SIZE) {
        return { cast, castSpawnCount: spawnCount };
      }
      let nameIndex = 0;
      let countryIndex: number | undefined;
      if (template.namePoolId === "$identity") {
        const rolled = rollIdentityNameIndices(rng, template.category, identityOpts);
        nameIndex = rolled.nameIndex;
        countryIndex = rolled.countryIndex;
      } else {
        const poolSize = castConfig.namePoolSizes[template.namePoolId] ?? 1;
        nameIndex = poolSize > 0 ? rng.nextInt(poolSize) : 0;
      }
      const traitIndices = rollTraitIndices(rng, template.traitCount, castConfig.traitPoolSize);
      const id = `npc_${spawnCount}`;
      cast[id] = {
        id,
        templateId: template.id,
        category: template.category,
        nameIndex,
        ...(countryIndex !== undefined ? { countryIndex } : {}),
        traitIndices,
        status: "alive",
        affinity: clampAffinity(template.initialAffinity),
        joinedPhase: 1,
      };
      spawnCount += 1;
      livingCount += 1;
    }
  }

  return { cast, castSpawnCount: spawnCount };
}

export function spawnNpcFromTemplate(
  state: GameState,
  castConfig: CastConfig,
  templateId: string,
  initialAffinity?: number,
  identityOpts?: CastIdentityRollOptions,
): { npc: NpcRecord | null; nextCast: Record<string, NpcRecord>; nextSpawnCount: number } {
  const existingCast = state.cast ?? {};
  const nextCast: Record<string, NpcRecord> = {};
  for (const [id, npc] of Object.entries(existingCast)) {
    nextCast[id] = {
      ...npc,
      traitIndices: [...npc.traitIndices],
      ...(npc.actionCooldowns ? { actionCooldowns: { ...npc.actionCooldowns } } : {}),
    };
  }

  const currentTotal = Object.keys(nextCast).length;
  const currentSpawnCount = state.castSpawnCount ?? currentTotal;

  const template = castConfig.templates.find((t) => t.id === templateId);
  if (!template) {
    return { npc: null, nextCast, nextSpawnCount: currentSpawnCount };
  }

  const livingCount = countLivingNpcs(nextCast);
  if (livingCount >= castConfig.maxCastSize || currentTotal >= MAX_CAST_ARCHIVE_SIZE) {
    return { npc: null, nextCast, nextSpawnCount: currentSpawnCount };
  }

  const isolatedSeed =
    ((state.seed ^ CAST_SPAWN_SEED_XOR) + Math.imul(currentSpawnCount, CAST_SPAWN_STEP_MULT)) >>> 0;
  const rng = new SeededRNG(isolatedSeed);

  let nameIndex = 0;
  let countryIndex: number | undefined;
  if (template.namePoolId === "$identity") {
    const rolled = rollIdentityNameIndices(rng, template.category, {
      ...identityOpts,
      personaCountryIndex: identityOpts?.personaCountryIndex ?? state.persona?.countryIndex,
    });
    nameIndex = rolled.nameIndex;
    countryIndex = rolled.countryIndex;
  } else {
    const poolSize = castConfig.namePoolSizes[template.namePoolId] ?? 1;
    nameIndex = poolSize > 0 ? rng.nextInt(poolSize) : 0;
  }
  const traitIndices = rollTraitIndices(rng, template.traitCount, castConfig.traitPoolSize);

  let nextIdx = currentSpawnCount;
  while (Object.hasOwn(nextCast, `npc_${nextIdx}`)) {
    nextIdx += 1;
  }
  const id = `npc_${nextIdx}`;
  const npc: NpcRecord = {
    id,
    templateId: template.id,
    category: template.category,
    nameIndex,
    ...(countryIndex !== undefined ? { countryIndex } : {}),
    traitIndices,
    status: "alive",
    affinity: clampAffinity(initialAffinity ?? template.initialAffinity),
    joinedPhase: state.phase,
  };
  nextCast[id] = npc;

  return { npc, nextCast, nextSpawnCount: nextIdx + 1 };
}

export function resolveNpcTargetImpl(
  state: GameState,
  target: string,
  overrideActiveNpcId: string | undefined,
  available?: (npc: NpcRecord) => boolean,
): NpcRecord | null {
  const cast = state.cast;
  if (!cast) return null;

  if (target === "$active" || target === "$self") {
    const activeId = overrideActiveNpcId ?? state.activeNpcId;
    if (!activeId || !Object.hasOwn(cast, activeId)) return null;
    const npc = cast[activeId] ?? null;
    return npc && (!available || available(npc)) ? npc : null;
  }

  if (Object.hasOwn(cast, target)) {
    const npc = cast[target] ?? null;
    return npc && (!available || available(npc)) ? npc : null;
  }

  const matchingByTemplate = Object.values(cast)
    .filter(
      (npc) =>
        npc.status === "alive" && npc.templateId === target && (!available || available(npc)),
    )
    .sort((a, b) => {
      if (a.joinedPhase !== b.joinedPhase) {
        return a.joinedPhase - b.joinedPhase;
      }
      return a.id.localeCompare(b.id);
    });

  return matchingByTemplate[0] ?? null;
}

export function resolveNpcTarget(
  state: GameState,
  target: string,
  overrideActiveNpcId?: string,
): NpcRecord | null {
  return resolveNpcTargetImpl(state, target, overrideActiveNpcId);
}

export function matchesNpcFilter(npc: NpcRecord, filter: NpcFilter): boolean {
  if (filter.category !== undefined && npc.category !== filter.category) {
    return false;
  }
  if (filter.templateId !== undefined && npc.templateId !== filter.templateId) {
    return false;
  }
  if (filter.status !== undefined && npc.status !== filter.status) {
    return false;
  }
  if (filter.minAffinity !== undefined && npc.affinity < filter.minAffinity) {
    return false;
  }
  if (filter.maxAffinity !== undefined && npc.affinity > filter.maxAffinity) {
    return false;
  }
  return true;
}

export function findMatchingNpcs(state: GameState, filter: NpcFilter): NpcRecord[] {
  const cast = state.cast;
  if (!cast) return [];
  return Object.values(cast)
    .filter((npc) => matchesNpcFilter(npc, filter))
    .sort((a, b) => a.id.localeCompare(b.id));
}

export function resolveNpcStrings(
  npc: NpcRecord,
  castConfig: CastConfig,
  translate: (key: string) => string,
  identity?: CastIdentityResolveContext,
): { name: string; role: string; traits: string[] } {
  const template = castConfig.templates.find((t) => t.id === npc.templateId);
  let name: string;
  if (template?.namePoolId === "$identity") {
    const pool = identity?.pool;
    if (pool && pool.countries.length > 0) {
      const countryIdx =
        npc.countryIndex !== undefined
          ? clampIndex(npc.countryIndex, pool.countries.length)
          : Math.abs(npc.nameIndex) % pool.countries.length;
      const country = pool.countries[countryIdx];
      const nameList = country
        ? (pickLocalizedValue(country.names, identity.locale, identity.defaultLocale) ?? [])
        : [];
      name =
        nameList.length > 0
          ? (nameList[Math.abs(npc.nameIndex) % nameList.length] ?? npc.id)
          : npc.id;
    } else {
      name = npc.id;
    }
  } else {
    const poolSize = template ? (castConfig.namePoolSizes[template.namePoolId] ?? 1) : 1;
    const nameIdx = clampIndex(npc.nameIndex, poolSize);
    name = template ? translate(`cast.pool.${template.namePoolId}.${nameIdx}`) : npc.id;
  }
  const role = template ? translate(template.roleKey) : npc.templateId;
  const traits: string[] = [];
  if (castConfig.traitPoolSize > 0) {
    for (const rawIdx of npc.traitIndices) {
      const idx = clampIndex(rawIdx, castConfig.traitPoolSize);
      traits.push(translate(`cast.trait.${idx}`));
    }
  }
  return { name, role, traits };
}

export function resolveNpcContext(
  npc: NpcRecord,
  castConfig: CastConfig,
  translate: (key: string) => string,
  identity?: CastIdentityResolveContext,
): ActiveNpcContext {
  const { name, role, traits } = resolveNpcStrings(npc, castConfig, translate, identity);
  return {
    name,
    role,
    affinity: npc.affinity,
    trait: traits[0] ?? "",
  };
}
