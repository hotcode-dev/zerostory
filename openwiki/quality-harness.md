---
type: "Reference"
title: "Quality Harness: Validation and Simulation"
description: "@zerostory/harness is the quality subsystem over a compiled WorldBundleData: static schema/coherence validation, TF-IDF duplicate-prose detection, locale-pair i18n QA, seeded Monte Carlo simulation with deterministic replay, and a self-contained HTML coverage report — packaged as reusable validation-pipeline and simulation-pipeline exports shared by the CLI and Studio server, gated by the validate/simulate/replay/inspect CLI commands."
tags: [harness, quality, static-validation, dedup, i18n, monte-carlo, simulation, coverage-report, cli-gates]
verified:
  - by: openwiki/0.9.0
    at: 2027-01-01T06:27:13.944Z
sources:
  - id: openwiki-source-6205c8780fd52ef6970f8590
    resource: repo://apps/studio/server/routes.ts
  - id: openwiki-source-16aa607e055e90cfbd560131
    resource: repo://packages/cli/src/commands/inspect.ts
  - id: openwiki-source-ac7573bebb6efa6b8258f5c2
    resource: repo://packages/cli/src/commands/replay.ts
  - id: openwiki-source-9ac05c87fda3554edd3ccb43
    resource: repo://packages/cli/src/commands/simulate.ts
  - id: openwiki-source-bb4b907617a13337143d816c
    resource: repo://packages/cli/src/commands/validate.ts
  - id: openwiki-source-76901053141acc058d393c7d
    resource: repo://packages/harness/src/dedup.ts
  - id: openwiki-source-8e3507355b4fb6cb2a795c76
    resource: repo://packages/harness/src/i18n-qa.ts
  - id: openwiki-source-8b9c136717276d1de1496dd4
    resource: repo://packages/harness/src/monte-carlo.ts
  - id: openwiki-source-5e644252afe5aeab59980c4f
    resource: repo://packages/harness/src/report-html.ts
  - id: openwiki-source-852b6e54036216d7765d391d
    resource: repo://packages/harness/src/simulation-pipeline.ts
  - id: openwiki-source-e2ab9590bbaa8e3eae3fbd4c
    resource: repo://packages/harness/src/static-validator.ts
  - id: openwiki-source-8b96c6775569365f71616561
    resource: repo://packages/harness/src/validation-pipeline.ts
generated: { by: "hermes", at: "2027-01-01T06:27:13.944Z" }
---


# Quality Harness: Validation and Simulation

