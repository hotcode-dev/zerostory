import { loadWorldSource } from "@zerostory/compiler";
import { type InspectEntityKind, inspectEntity } from "@zerostory/harness";
import {
  emitEnvelope,
  emitUsageOrRuntimeError,
  getFlagBool,
  getFlagString,
  parseArgs,
  resolveWorldDir,
} from "../envelope.ts";

const VALID_KINDS = new Set<InspectEntityKind>([
  "storylet",
  "ending",
  "flag",
  "item",
  "bgTag",
  "audioTag",
  "stat",
  "axis",
  "archetype",
  "milestone",
]);

export async function runInspect(argv: ReadonlyArray<string>): Promise<number> {
  const { positionals, flags } = parseArgs(argv);
  const json = getFlagBool(flags, "json");
  const worldDir = resolveWorldDir(positionals[0]);
  const id = getFlagString(flags, "id");
  const kindRaw = getFlagString(flags, "kind");

  if (!id) {
    return emitUsageOrRuntimeError(
      "inspect",
      worldDir,
      new Error("--id <entityId> is required for inspect."),
      json,
    );
  }
  if (kindRaw && !VALID_KINDS.has(kindRaw as InspectEntityKind)) {
    return emitUsageOrRuntimeError(
      "inspect",
      worldDir,
      new Error(`Invalid --kind "${kindRaw}".`),
      json,
    );
  }

  try {
    const loaded = loadWorldSource(worldDir, { skipMedia: false });
    const result = inspectEntity(
      loaded.bundle,
      id,
      kindRaw as InspectEntityKind | undefined,
      loaded.provenance,
    );
    return emitEnvelope({
      command: "inspect",
      worldDir,
      worldHash: loaded.worldHash,
      diagnostics: result.ok
        ? []
        : [
            {
              severity: "error",
              tier: 2,
              code: result.candidates?.length ? "INSPECT_AMBIGUOUS" : "INSPECT_NOT_FOUND",
              entityId: id,
              message: result.message ?? `Entity "${id}" not found.`,
            },
          ],
      data: result,
      json,
      okOverride: result.ok,
    });
  } catch (err) {
    return emitUsageOrRuntimeError("inspect", worldDir, err, json);
  }
}
