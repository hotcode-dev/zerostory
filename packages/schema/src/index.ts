export * from "./age.ts";
export * from "./audio.ts";
export * from "./cast.ts";
export * from "./character.ts";
export * from "./events.ts";
export * from "./focus.ts";
export * from "./identity.ts";
export * from "./item.ts";
export * from "./predicate.ts";
export * from "./primitives.ts";
export * from "./router.ts";
export * from "./scene.ts";
export * from "./source.ts";
export * from "./state.ts";
export * from "./theme.ts";
export * from "./world.ts";

import { CliJsonEnvelopeSchema, HarnessDiagnosticSchema } from "./events.ts";
import { IdentityPoolSchema } from "./identity.ts";
import { LocaleChunkSchema, StoryletSourceSchema, WorldSourceConfigSchema } from "./source.ts";
import { WorldManifestSchema } from "./world.ts";

export const SCHEMA_REGISTRY = {
  world: WorldSourceConfigSchema,
  storylet: StoryletSourceSchema,
  locale: LocaleChunkSchema,
  identity: IdentityPoolSchema,
  manifest: WorldManifestSchema,
  diagnostics: HarnessDiagnosticSchema,
  envelope: CliJsonEnvelopeSchema,
} as const;
export type SchemaRegistryKey = keyof typeof SCHEMA_REGISTRY;
