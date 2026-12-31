#!/usr/bin/env bash
# Zero Factory precommit gate for hotcode-dev-zerostory (Bun + TypeScript monorepo).
# Phases respect the repo's own tooling: Biome (format/lint), tsc (typecheck),
# bun test (tests). Run with no args for all phases, or pass one of:
# format | build | test | install-hook
set -e

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

# --- Bootstrap: this repo is a Bun workspace; format/build/test need bun + node_modules.
# Lazy + idempotent so `install-hook` works in bare repos without package.json.
DEPS_READY=0
ensure_deps() {
  [ "$DEPS_READY" -eq 1 ] && return 0
  if ! command -v bun >/dev/null 2>&1; then
    echo "✗ bun not found on PATH. Install Bun (https://bun.sh) and retry." >&2
    exit 1
  fi
  if [ ! -d node_modules ]; then
    echo "[bootstrap] node_modules missing — running bun install..."
    bun install
  fi
  DEPS_READY=1
}

run_format() {
  ensure_deps
  echo "[format] Biome check --write (lint auto-fix + formatting)..."
  bunx biome check --write .
}

run_build() {
  ensure_deps
  # Workspace packages must be built before typecheck resolves @zerostory/* types.
  echo "[build] Building packages (tsc emit)..."
  bun run build:packages
  echo "[build] Typechecking all workspaces..."
  bun run typecheck
  # Test fixtures: web shell + world dist bundles consumed by the test suite.
  echo "[build] Building web shell..."
  bun run build:web
  echo "[build] Building world bundles..."
  bun run zerostory build worlds/lighthouse-test
  bun run zerostory build worlds/island-7-days
}

run_test() {
  ensure_deps
  echo "[test] bun test..."
  bun test
}

install_hook() {
  HOOK_DIR="$(git rev-parse --git-path hooks 2>/dev/null || echo ".git/hooks")"
  mkdir -p "$HOOK_DIR"
  # Already wired? (core.hooksPath may point at a tracked .githooks/ delegate)
  if [ -e "$HOOK_DIR/pre-commit" ] && grep -q "\.zerofactory/precommit\.sh" "$HOOK_DIR/pre-commit" 2>/dev/null; then
    echo "✓ Pre-commit hook already linked to .zerofactory/precommit.sh ($HOOK_DIR/pre-commit)"
    return 0
  fi
  # Portable relative target so the symlink survives clones (GNU realpath; absolute fallback).
  TARGET="$ROOT_DIR/.zerofactory/precommit.sh"
  if REL="$(realpath --relative-to="$HOOK_DIR" "$TARGET" 2>/dev/null)" && [ -n "$REL" ]; then
    TARGET="$REL"
  fi
  ln -sf "$TARGET" "$HOOK_DIR/pre-commit"
  chmod +x "$ROOT_DIR/.zerofactory/precommit.sh"
  echo "✓ Linked .zerofactory/precommit.sh -> $HOOK_DIR/pre-commit"
}

case "${1:-all}" in
  format)       run_format ;;
  build)        run_build ;;
  test)         run_test ;;
  install-hook) install_hook ;;
  all|*)
    run_format
    run_build
    run_test
    ;;
esac

echo "✓ Zero Factory precommit checks passed!"
