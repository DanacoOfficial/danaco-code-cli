// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/tools/native/verify/dependencies.ts
// Responsibility:   Moduł dependencies.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0
// License:          see the LICENSE file or https://www.danaco-group.pl

/**
 * Moduł: weryfikacja — audyt podatności zależności.
 *
 * Moduł wykrywa w katalogu projektu pliki blokad zależności, uruchamia odpowiadające im programy
 * audytu podatności i sprowadza ich różne formaty wyniku do jednolitego wykazu podatności z wagą,
 * identyfikatorem i opisem. Udostępnia też porównanie wagi podatności z progiem polityki jakości.
 * Programy audytu niedostępne w środowisku są zgłaszane jako pominięte, bez przerywania pozostałych.
 *
 * Zależności: moduł systemu plików i ścieżek środowiska wykonawczego, warstwa rdzenia narzędzi oraz
 * moduł wspólny programu.
 * Autor: Danaco Official — Danaco Agent.
 * Wersja: 1.1.0.
 * Licencja: oprogramowanie własnościowe Danaco Official; wszelkie prawa zastrzeżone.
 */

import { existsSync } from "node:fs";
import { join } from "node:path";
import type { ToolContext } from "../core/index.ts";
import { SEVERITIES, findProgram, fullOutput } from "./common.ts";
import type { VulnerabilityLevel } from "./common.ts";

const AUDIT_TIMEOUT_MS = 300_000;

/** To podatność wykryta w zależności: pakiet, identyfikator ogłoszenia, waga i tytuł. */
interface Vulnerability {
  package: string;
  id: string;
  severity: VulnerabilityLevel | "unknown";
  title: string;
}

/** To polecenie audytu zależności: nazwa programu oraz lista jego argumentów. */
interface AuditCommand {
  tool: string;
  argv: string[];
}

/** To wynik audytu zależności: program, stan wykonania (poprawny, niedostępny albo nieudany), wykryte podatności i uwaga. */
interface AuditOutcome {
  tool: string;
  status: "ok" | "unavailable" | "failed";
  vulnerabilities: Vulnerability[];
  note: string;
}

type Parser = (text: string) => Vulnerability[];

/** Sprowadza wartość wagi z raportu audytu do przyjętej skali wag; wartość nierozpoznaną oznacza jako nieznaną. */
function severityOf(value: unknown): Vulnerability["severity"] {
  const text = String(value ?? "").toLowerCase();
  if (text === "medium") return "moderate";
  return (SEVERITIES as readonly string[]).includes(text) ? (text as VulnerabilityLevel) : "unknown";
}

/** Podatność o nieznanej wadze jest liczona jak przekraczająca próg. */
function reachesLevel(severity: Vulnerability["severity"], level: VulnerabilityLevel): boolean {
  return severity === "unknown" || SEVERITIES.indexOf(severity) >= SEVERITIES.indexOf(level);
}

