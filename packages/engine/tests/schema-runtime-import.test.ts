import { describe, expect, test } from "bun:test";
import { SCHEMA_VERSION } from "@zerostory/schema";

// Regression guard for the CI failure where packages/engine tests could not
// resolve '@zerostory/schema' at runtime ("Cannot find module"). The engine
// package declares @zerostory/schema as a regular dependency (see
// packages/engine/package.json) and CI pins a Bun version that matches the
// @types/bun resolved in bun.lock, so the runtime value import below must
// resolve deterministically. If this import ever fails to load, the failure
// reproduces the original "Cannot find module '@zerostory/schema'" error.
describe("@zerostory/schema runtime import from engine tests", () => {
  test("SCHEMA_VERSION resolves as a runtime value", () => {
    expect(typeof SCHEMA_VERSION).toBe("number");
    expect(SCHEMA_VERSION).toBeGreaterThan(0);
  });
});
