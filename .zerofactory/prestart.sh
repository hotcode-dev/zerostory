#!/usr/bin/env bash
# Zero Factory worktree pre-start — hotcode-dev-zerostory.
#
# Fast, idempotent, deterministic bootstrap (0 LLM tokens) run by the ZF
# dispatcher inside each isolated Git worktree (cwd=worktree, clean child env
# + ZEROFACTORY_* vars) immediately before zf-builder / zf-reviewer prompt
# assembly. It resolves the bun runtime, hydrates gitignored node_modules from
# the frozen lockfile, rebuilds the gitignored workspace dist/ outputs when
# missing or stale, runs a fast Biome baseline (no --write), and prints a
# compact context block. Git-clean: node_modules/ and dist/ are gitignored and
# nothing else is written, so `git status --porcelain` is unchanged.
#
# Exit codes:
#   0  -> ready; stdout (< 4,000 chars) is injected into the worker prompt.
#   1  -> soft warning (conflicts pending, hydration or baseline failed);
#         combined output is injected as "Worktree Pre-Start Warning".
#   78 -> EX_CONFIG hard block (bun missing); aborts launch, 0 tokens spent.
set -uo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

WARN=0
warn() { WARN=1; printf 'WARNING: %s\n' "$*" >&2; }

# Error tails for failing steps: each phase captures its step's combined
# output (2>&1) instead of discarding it to /dev/null, and on failure the
# last 20 lines are printed inline here -- on stderr, prefixed `  | `. No log
# file is written, so the worktree stays git-clean; the dispatcher injects
# the combined output into the worker prompt on exit 1, so the worker sees
# WHAT failed (offending files, compiler errors) without re-running the step.
# Empty capture -> no output (the guard), so a silent failure adds no noise.
err_tail() {
  [ -n "${1:-}" ] || return 0
  printf '%s\n' "$1" | tail -n 20 | sed 's/^/  | /' >&2
}

# ------------------------------------------ merge-conflict guard ---
# The dispatcher's pull-latest-main can leave this worktree with unresolved
# merge markers. Building or linting in that state fails on the conflict
# markers and emits misleading WARNINGs that obscure the real state. Detect
# unmerged index entries up front and exit early with a single, actionable
# notice -- no hydration, build, or baseline phases run.
#
# Placed before bun resolution on purpose: a conflicted worktree must never
# be hard-blocked (exit 78) before the worker sees this notice -- resolving
# conflicts needs only git, so the notice stays actionable without bun.
#
# Scope: `git ls-files -u` detects unmerged index entries (merge, rebase, or
# cherry-pick in progress) -- the dispatcher-conflict state named in the
# task -- not conflict markers committed into HEAD or left by an aborted
# cleanup; widening detection to those is out of scope. `cut -f2-` assumes
# no literal TAB inside paths (git -u prints "<mode> <sha> <stage>\t<path>").
UNMERGED="$(git ls-files -u 2>/dev/null | cut -f2- | sort -u)"
if [ -n "$UNMERGED" ]; then
  printf 'CONFLICT: unresolved merge conflicts in this worktree -- prestart phases skipped.\n'
  printf 'conflicted file(s):\n'
  printf '%s\n' "$UNMERGED"
  printf "resolve the conflicts (see 'git status'), then re-run prestart.\n"
  exit 1
fi

# ------------------------------------------------------- required runtime ---
# bun is the project runtime (bun.lock, workspace scripts). Resolve it from
# PATH, then the per-user install dir; exit 78 (EX_CONFIG) only when it is
# genuinely unavailable so the dispatcher skips the worker without spending
# tokens. We deliberately do NOT auto-install here: pre-start must stay fast
# and offline-deterministic (installing is the precommit gate's job).
if ! command -v bun >/dev/null 2>&1 && [ -x "$HOME/.bun/bin/bun" ]; then
  export PATH="$HOME/.bun/bin:$PATH"
fi
if ! command -v bun >/dev/null 2>&1; then
  echo "HARD BLOCK: bun runtime not found on PATH — required by hotcode-dev-zerostory." >&2
  echo "hint:  curl -fsSL https://bun.sh/install | bash   (or: npm install -g bun)" >&2
  exit 78
fi

BUN_VERSION="$(bun --version 2>/dev/null || echo '?')"

# ---------------------------------------------------------- git context ---
# Read-only probes; computed before any hydration so the dirty count reflects
# the worktree as the worker first sees it.
BRANCH="$(git rev-parse --abbrev-ref HEAD 2>/dev/null || echo '?')"
HEAD_COMMIT="$(git rev-parse --short HEAD 2>/dev/null || echo '?')"
DIRTY_COUNT="$(git status --porcelain 2>/dev/null | wc -l | tr -d '[:space:]')"
[ -n "$DIRTY_COUNT" ] || DIRTY_COUNT=0

