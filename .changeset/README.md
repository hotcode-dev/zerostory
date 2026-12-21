# Changesets

Run `bunx changeset` to record a version bump and changelog entry for one or more public packages before opening a PR.

On push to `main`, `.github/workflows/release.yml` opens or updates a release PR (`bun run version-packages`). When that PR is merged, it publishes updated packages in topological order using `bun publish --access public` (which resolves `workspace:*` dependencies to concrete versions and runs `prepack` staging for `@zerostory/cli`).
