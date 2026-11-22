// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: handback (składowa przeglądu programu agents narzędzi natywnych Danaco Code).
// Odpowiedzialność: moduł definiuje narzędzie AgentHandback, które pozwala agentowi w tle zwrócić
//   wynik w ustalonym schemacie, rejestruje schemat wyniku wymagany od agenta, sprawdza zwrócony
//   wynik względem schematu, maskuje sekrety oraz udostępnia odczyt, schemat i wykaz zwrotów.
// Zależności: funkcje systemu plików środowiska wykonawczego, klasa błędu, funkcja definiująca
//   narzędzie poleceń, funkcja maskowania i typy rdzenia narzędzi natywnych oraz funkcje modułów
//   `schema` i `services`.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { existsSync, readFileSync, readdirSync } from "node:fs";
import { ToolError, defineCommandTool, maskValue } from "../../core/index.ts";
import type { JsonSchemaObject, JsonSchemaProperty, MaskKind, ToolContext, ToolResult } from "../../core/index.ts";
import { fieldAt, isRecord, resultProblems, schemaProblems } from "./schema.ts";
import { agentsFlag, agentsSetting, optionalAgents } from "./services.ts";

/** Stan pracy agenta zgłoszony przy zwrocie wyniku: komplet, część albo niepowodzenie. */
type HandbackStatus = "done" | "partial" | "failed";

/** Przyjęty wynik agenta: znacznik czasu, zadanie zwrotu, stan, podsumowanie, wartość wyniku, artefakty i liczba znaków. */
interface AcceptedResult {
  at: number;
  work: string;
  status: HandbackStatus;
  summary: string;
  result: Record<string, unknown>;
  artifacts: string[];
  chars: number;
}

/** Stan zwrotu wyniku agenta: numer, zarejestrowany schemat, stan, liczba prób, ostatnie naruszenia i przyjęty wynik. */
interface HandbackRecord {
  number: number;
  schema: JsonSchemaObject | null;
  state: "expected" | "accepted" | "rejected";
  attempts: number;
  lastIssues: string;
  accepted: AcceptedResult | null;
}

const AREA = "agents";
const DIRECTORY = "handback";
/** Nazwa zmiennej środowiska zawierającej numer agenta w tle. */
const NUMBER_VARIABLE = "DANACO_TOOLS_AGENTS_NUMBER";
const ATTEMPTS_DEFAULT = 5;
const CHARS_DEFAULT = 200_000;

const NUMBER: JsonSchemaProperty = { type: "integer", minimum: 1, description: "Numer agenta w tle. Domyślnie numer bieżącego agenta ze zmiennej DANACO_TOOLS_AGENTS_NUMBER." };

function relativePath(number: number): string {
  return AREA + "/" + DIRECTORY + "/agent-" + String(number) + ".json";
}

function recordPath(context: ToolContext, number: number): string {
  return context.session.path(AREA, DIRECTORY, "agent-" + String(number) + ".json");
}

function ownNumber(context: ToolContext): number | null {
  const value = Number(context.env[NUMBER_VARIABLE] ?? "");
  return Number.isInteger(value) && value >= 1 ? value : null;
}

function numberOf(input: Record<string, unknown>, context: ToolContext): number {
  const given = input["number"];
  if (typeof given === "number") return given;
  const own = ownNumber(context);
  if (own === null) throw new ToolError("number_required", "Brak numeru agenta.", "Podaj number; poza agentem w tle zmienna " + NUMBER_VARIABLE + " nie jest ustawiona.");
  return own;
}

/**
 * Odczytuje stan zwrotu wyniku agenta.
 *
 * @param context Kontekst wywołania narzędzia.
 * @param number Numer agenta, którego stan zwrotu jest odczytywany.
 * @returns Stan zwrotu wyniku agenta albo wartość `null`, gdy nie ma oczekiwania ani wyniku.
 */
function readHandback(context: ToolContext, number: number): HandbackRecord | null {
  const path = recordPath(context, number);
  return existsSync(path) ? (JSON.parse(readFileSync(path, "utf8")) as HandbackRecord) : null;
}

function save(context: ToolContext, record: HandbackRecord): string {
  return context.session.write(relativePath(record.number), JSON.stringify(record));
}