# ------------------------------------------------- dependency hydration ---
# Fresh worktrees lack gitignored node_modules/. Hydrate as a REAL directory
# (never a symlink) from the frozen lockfile. Idempotent: skip when present.
if [ -d node_modules ] && [ ! -L node_modules ]; then
  DEPS_STATUS="already hydrated"
elif DEPS_OUT=$(bun install --frozen-lockfile 2>&1); then
  DEPS_STATUS="installed (bun install --frozen-lockfile)"
else
  DEPS_STATUS="FAILED"
  warn "dependency hydration failed — run 'bun install --frozen-lockfile' manually"
  err_tail "$DEPS_OUT"
fi

# -------------------------------------------- workspace build (dist) ---
# @zerostory/* packages resolve through their gitignored dist/ outputs
# (package.json exports -> ./dist/index.{d.ts,js}), so tsc --noEmit and
# bun test both fail on a fresh worktree until `bun run build:packages`
# has run (~20s). Rebuild when any build marker is missing or any build
# input (.ts under packages/ or apps/studio/server/) is newer than the
# schema marker; skip entirely on the warm path.
BUILD_NEEDED=0
for marker in \
  packages/schema/dist/index.d.ts \
  packages/engine/dist/index.d.ts \
  packages/harness/dist/index.d.ts \
  packages/compiler/dist/index.d.ts \
  apps/studio/dist/server/index.d.ts \
  packages/cli/dist/cli.js
do
  [ -f "$marker" ] || BUILD_NEEDED=1
done
if [ "$BUILD_NEEDED" -eq 0 ]; then
  STALE_INPUT="$(find packages apps/studio/server -name '*.ts' \
    -not -path '*/node_modules/*' -not -path '*/dist/*' -not -path '*/tests/*' \
    -newer packages/schema/dist/index.d.ts 2>/dev/null | head -n 1)"
  [ -n "$STALE_INPUT" ] && BUILD_NEEDED=1
fi

BUILD_STATUS="up to date"
if [ "$BUILD_NEEDED" -eq 1 ]; then
  if [ ! -d node_modules ] || [ -L node_modules ]; then
    BUILD_STATUS="skipped (deps not hydrated)"
  elif BUILD_OUT=$(bun run build:packages 2>&1); then
    BUILD_STATUS="built (bun run build:packages)"
  else
    BUILD_STATUS="FAILED"
    warn "workspace build failed — run 'bun run build:packages' manually"
    err_tail "$BUILD_OUT"
  fi
fi

# ---------------------------------------------------- fast baseline check ---
# The repo's own lint (biome check, ~1s) as a cheap "is the baseline sane"
# signal. Never --write (keeps the worktree git-clean). The full gate
# (lint + typecheck + bun test) belongs to `bun run precommit`, not here.
# Skipped if deps are absent.
if [ -d node_modules ] && [ ! -L node_modules ]; then
  if BASELINE_OUT=$(bun x biome check . 2>&1); then
    BASELINE_STATUS="biome check OK"
  else
    BASELINE_STATUS="biome check reported issues"
    warn "baseline 'bunx biome check .' found problems — review before coding"
    err_tail "$BASELINE_OUT"
  fi
else
  BASELINE_STATUS="skipped (node_modules not hydrated)"
fi

# ------------------------------------------------------------ context out ---
printf '== ZF prestart: hotcode-dev-zerostory ==\n'
printf 'worktree : %s\n' "$ROOT_DIR"
printf 'task     : %s\n' "${ZEROFACTORY_TASK_ID:-(none)}"
printf 'board    : %s\n' "${ZEROFACTORY_BOARD_SLUG:-(none)}"
printf 'branch   : %s\n' "$BRANCH"
printf 'head     : %s\n' "$HEAD_COMMIT"
printf 'dirty    : %s tracked file(s)\n' "$DIRTY_COUNT"
printf 'runtime  : bun %s\n' "$BUN_VERSION"
printf 'deps     : %s\n' "$DEPS_STATUS"
printf 'build    : %s\n' "$BUILD_STATUS"
printf 'baseline : %s\n' "$BASELINE_STATUS"
printf 'verify:\n'
printf '  bun run precommit          # full gate: biome lint + tsc typecheck + bun test\n'
printf '  bun test packages/engine   # targeted unit suite (swap in your package)\n'
printf '  bun run build:packages     # tsc build across all workspaces\n'

if [ "$WARN" -eq 0 ]; then
  exit 0
fi
exit 1
