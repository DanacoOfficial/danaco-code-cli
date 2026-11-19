// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Statyczna walidacja pluginu (odpowiednik `plugin validate|test|eval`): sprawdza manifest, skille,
// hooki i serwery MCP, zwracając listę diagnostyk z wagami. Pełnej oceny behawioralnej nie uruchamia.

import { join } from "node:path";
import { componentLayout, isSemver, readManifest } from "./manifest.ts";
import type { PluginFs, PluginManifest } from "./manifest.ts";
import { parseHooksFile } from "./plugin-hooks.ts";

type Severity = "error" | "warning" | "info";

interface Diagnostic {
  severity: Severity;
  message: string;
  where?: string;
}

interface PluginValidation {
  ok: boolean;
  name?: string;
  diagnostics: Diagnostic[];
}

/** Opcje walidacji: tryb publikacji wymaga poprawnej wersji semantycznej. */
interface ValidateOptions {
  requireVersion?: boolean;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function validateVersion(manifest: PluginManifest, requireVersion: boolean, diags: Diagnostic[]): void {
  if (manifest.version === undefined) {
    diags.push({
      severity: requireVersion ? "error" : "warning",
      message: requireVersion ? "version is required to publish" : "manifest has no version",
      where: "manifest",
    });
    return;
  }
  if (!isSemver(manifest.version)) diags.push({ severity: "error", message: `version '${manifest.version}' is not valid semver`, where: "manifest" });
}

function validateSkills(skillsDir: string, fs: PluginFs, diags: Diagnostic[]): void {
  if (!fs.isDirectory(skillsDir)) return;
  for (const name of fs.listEntries(skillsDir)) {
    const sub = join(skillsDir, name);
    if (!fs.isDirectory(sub)) continue;
    if (!fs.isFile(join(sub, "SKILL.md"))) diags.push({ severity: "warning", message: `skill '${name}' has no SKILL.md`, where: "skills" });
  }
}

function validateHooks(hooksDir: string, fs: PluginFs, diags: Diagnostic[]): void {
  if (!fs.isDirectory(hooksDir)) return;
  for (const name of fs.listEntries(hooksDir)) {
    if (!name.endsWith(".json")) continue;
    const raw = fs.readFile(join(hooksDir, name));
    if (!raw.ok) {
      diags.push({ severity: "error", message: raw.error, where: `hooks/${name}` });
      continue;
    }
    const parsed = parseHooksFile(raw.value);
    if (!parsed.ok) {
      diags.push({ severity: "error", message: parsed.error, where: `hooks/${name}` });
      continue;
    }
    for (const key of parsed.value.ignored) diags.push({ severity: "warning", message: `unknown hook capability '${key}'`, where: `hooks/${name}` });
  }
}

function validateMcp(mcpPath: string, fs: PluginFs, diags: Diagnostic[]): void {
  const file = fs.readFile(mcpPath);
  if (!file.ok) return;
  let data: unknown;
  try {
    data = JSON.parse(file.value);
  } catch {
    diags.push({ severity: "error", message: ".mcp.json is not valid JSON", where: ".mcp.json" });
    return;
  }
  if (!isRecord(data) || (data["mcpServers"] !== undefined && !isRecord(data["mcpServers"])))
    diags.push({ severity: "error", message: ".mcp.json must contain an 'mcpServers' object", where: ".mcp.json" });
}

/** Waliduje jeden plugin i zwraca diagnostykę; obecność błędu zeruje pole `ok`. */
function validatePlugin(dir: string, fs: PluginFs, options: ValidateOptions = {}): PluginValidation {
  const diags: Diagnostic[] = [];
  const read = readManifest(dir, fs);
  if (!read.ok) {
    diags.push({ severity: "error", message: `${read.error.code}: ${read.error.message}`, where: "manifest" });
    return { ok: false, diagnostics: diags };
  }
  const manifest = read.value.manifest;
  validateVersion(manifest, options.requireVersion === true, diags);
  if (manifest.author === undefined) diags.push({ severity: "info", message: "manifest has no author", where: "manifest" });
  const layout = componentLayout(manifest, dir);
  validateSkills(layout.skills, fs, diags);
  validateHooks(layout.hooks, fs, diags);
  validateMcp(layout.mcp, fs, diags);
  return { ok: !diags.some((diag) => diag.severity === "error"), name: manifest.name, diagnostics: diags };
}

/** Składa diagnostykę w czytelny tekst dla CLI i narzędzi modelu. */
function summarizeValidation(validation: PluginValidation): string {
  const header = `Plugin ${validation.name ?? "(unknown)"}: ${validation.ok ? "OK" : "FAILED"}`;
  const lines = validation.diagnostics.map((diag) => `  [${diag.severity}] ${diag.where ?? "-"}: ${diag.message}`);
  return [header, ...lines].join("\n");
}

export { validatePlugin, summarizeValidation };
export type { Severity, Diagnostic, PluginValidation, ValidateOptions };
