import { existsSync, readFileSync, realpathSync } from "node:fs";
import { resolve } from "node:path";
import { LegacyWorldError, OptionalDependencyError } from "@zerostory/compiler";
import {
  type CliJsonEnvelope,
  type CliSummary,
  type HarnessDiagnostic,
  SCHEMA_VERSION,
  SOURCE_SCHEMA_VERSION,
} from "@zerostory/schema";

let cachedVersion: string | null = null;

export function getCliVersion(): string {
  if (cachedVersion) return cachedVersion;
  try {
    const pkgPath = resolve(import.meta.dir, "../package.json");
    const pkg = JSON.parse(readFileSync(pkgPath, "utf8")) as { version?: string };
    cachedVersion = pkg.version ?? "0.0.0";
  } catch {
    cachedVersion = "0.0.0";
  }
  return cachedVersion;
}

export interface ParsedArgs {
  positionals: string[];
  flags: Record<string, string | boolean>;
}

export function parseArgs(argv: ReadonlyArray<string>): ParsedArgs {
  const positionals: string[] = [];
  const flags: Record<string, string | boolean> = {};
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === undefined) continue;
    if (!arg.startsWith("--")) {
      positionals.push(arg);
      continue;
    }
    const eqIdx = arg.indexOf("=");
    if (eqIdx !== -1) {
      flags[arg.slice(2, eqIdx)] = arg.slice(eqIdx + 1);
      continue;
    }
    const key = arg.slice(2);
    const next = argv[i + 1];
    if (
      next !== undefined &&
      !next.startsWith("--") &&
      ![
        "json",
        "all",
        "strict",
        "report",
        "include-traces",
        "force",
        "no-open",
        "update-lock",
        "all-locales",
        "allow-partial",
        "skip-existing",
        "dry-run",
      ].includes(key)
    ) {
      flags[key] = next;
      i++;
    } else {
      flags[key] = true;
    }
  }
  return { positionals, flags };
}

export function getFlagString(
  flags: Record<string, string | boolean>,
  name: string,
): string | undefined {
  const val = flags[name];
  return typeof val === "string" ? val : undefined;
}

export function getFlagBool(flags: Record<string, string | boolean>, name: string): boolean {
  return flags[name] === true || flags[name] === "true";
}

export function getFlagInt(
  flags: Record<string, string | boolean>,
  name: string,
  fallback: number,
): number {
  const raw = getFlagString(flags, name);
  if (raw === undefined) return fallback;
  const parsed = Number.parseInt(raw, 10);
  return Number.isFinite(parsed) ? parsed : fallback;
}

export function buildSummary(
  allDiagnostics: ReadonlyArray<HarnessDiagnostic>,
  returnedCount: number,
): CliSummary {
  let errorCount = 0;
  let warningCount = 0;
  const countsByCode: Record<string, number> = {};
  for (const d of allDiagnostics) {
    if (d.severity === "error") errorCount++;
    else warningCount++;
    countsByCode[d.code] = (countsByCode[d.code] ?? 0) + 1;
  }
  return {
    errorCount,
    warningCount,
    countsByCode,
    totalDiagnostics: allDiagnostics.length,
    truncated: returnedCount < allDiagnostics.length,
  };
}

export function emitEnvelope(options: {
  command: string;
  worldDir: string;
  worldHash?: string;
  diagnostics: HarnessDiagnostic[];
  data?: unknown;
  json: boolean;
  limit?: number;
  all?: boolean;
  okOverride?: boolean;
}): number {
  const limit = options.all ? options.diagnostics.length : (options.limit ?? 50);
  const sliced = options.diagnostics.slice(0, Math.max(0, limit));
  const summary = buildSummary(options.diagnostics, sliced.length);
  const ok = options.okOverride ?? summary.errorCount === 0;

  if (options.json) {
    const env: CliJsonEnvelope = {
      ok,
      command: options.command,
      cliVersion: getCliVersion(),
      sourceSchemaVersion: SOURCE_SCHEMA_VERSION,
      runtimeSchemaVersion: SCHEMA_VERSION,
      worldDir: options.worldDir,
      ...(options.worldHash ? { worldHash: options.worldHash } : {}),
      summary,
      diagnostics: sliced,
      ...(options.data !== undefined ? { data: options.data } : {}),
    };
    process.stdout.write(`${JSON.stringify(env, null, 2)}\n`);
  } else {
    const label = ok ? "OK" : "FAILED";
    process.stdout.write(
      `[${options.command}] ${label} (${summary.errorCount} error(s), ${summary.warningCount} warning(s))\n`,
    );
    for (const d of sliced) {
      const loc = d.file ? ` (${d.file}${d.pointer ? `#${d.pointer}` : ""})` : "";
      process.stdout.write(`  ${d.severity.toUpperCase()} [${d.code}]${loc}: ${d.message}\n`);
      if (d.hint) process.stdout.write(`    hint: ${d.hint}\n`);
    }
    if (summary.truncated) {
      process.stdout.write(
        `  ... truncated (${sliced.length}/${summary.totalDiagnostics} shown; pass --all for full output)\n`,
      );
    }
  }

  return ok ? 0 : 1;
}

export function emitUsageOrRuntimeError(
  command: string,
  worldDir: string,
  err: unknown,
  json: boolean,
): number {
  let code = "CLI_ERROR";
  if (err instanceof LegacyWorldError) code = err.code;
  else if (err instanceof OptionalDependencyError) code = err.code;
  const message = err instanceof Error ? err.message : String(err);
  const diag: HarnessDiagnostic = {
    severity: "error",
    tier: 1,
    code,
    message,
  };
  if (json) {
    emitEnvelope({
      command,
      worldDir,
      diagnostics: [diag],
      json: true,
      okOverride: false,
    });
  } else {
    process.stderr.write(`Error [${code}]: ${message}\n`);
  }
  return 2;
}

export function resolveWorldDir(positional: string | undefined): string {
  const abs = resolve(positional ?? process.cwd());
  if (existsSync(abs)) {
    try {
      return realpathSync(abs);
    } catch {
      return abs;
    }
  }
  return abs;
}

export function openInBrowserIfDarwin(url: string | undefined, noOpen: boolean): void {
  if (noOpen || !url || process.platform !== "darwin") return;
  try {
    Bun.spawn(["open", url], { stdout: "ignore", stderr: "ignore" });
  } catch {
    // Ignore browser open failure
  }
}

export function waitForServerShutdown(stop: () => void): Promise<void> {
  return new Promise((resolve) => {
    process.once("SIGINT", () => {
      stop();
      resolve();
    });
    process.once("SIGTERM", () => {
      stop();
      resolve();
    });
  });
}
