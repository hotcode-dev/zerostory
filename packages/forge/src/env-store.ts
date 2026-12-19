import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

export function getZerostoryEnvPath(rootDir: string): string {
  return join(rootDir, ".zerostory", ".env");
}

function unquoteEnvValue(raw: string): string {
  const trimmed = raw.trim();
  if (trimmed.length >= 2) {
    if (trimmed.startsWith('"') && trimmed.endsWith('"')) {
      return trimmed
        .slice(1, -1)
        .replace(/\\n/g, "\n")
        .replace(/\\r/g, "\r")
        .replace(/\\"/g, '"')
        .replace(/\\\\/g, "\\");
    }
    if (trimmed.startsWith("'") && trimmed.endsWith("'")) {
      return trimmed.slice(1, -1);
    }
  }
  return trimmed;
}

function formatEnvValue(value: string): string {
  if (/[\s#"'\r\n=\\]/.test(value)) {
    const escaped = value
      .replace(/\\/g, "\\\\")
      .replace(/"/g, '\\"')
      .replace(/\r/g, "\\r")
      .replace(/\n/g, "\\n");
    return `"${escaped}"`;
  }
  return value;
}

export function readZerostoryEnv(rootDir: string): Record<string, string> {
  const envPath = getZerostoryEnvPath(rootDir);
  if (!existsSync(envPath)) return {};
  try {
    const text = readFileSync(envPath, "utf8");
    const result: Record<string, string> = {};
    for (const rawLine of text.split(/\r?\n/)) {
      const line = rawLine.trim();
      if (!line || line.startsWith("#")) continue;
      const cleaned = line.startsWith("export ") ? line.slice(7).trim() : line;
      const eqIdx = cleaned.indexOf("=");
      if (eqIdx <= 0) continue;
      const key = cleaned.slice(0, eqIdx).trim();
      if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) continue;
      result[key] = unquoteEnvValue(cleaned.slice(eqIdx + 1));
    }
    return result;
  } catch {
    return {};
  }
}

export function updateZerostoryEnv(
  rootDir: string,
  updates: Record<string, string | null | undefined>,
): void {
  const envPath = getZerostoryEnvPath(rootDir);
  const existingLines = existsSync(envPath) ? readFileSync(envPath, "utf8").split(/\r?\n/) : [];

  // Trim trailing empty line added by final newline so we don't accumulate blanks
  if (existingLines.length > 0 && existingLines[existingLines.length - 1] === "") {
    existingLines.pop();
  }

  const remaining = new Map<string, string | null>();
  for (const [k, v] of Object.entries(updates)) {
    if (v !== undefined) {
      remaining.set(k, v);
    }
  }
  if (remaining.size === 0) return;

  const nextLines: string[] = [];
  for (const rawLine of existingLines) {
    const trimmed = rawLine.trim();
    const cleaned = trimmed.startsWith("export ") ? trimmed.slice(7).trim() : trimmed;
    const eqIdx = cleaned.indexOf("=");
    const key = !trimmed.startsWith("#") && eqIdx > 0 ? cleaned.slice(0, eqIdx).trim() : null;

    if (key && remaining.has(key)) {
      const nextVal = remaining.get(key);
      remaining.delete(key);
      if (nextVal !== null && nextVal !== undefined && nextVal.length > 0) {
        nextLines.push(`${key}=${formatEnvValue(nextVal)}`);
      }
      // If nextVal is null or empty, omit the line to remove the key.
      continue;
    }
    nextLines.push(rawLine);
  }

  for (const [key, val] of remaining.entries()) {
    if (val !== null && val.length > 0) {
      nextLines.push(`${key}=${formatEnvValue(val)}`);
    }
  }

  mkdirSync(dirname(envPath), { recursive: true });
  const content = nextLines.length > 0 ? `${nextLines.join("\n")}\n` : "";
  writeFileSync(envPath, content, { encoding: "utf8", mode: 0o600 });
}