/**
 * Rejestruje schemat wyniku wymagany od agenta; wywoływane poleceniem `expect` oraz przez narzędzie
 * AgentStart dla parametru `result_schema`.
 *
 * @param context Kontekst wywołania narzędzia.
 * @param number Numer agenta, dla którego rejestrowany jest schemat.
 * @param schema Schemat wyniku do zarejestrowania.
 * @returns Zaktualizowany stan zwrotu wyniku agenta.
 * @throws ToolError, gdy schemat wyniku jest niepoprawny.
 */
function expectHandback(context: ToolContext, number: number, schema: unknown): HandbackRecord {
  const problems = schemaProblems(schema);
  if (problems.length > 0) throw new ToolError("invalid_schema", "Schemat wyniku jest niepoprawny: " + problems.join("; ") + ".");
  const previous = readHandback(context, number);
  const record: HandbackRecord = { number, schema: schema as JsonSchemaObject, state: "expected", attempts: 0, lastIssues: "", accepted: null };
  if (previous?.accepted != null) {
    const issues = resultProblems(record.schema as JsonSchemaObject, previous.accepted.result);
    record.accepted = issues === "" ? previous.accepted : null;
    record.state = issues === "" ? "accepted" : "expected";
    record.lastIssues = issues;
  }
  save(context, record);
  return record;
}

function fieldCounts(schema: JsonSchemaObject): string {
  return "pól " + String(Object.keys(schema.properties).length) + " (wymagane " + String(schema.required?.length ?? 0) + ")";
}

/** Rejestracja schematu wymaga agenta istniejącego w sesji; bez interfejsu `agents` kontrola jest pomijana. */
function requireAgent(context: ToolContext, number: number): void {
  const agents = optionalAgents(context);
  if (agents !== null && agents.describe(number) === undefined) throw new ToolError("agent_not_found", "Brak agenta #" + String(number) + " w tej sesji.", "Numery agentów podaje AgentList.");
}

async function runExpect(input: Record<string, unknown>, context: ToolContext): Promise<ToolResult> {
  const number = numberOf(input, context);
  requireAgent(context, number);
  const record = expectHandback(context, number, input["schema"]);
  const kept = record.accepted === null ? (record.lastIssues === "" ? "" : "; wcześniejszy wynik odrzucony: " + record.lastIssues) : "; wcześniejszy wynik zgodny";
  return { text: "#" + String(number) + " oczekiwany wynik: " + fieldCounts(record.schema as JsonSchemaObject) + kept, data: { number, state: record.state } };
}

function checkedArtifacts(input: Record<string, unknown>, context: ToolContext): string[] {
  const listed = Array.isArray(input["artifacts"]) ? (input["artifacts"] as string[]) : [];
  return listed.map((item) => {
    const path = context.guard.check("read", item, context.cwd);
    if (!existsSync(path)) throw new ToolError("not_found", "Brak pliku artefaktu: " + path + ".");
    return path;
  });
}

/** Odrzucenie wyniku: zapis próby i błąd z pełnym wykazem naruszeń, po wyczerpaniu prób odmowa trwała. */
function reject(context: ToolContext, record: HandbackRecord, issues: string, limit: number): never {
  record.attempts += 1;
  record.lastIssues = issues;
  const exhausted = record.attempts >= limit;
  if (exhausted) record.state = "rejected";
  save(context, record);
  const attempt = "próba " + String(record.attempts) + "/" + String(limit);
  if (exhausted) throw new ToolError("attempts_exhausted", "Wynik agenta #" + String(record.number) + " odrzucony trwale (" + attempt + "): " + issues + ".", "Zakończ turę opisem przyczyny.");
  throw new ToolError("schema_mismatch", "Wynik agenta #" + String(record.number) + " niezgodny ze schematem (" + attempt + "): " + issues + ".", "Popraw wymienione pola i powtórz zwrot.");
}