function asRecord(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

function asList(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

/** To wykaz programów audytu zależności odpowiadających plikom blokad w katalogu projektu. */
function detectAudits(dir: string): AuditCommand[] {
  const has = (name: string): boolean => existsSync(join(dir, name));
  const found: AuditCommand[] = [];
  if (has("bun.lock") || has("bun.lockb")) found.push({ tool: "bun", argv: ["bun", "audit", "--json"] });
  else if (has("pnpm-lock.yaml")) found.push({ tool: "pnpm", argv: ["pnpm", "audit", "--json"] });
  else if (has("package-lock.json")) found.push({ tool: "npm", argv: ["npm", "audit", "--json"] });
  if (has("requirements.txt")) found.push({ tool: "pip-audit", argv: ["pip-audit", "-f", "json", "--progress-spinner", "off", "-r", "requirements.txt"] });
  else if (has("pyproject.toml")) found.push({ tool: "pip-audit", argv: ["pip-audit", "-f", "json", "--progress-spinner", "off", "."] });
  if (has("go.mod")) found.push({ tool: "govulncheck", argv: ["govulncheck", "-json", "./..."] });
  if (has("Cargo.lock")) found.push({ tool: "cargo-audit", argv: ["cargo", "audit", "--json"] });
  return found;
}

/** To format `bun audit --json`: wykaz ostrzeżeń przypisany do pakietu. */
function parseBunAudit(text: string): Vulnerability[] {
  const found: Vulnerability[] = [];
  for (const [name, advisories] of Object.entries(asRecord(JSON.parse(text)))) {
    for (const raw of asList(advisories)) {
      const advisory = asRecord(raw);
      const url = String(advisory["url"] ?? "");
      found.push({ package: name, id: url.split("/").pop() || String(advisory["id"] ?? ""), severity: severityOf(advisory["severity"]), title: String(advisory["title"] ?? "") });
    }
  }
  return found;
}

/** Format `npm audit --json` (pole `vulnerabilities`) oraz `pnpm audit --json` (pole `advisories`). */
function parseNpmAudit(text: string): Vulnerability[] {
  const report = asRecord(JSON.parse(text));
  const found: Vulnerability[] = [];
  for (const [name, raw] of Object.entries(asRecord(report["vulnerabilities"]))) {
    const entry = asRecord(raw);
    const via = asList(entry["via"]).map(asRecord).find((item) => item["title"] !== undefined) ?? {};
    const url = String(via["url"] ?? "");
    found.push({ package: name, id: url.split("/").pop() || String(via["source"] ?? ""), severity: severityOf(entry["severity"]), title: String(via["title"] ?? "zależność pośrednia") });
  }
  for (const [id, raw] of Object.entries(asRecord(report["advisories"]))) {
    const entry = asRecord(raw);
    found.push({ package: String(entry["module_name"] ?? ""), id: String(entry["github_advisory_id"] ?? id), severity: severityOf(entry["severity"]), title: String(entry["title"] ?? "") });
  }
  return found;
}

/** Odczytuje wynik `pip-audit -f json`: podatności zgłoszone dla kolejnych zależności projektu. */
function parsePipAudit(text: string): Vulnerability[] {
  const found: Vulnerability[] = [];
  for (const raw of asList(asRecord(JSON.parse(text))["dependencies"])) {
    const dependency = asRecord(raw);
    for (const item of asList(dependency["vulns"])) {
      const entry = asRecord(item);
      found.push({ package: String(dependency["name"] ?? ""), id: String(entry["id"] ?? ""), severity: "unknown", title: String(entry["description"] ?? "").split("\n")[0]?.slice(0, 120) ?? "" });
    }
  }
  return found;
}

/** Dzieli ciąg sklejonych obiektów JSON (wyjście `govulncheck -json`) na pojedyncze obiekty. */
function splitJsonStream(text: string): unknown[] {
  const objects: unknown[] = [];
  let depth = 0;
  let start = -1;
  let inString = false;
  for (let index = 0; index < text.length; index += 1) {
    const char = text.charAt(index);
    if (inString) {
      if (char === "\\") index += 1;
      else if (char === '"') inString = false;
    } else if (char === '"') inString = true;
    else if (char === "{") {
      if (depth === 0) start = index;
      depth += 1;
    } else if (char === "}" && depth > 0) {
      depth -= 1;
      if (depth === 0) objects.push(JSON.parse(text.slice(start, index + 1)));
    }
  }
  if (depth > 0 || inString) throw new SyntaxError("niedomknięty obiekt JSON");
  return objects;
}

/** Ustalenia `govulncheck`, w których podatna funkcja jest osiągalna z kodu projektu; tytuł pochodzi z wpisu OSV. */
function parseGovulncheck(text: string): Vulnerability[] {
  const found = new Map<string, Vulnerability>();
  const summaries = new Map<string, string>();
  for (const raw of splitJsonStream(text)) {
    const entry = asRecord(raw);
    const advisory = asRecord(entry["osv"]);
    if (typeof advisory["id"] === "string" && typeof advisory["summary"] === "string") summaries.set(advisory["id"], advisory["summary"]);
    const finding = asRecord(entry["finding"]);
    const frame = asRecord(asList(finding["trace"])[0]);
    const id = String(finding["osv"] ?? "");
    if (id === "" || frame["function"] === undefined) continue;
    const summary = summaries.get(id);
    found.set(id, { package: String(frame["module"] ?? ""), id, severity: "unknown", title: (summary === undefined ? "" : summary + ": ") + "wywołanie " + String(frame["function"]) });
  }
  return [...found.values()];
}

/** Odczytuje wynik `cargo audit --json`: wykaz podatności zależności pakietu. */
function parseCargoAudit(text: string): Vulnerability[] {
  const list = asList(asRecord(asRecord(JSON.parse(text))["vulnerabilities"])["list"]);
  return list.map((raw) => {
    const advisory = asRecord(asRecord(raw)["advisory"]);
    return { package: String(advisory["package"] ?? ""), id: String(advisory["id"] ?? ""), severity: "unknown" as const, title: String(advisory["title"] ?? "") };
  });
}

const PARSERS: Record<string, Parser> = {
  bun: parseBunAudit,
  npm: parseNpmAudit,
  pnpm: parseNpmAudit,
  "pip-audit": parsePipAudit,
  govulncheck: parseGovulncheck,
  "cargo-audit": parseCargoAudit,
};

async function runAudit(context: ToolContext, dir: string, command: AuditCommand): Promise<AuditOutcome> {
  const program = command.argv[0] ?? "";
  if (findProgram(context.env, program) === null) return { tool: command.tool, status: "unavailable", vulnerabilities: [], note: "brak programu " + program };
  try {
    const outcome = await context.spawn({ argv: command.argv, cwd: dir, timeoutMs: AUDIT_TIMEOUT_MS, env: { NO_COLOR: "1", CI: "1" } });
    if (outcome.timedOut) return { tool: command.tool, status: "failed", vulnerabilities: [], note: "limit czasu audytu" };
    const output = fullOutput(outcome).trim();
    const parser = PARSERS[command.tool] as Parser;
    const vulnerabilities = parser(output === "" ? "{}" : output);
    if (vulnerabilities.length === 0 && outcome.exitCode !== 0) return { tool: command.tool, status: "failed", vulnerabilities, note: "kod " + String(outcome.exitCode) + " bez wyniku | " + outcome.stderrPath };
    return { tool: command.tool, status: "ok", vulnerabilities, note: "" };
  } catch (failure) {
    const reason = failure instanceof Error ? failure.message.split("\n")[0] : String(failure);
    return { tool: command.tool, status: "failed", vulnerabilities: [], note: "wynik nieczytelny: " + String(reason).slice(0, 120) };
  }
}

/** Uruchamia równolegle audyty zależności wykryte w projekcie. */
function auditDependencies(context: ToolContext, dir: string): Promise<AuditOutcome[]> {
  return Promise.all(detectAudits(dir).map((command) => runAudit(context, dir, command)));
}

export { detectAudits, auditDependencies, reachesLevel, severityOf, splitJsonStream, parseBunAudit, parseNpmAudit, parsePipAudit, parseGovulncheck, parseCargoAudit };
export type { Vulnerability, AuditCommand, AuditOutcome };

/*
 * (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
 * Licencja własnościowa Danaco Official; redystrybucja, modyfikacja i użycie poza warunkami licencji są zabronione.
 * Kontakt wsparcia: support@danaco-group.pl.
 * Koniec pliku.
 */

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
