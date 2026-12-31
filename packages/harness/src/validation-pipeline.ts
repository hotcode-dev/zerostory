import type {
  CoherenceRule,
  HarnessDiagnostic,
  I18nProfile,
  LocaleQaRule,
} from "@zerostory/schema";
import { duplicateMatchesToDiagnostics, findDuplicates } from "./dedup.ts";
import { validateAllLocales } from "./i18n-qa.ts";
import {
  type SourceProvenanceMap,
  type StaticValidationResult,
  type WorldBundleData,
  validateWorldStatic,
} from "./static-validator.ts";

// Structural subset of the world config the pipeline consumes.
export interface ValidationWorldConfig {
  defaultLocale: string;
  qa?: {
    coherenceRules?: ReadonlyArray<CoherenceRule>;
    dedupThreshold?: number;
    i18nProfile?: I18nProfile;
    localeRules?: Record<string, LocaleQaRule>;
  };
  identity?: { enableProseTokens?: boolean };
}

// Stages run unless explicitly disabled; callers own their gating.
export interface ValidationPipelineStages {
  static?: boolean;
  dedup?: boolean;
  i18n?: boolean;
}

export interface ValidationPipelineResult {
  diagnostics: HarnessDiagnostic[];
  staticRes?: StaticValidationResult; // present only when the static stage ran
}

export function runValidationPipeline(
  bundle: WorldBundleData,
  world: ValidationWorldConfig,
  provenance: SourceProvenanceMap,
  stages: ValidationPipelineStages = {},
): ValidationPipelineResult {
  const diagnostics: HarnessDiagnostic[] = [];
  let staticRes: StaticValidationResult | undefined;

  if (stages.static ?? true) {
    staticRes = validateWorldStatic(bundle, {
      provenance,
      coherenceRules: world.qa?.coherenceRules,
    });
    diagnostics.push(...staticRes.diagnostics);
  }

  if (stages.dedup ?? true) {
    const allStorylets = [
      ...bundle.globalChunk.globalStorylets,
      ...Object.values(bundle.chunks).flatMap((c) => c.storylets),
    ];
    const baseLoc = bundle.locales[world.defaultLocale] ?? {};
    const chunkById = new Map<string, string>();
    const candidates = allStorylets.map((s) => {
      chunkById.set(s.id, s.chunkId);
      const locChunk = s.chunkId === "global" ? baseLoc.global : baseLoc[s.chunkId];
      const title = locChunk?.[s.titleKey] ?? "";
      const body = locChunk?.[s.bodyKey] ?? "";
      return { id: s.id, text: `${title} ${body}`.trim(), chunkId: s.chunkId };
    });
    const matches = findDuplicates(
      candidates,
      world.qa?.dedupThreshold ?? 0.78,
      world.defaultLocale,
    );
    diagnostics.push(...duplicateMatchesToDiagnostics(matches, chunkById));
  }

  if (stages.i18n ?? true) {
    const i18nRes = validateAllLocales(bundle.locales, world.defaultLocale, {
      defaultLocale: world.defaultLocale,
      allowPersonaProseTokens: world.identity?.enableProseTokens ?? false,
      profile: world.qa?.i18nProfile ?? "generic",
      localeRules: world.qa?.localeRules,
    });
    diagnostics.push(...i18nRes.diagnostics);
  }

  return { diagnostics, staticRes };
}