function submitGuards(input: Record<string, unknown>, context: ToolContext, number: number, record: HandbackRecord): void {
  const own = ownNumber(context);
  if (own !== null && own !== number) throw new ToolError("foreign_agent", "Agent #" + String(own) + " nie może zwrócić wyniku za agenta #" + String(number) + ".");
  if (record.state === "rejected") throw new ToolError("attempts_exhausted", "Zwrot wyniku agenta #" + String(number) + " jest zamknięty po wyczerpaniu prób.");
  if (record.accepted !== null && input["replace"] !== true)
    throw new ToolError("already_accepted", "Wynik agenta #" + String(number) + " został już przyjęty.", "Zastąpienie wymaga replace=true.");
  if (record.schema === null && agentsFlag(context, "HANDBACK_REQUIRE_SCHEMA", false))
    throw new ToolError("schema_missing", "Dla agenta #" + String(number) + " nie zarejestrowano schematu wyniku.", "Schemat rejestruje zlecający poleceniem expect.");
}

async function runSubmit(input: Record<string, unknown>, context: ToolContext): Promise<ToolResult> {
  const number = numberOf(input, context);
  const record: HandbackRecord = readHandback(context, number) ?? { number, schema: null, state: "expected", attempts: 0, lastIssues: "", accepted: null };
  submitGuards(input, context, number, record);
  const found: MaskKind[] = [];
  const result = maskValue(input["result"], found, context.settings) as Record<string, unknown>;
  const chars = JSON.stringify(result).length;
  const limit = agentsSetting(context, "HANDBACK_MAX_CHARS", CHARS_DEFAULT);
  if (chars > limit) throw new ToolError("too_large", "Wynik ma " + String(chars) + " zn., limit " + String(limit) + ".", "Dane obszerne zapisz w pliku i podaj go w artifacts.");
  const issues = record.schema === null ? "" : resultProblems(record.schema, result);
  if (issues !== "") reject(context, record, issues, Math.max(1, agentsSetting(context, "HANDBACK_MAX_ATTEMPTS", ATTEMPTS_DEFAULT)));
  const status = (input["status"] as HandbackStatus | undefined) ?? "done";
  const summary = typeof input["summary"] === "string" ? input["summary"] : "";
  record.accepted = { at: context.clock.now(), work: context.call.id, status, summary, result, artifacts: checkedArtifacts(input, context), chars };
  record.state = "accepted";
  record.lastIssues = "";
  const path = save(context, record);
  optionalAgents(context)?.handback?.(number, path);
  context.audit({ event: "handback", agent: number, status, chars });
  const masked = found.length === 0 ? "" : ", zamaskowano sekretów " + String(found.length);
  const text = "#" + String(number) + " wynik przyjęty: status " + status + ", pól " + String(Object.keys(result).length) + ", " + String(chars) + " zn." + masked;
  return { text, data: { number, status, path, chars } };
}

function pendingText(number: number, record: HandbackRecord | null): string {
  if (record === null) return "#" + String(number) + " brak wyniku i brak zarejestrowanego schematu";
  const state = record.state === "rejected" ? "odrzucony trwale" : "oczekiwany";
  return "#" + String(number) + " brak wyniku: " + state + ", prób " + String(record.attempts) + (record.lastIssues === "" ? "" : ", ostatnie naruszenia: " + record.lastIssues);
}

async function runRead(input: Record<string, unknown>, context: ToolContext): Promise<ToolResult> {
  const number = numberOf(input, context);
  const record = readHandback(context, number);
  const accepted = record?.accepted ?? null;
  if (accepted === null) return { text: pendingText(number, record), data: { number, state: record?.state ?? "none" } };
  const field = input["field"];
  if (typeof field === "string") {
    const value = fieldAt(accepted.result, field);
    if (value === undefined) throw new ToolError("field_not_found", "Wynik agenta #" + String(number) + " nie ma pola " + field + ".", "Dostępne: " + Object.keys(accepted.result).join(", ") + ".");
    return { text: typeof value === "string" ? value : JSON.stringify(value), data: { number, field, value } };
  }
  const head = "#" + String(number) + " " + accepted.status + (accepted.summary === "" ? "" : " — " + accepted.summary);
  const artifacts = accepted.artifacts.length === 0 ? [] : ["artefakty: " + accepted.artifacts.join(", ")];
  return { text: [head, JSON.stringify(accepted.result), ...artifacts].join("\n"), data: { number, ...accepted } };
}