`@zerostory/harness` (repo://packages/harness/src/index.ts) is the quality subsystem: it consumes a compiled `WorldBundleData` and emits `HarnessDiagnostic[]` (severity error/warning, tier, stable `code`, optional file/pointer provenance). The CLI commands in `packages/cli/src/commands/` are thin gates over it.

## Module Map

| Module | Responsibility |
| --- | --- |
| `bundle-loader` | Rebuilds `WorldBundleData` from a compiled `dist/` directory (manifest.json, chunks/, locales/) (repo://packages/harness/src/bundle-loader.ts#L13-L40) |
| `static-validator` | Schema re-validation, producer/consumer maps, coherence rules, entity inspection (repo://packages/harness/src/static-validator.ts#L353) |
| `dedup` | TF-IDF + cosine duplicate-prose detection (repo://packages/harness/src/dedup.ts#L144-L214) |
| `i18n-qa` | Locale-pair QA: key parity, persona prose tokens, Thai script ratio (repo://packages/harness/src/i18n-qa.ts#L233-L355) |
| `monte-carlo` | Seeded multi-strategy simulation, replay, trace tooling (repo://packages/harness/src/monte-carlo.ts#L1516) |
| `transcript` | Locale transcript rendering/dumping from replay traces (repo://packages/harness/src/transcript.ts#L53-L184) |
| `report-html` | Self-contained coverage heatmap HTML report (repo://packages/harness/src/report-html.ts#L78) |
| `validation-pipeline` | Shared static+dedup+i18n validation stages over a WorldBundleData, reused by CLI validate/build and Studio routes (repo://packages/harness/src/validation-pipeline.ts#L40) |
| `simulation-pipeline` | Shared Monte Carlo runner + summary shaping + coverage-report builder, reused by CLI simulate and the Studio simulate route (repo://packages/harness/src/simulation-pipeline.ts#L60) |

## Static Validation

`validateWorldStatic(bundle, { minStoryletsPerChunk, provenance, coherenceRules })` (repo://packages/harness/src/static-validator.ts#L353-L491) re-parses the manifest, global chunk, every storylet chunk, and every locale chunk against the Zod schemas, emitting tier-1 `INVALID_MANIFEST_SCHEMA` / `INVALID_GLOBAL_SCHEMA` / `INVALID_CHUNK_SCHEMA` / `INVALID_LOCALE_SCHEMA` errors, plus a tier-2 `THIN_CHUNK` warning when a chunk holds fewer than `minStoryletsPerChunk` storylets (default 5). It builds a producer/consumer map for flags and items (including identity-pool `initialFlags` producers) used by the report's 1-hop inspector.

World-configurable `coherenceRules` (from `world.json` `qa.coherenceRules`) add narrative-consistency gates matched by `bgTag`/`audioTag` prefixes: `COHERENCE_ASSET_CHUNK_MISMATCH` (asset used outside `allowedChunks`), `COHERENCE_GLOBAL_ASSET_UNGUARDED` (global storylet uses an asset without the required stat-equals condition), and `COHERENCE_FLAG_GUARD_MISSING` (asset use without the required flag guard) (repo://packages/harness/src/static-validator.ts#L1321-L1392). `inspectEntity` powers `zerostory inspect` across ten entity kinds (storylet, ending, flag, item, bgTag, audioTag, stat, axis, archetype, milestone).

## Dedup

`findDuplicates` tokenizes candidate prose (title + body of each storylet in the default locale) with `Intl.Segmenter` at word granularity, dropping `{{...}}` interpolation slots and an English+Thai stopword list, then compares TF-IDF vectors by cosine similarity (repo://packages/harness/src/dedup.ts#L63-L145). The threshold defaults to `0.78`, overridable via `world.qa.dedupThreshold` (repo://packages/harness/src/validation-pipeline.ts#L58-L77).

## i18n QA

`validateAllLocales` / `validateLocalePair` compare each secondary locale against the default locale: missing keys are `I18N_MISSING_KEY` errors, target-only keys are orphan errors; a missing default locale is a tier-1 `I18N_MISSING_DEFAULT_LOCALE` (repo://packages/harness/src/i18n-qa.ts#L233-L380). Persona prose tokens are flagged unless `identity.enableProseTokens` allows them. For the `th` locale under the `mobile-compact` profile (or a per-locale `checkScriptRatio` rule), `computeStrippedThaiRatio` measures the Latin-character ratio against a configurable allowlist (repo://packages/harness/src/i18n-qa.ts#L106-L147).

## Monte Carlo Simulation

`runMonteCarlo(bundle, options)` (repo://packages/harness/src/monte-carlo.ts#L1516-L1853) runs the engine headlessly with six bot strategies — `greedy`, `reckless`, `cautious`, `explorer`, `random`, `smart_human` (repo://packages/harness/src/monte-carlo.ts#L44-L51). `totalRuns` is split across the active strategies (default 50 per strategy), `baseSeed` defaults to 1000, `maxStoryletTurns` to 100, and `maxFocusTicks` to 240. The report tracks win rate, soft-lock count, average turns, ending/archetype/milestone coverage (with a `maxEndingShare` cap defaulting to 0.3), focus-mode visits, bridge briefs, and sample choice traces; `world.qa.winRateBand` and `maxEndingShare` tune the pass/fail expectations. `replayRun` re-executes a single seeded run deterministically, and `replayChoiceTrace` replays a recorded trace turn-by-turn. The shared `runSimulation` wrapper applies the option wiring (`winRateBand` tuple → `{ min, max }`, `maxEndingShare`, producer/consumer map) and shapes the 12-field `SimulationSummary` consumed by both the CLI and Studio (repo://packages/harness/src/simulation-pipeline.ts#L60-L96).

## Coverage Heatmap Report

`zerostory simulate --report` writes `report.json` and `report.html` into the world directory via `buildSimulationReport` from `@zerostory/harness` (repo://packages/cli/src/commands/simulate.ts#L89-L118, repo://packages/harness/src/simulation-pipeline.ts#L96-L114). `generateCoverageReportHtml` emits a self-contained single-file HTML document: KPI cards, a per-chunk phase/beat matrix with visit-heat buckets, ending distribution bars, diagnostics table, and a sticky 1-hop inspector backed by embedded JSON data (producer/consumer maps + replay traces) and one inline script; every interpolated world string passes through `escapeHtml` (repo://packages/harness/src/report-html.ts#L31-L36, repo://packages/harness/src/report-html.ts#L179-L283).

## CLI Gate Semantics

- **`validate`** — `--only static,dedup,i18n,media` restricts phases (media phase runs asset probing/bundling diagnostics); `--chunk`/`--storylet`/`--locale` filter diagnostics; `--strict` promotes every warning to error; diagnostics slice at `--limit` (default 50) unless `--all` (repo://packages/cli/src/commands/validate.ts#L65-L102).
- **`simulate`** — `--runs` defaults to 5000 with a hard cap `MAX_SIMULATE_RUNS = 10_000`; `--seed` defaults to 1; `--strategy` accepts `all` or a comma list validated against `BotStrategySchema`; `--include-traces`/`--max-traces` (default 3) attach replay traces (repo://packages/cli/src/commands/simulate.ts#L21-L66).
- **`replay`** — requires `--seed <n>`; `--strategy` defaults to `random`; `--choices` forces a comma-separated action id sequence (repo://packages/cli/src/commands/replay.ts#L14-L64).
- **`inspect`** — requires `--id`; unknown ids yield `INSPECT_NOT_FOUND`, multiple matches `INSPECT_AMBIGUOUS` (repo://packages/cli/src/commands/inspect.ts#L25-L79).

All gates return through the shared `CliJsonEnvelope` (`ok`, `command`, schema versions, `worldHash`, `summary`, sliced `diagnostics`, optional `data`) with exit codes `0` pass / `1` gate failure / `2` usage error (repo://packages/cli/src/envelope.ts#L119-L198). Test coverage for the harness and engine packages is enforced at 0.85 line/function by `bunfig.toml`.
