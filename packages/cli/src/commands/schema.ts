import { SCHEMA_REGISTRY } from "@zerostory/schema";
import { z } from "zod";
import { emitUsageOrRuntimeError, getFlagBool, parseArgs } from "../envelope.ts";

export async function runSchema(argv: ReadonlyArray<string>): Promise<number> {
  const { positionals, flags } = parseArgs(argv);
  const json = getFlagBool(flags, "json");
  const name = positionals[0] ?? "all";
  const keys = Object.keys(SCHEMA_REGISTRY) as Array<keyof typeof SCHEMA_REGISTRY>;

  try {
    if (name === "all") {
      const out: Record<string, unknown> = {};
      for (const k of keys) {
        out[k] = z.toJSONSchema(SCHEMA_REGISTRY[k] as z.ZodType);
      }
      process.stdout.write(`${JSON.stringify(out, null, 2)}\n`);
      return 0;
    }
    if (!(name in SCHEMA_REGISTRY)) {
      throw new Error(`Unknown schema "${name}". Expected one of: ${keys.join(", ")}, all.`);
    }
    const schema = SCHEMA_REGISTRY[name as keyof typeof SCHEMA_REGISTRY] as z.ZodType;
    const jsonSchema = z.toJSONSchema(schema);
    process.stdout.write(`${JSON.stringify(jsonSchema, null, 2)}\n`);
    return 0;
  } catch (err) {
    return emitUsageOrRuntimeError("schema", process.cwd(), err, json);
  }
}