async function runSchema(input: Record<string, unknown>, context: ToolContext): Promise<ToolResult> {
  const number = numberOf(input, context);
  const schema = readHandback(context, number)?.schema ?? null;
  if (schema === null) return { text: "#" + String(number) + " brak schematu: wynik jest dowolnym obiektem JSON", data: { number, schema: null } };
  return { text: JSON.stringify(schema), data: { number, schema } };
}

function listLine(record: HandbackRecord): string {
  const head = "#" + String(record.number) + " ";
  if (record.accepted !== null) return head + "przyjęty " + record.accepted.status + " " + String(record.accepted.chars) + " zn." + (record.accepted.summary === "" ? "" : " — " + record.accepted.summary);
  return head + (record.state === "rejected" ? "odrzucony trwale" : "oczekiwany") + ", prób " + String(record.attempts);
}

async function runList(_input: Record<string, unknown>, context: ToolContext): Promise<ToolResult> {
  const directory = context.session.path(AREA, DIRECTORY);
  const numbers = existsSync(directory) ? readdirSync(directory).map((name) => Number(/^agent-(\d+)\.json$/.exec(name)?.[1] ?? 0)).filter((value) => value > 0) : [];
  const records = numbers.sort((left, right) => left - right).map((value) => readHandback(context, value)).filter((item): item is HandbackRecord => item !== null);
  if (records.length === 0) return { text: "Brak zwrotów wyniku w tej sesji.", data: { records: [] } };
  return { text: records.map(listLine).join("\n"), data: { records: records.map((item) => ({ number: item.number, state: item.state, attempts: item.attempts })) } };
}

/**
 * Definicja narzędzia AgentHandback, które zwraca wynik agenta w tle w ustalonym schemacie zamiast skracanego tekstu. Agent przekazuje obiekt JSON poleceniem submit, a narzędzie sprawdza go względem schematu.
 */
const agentHandback = defineCommandTool({
  name: "AgentHandback",
  description:
    "Zwraca wynik agenta w tle w ustalonym schemacie zamiast skracanego tekstu. Agent w tle przekazuje obiekt JSON poleceniem submit; narzędzie sprawdza go względem schematu zarejestrowanego przez zlecającego i przy niezgodności podaje wszystkie naruszenia naraz. Zlecający rejestruje schemat poleceniem expect i odbiera wynik albo pojedyncze pole poleceniem read. Wynik wywołania jest doręczany samoczynnie.",
  sideEffects: "write",
  defaultCommand: "submit",
  commands: {
    submit: {
      description: "agent w tle zwraca wynik",
      properties: {
        number: NUMBER,
        result: { type: "object", description: "Wynik agenta jako obiekt JSON zgodny z zarejestrowanym schematem. Domyślnie brak (wymagany)." },
        status: { type: "string", enum: ["done", "partial", "failed"], description: "Stan pracy agenta: done (komplet), partial (część) albo failed (niepowodzenie). Domyślnie done." },
        summary: { type: "string", maxLength: 500, description: "Jednozdaniowe podsumowanie do wykazu. Domyślnie puste." },
        artifacts: { type: "array", maxItems: 50, items: { type: "string", minLength: 1 }, description: "Ścieżki plików będących częścią wyniku. Domyślnie brak." },
        replace: { type: "boolean", description: "Zastępuje wynik już przyjęty. Domyślnie false." },
      },
      required: ["result"],
      run: runSubmit,
    },
    expect: {
      description: "zlecający rejestruje schemat wyniku",
      properties: { number: NUMBER, schema: { type: "object", description: "Schemat JSON wyniku (type object, properties, required). Domyślnie brak (wymagany)." } },
      required: ["schema"],
      run: runExpect,
    },
    read: {
      description: "odczyt przyjętego wyniku albo jednego pola",
      sideEffects: "read",
      properties: { number: NUMBER, field: { type: "string", minLength: 1, description: "Ścieżka pola wyniku, np. files[0].path; zwracana jest tylko jego wartość. Domyślnie cały wynik." } },
      run: runRead,
    },
    schema: { description: "schemat wymagany od agenta", sideEffects: "read", properties: { number: NUMBER }, run: runSchema },
    list: { description: "wykaz zwrotów sesji", sideEffects: "read", run: runList },
  },
});

export { agentHandback, expectHandback, readHandback, NUMBER_VARIABLE };
export type { HandbackRecord, AcceptedResult, HandbackStatus };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
