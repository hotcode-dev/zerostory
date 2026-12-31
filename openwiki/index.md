---
okf_version: "0.2"
---

# Files

- [Monorepo Architecture](architecture.md) - ZeroStory is a Bun monorepo of six public packages and two apps; world source JSON flows through schema validation, the engine/harness, and the compiler exporter into a headless World Pack consumed by the web shell and Studio.
- [Compiler and CLI Toolchain](compiler-cli.md) - @zerostory/compiler loads and validates world source under a symlink-safe filesystem confinement model, exports headless World Packs, sanitizes/probes media, diffs locales against SHA-256 lockfiles, and runs optional-dependency generators; @zerostory/cli exposes 12 commands with uniform JSON envelopes, exit codes, and a portable SKILL.md installer.
- [Engine Runtime: Schema and Game Session](engine-runtime.md)
- [Quality Harness: Validation and Simulation](quality-harness.md)
- [Quickstart](quickstart.md) - Prerequisites, install/build order, first CLI runs against the lighthouse-test reference world, Studio and preview launch, and the .zerofactory/precommit.sh verification gate — with a routing map to the deeper wiki pages.
- [Studio, Web Preview, and Reference Worlds](studio-web-worlds.md) - apps/studio is a local authoring Studio (dual-host Bun server with launch-secret auth, SSE file watcher, ETag/If-Match recipe editor, SvelteKit UI); apps/web is a zero-framework, zero-Zod 9:16 preview shell with a Playwright smoke runner; worlds/ holds two committed reference worlds used as build fixtures and smoke targets.
