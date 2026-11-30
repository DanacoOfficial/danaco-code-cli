// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł: narzędzie TaskCreate programu zadań.
// Odpowiedzialność: moduł tworzy pojedyncze zadanie albo atomowy wsad zadań z zależnościami,
// priorytetem, kryterium ukończenia, zakresem zapisu i budżetem, obsługuje szablony wsadu oraz
// składa jednowierszowe potwierdzenie utworzenia.
// Zależności: moduł korzysta z warstwy narzędzi natywnych, modułów input, model, mutations i runtime
// oraz z modułów systemu plików node:fs i node:path.

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { ToolError, defineTool } from "../core/index.ts";
import type { ToolContext, ToolResult } from "../core/index.ts";
import { CREATE_FIELDS, OUTPUT, normalizeCreate } from "./input.ts";
import type { Raw } from "./input.ts";
import { AREA, hashed } from "./model.ts";
import { applyCreate } from "./mutations.ts";
import type { CreateSpec, CreatedItem } from "./mutations.ts";
import { finish, limitsOf, openStore, withEvent } from "./runtime.ts";

const TEMPLATES_DIRECTORY = "templates";
const TEMPLATE_PATTERN = "^[a-z][a-z0-9_-]{0,30}$";

/** Szablony wbudowane: łańcuch zadań z zależnościami przez `ref`. */
const BUILTIN_TEMPLATES: Record<string, Raw[]> = {
  change: [
    { ref: "zmiana", subject: "zmiana" },
    { ref: "testy", subject: "testy", blockedBy: ["zmiana"] },
    { ref: "przeglad", subject: "przegląd", blockedBy: ["testy"] },
  ],
  bugfix: [
    { ref: "odtworzenie", subject: "odtworzenie błędu" },
    { ref: "poprawka", subject: "poprawka", blockedBy: ["odtworzenie"] },
    { ref: "regresja", subject: "test regresji", blockedBy: ["poprawka"] },
  ],
};

function templatePath(context: ToolContext, name: string): string {
  return join(context.session.area(AREA), TEMPLATES_DIRECTORY, name + ".json");
}

function loadTemplate(context: ToolContext, name: string): Raw[] {
  const path = templatePath(context, name);
  if (existsSync(path)) return JSON.parse(readFileSync(path, "utf8")) as Raw[];
  const builtin = BUILTIN_TEMPLATES[name];
  if (builtin !== undefined) return builtin;
  throw new ToolError("not_found", "Brak szablonu " + name + ".", "Szablony wbudowane: " + Object.keys(BUILTIN_TEMPLATES).join(", ") + "; własny zapisuje save_template.");
}

/** Wsad z szablonu: temat wywołania jest przedrostkiem, pozostałe pola wywołania wartościami domyślnymi zadań. */
function fromTemplate(context: ToolContext, input: Raw): Raw[] {
  const { template, tasks, subject, ref, save_template, dedupe, verbosity, format, max_chars, ...defaults } = input;
  if (tasks !== undefined) throw new ToolError("invalid_argument", "Parametry template i tasks wykluczają się.");
  const prefix = typeof subject === "string" && subject.trim() !== "" ? subject.trim() + ": " : "";
  return loadTemplate(context, String(template)).map((item) => ({ ...defaults, ...item, subject: prefix + String(item["subject"]) }));
}

function rawSpecs(context: ToolContext, input: Raw): Raw[] {
  if (input["template"] !== undefined) return fromTemplate(context, input);
  if (input["tasks"] === undefined) return [input];
  if (input["subject"] !== undefined) throw new ToolError("invalid_argument", "Parametry subject i tasks wykluczają się.", "Pola zadań podaj w elementach tasks.");
  return input["tasks"] as Raw[];
}

function saveTemplate(context: ToolContext, input: Raw): string {
  const name = String(input["save_template"]);
  context.session.write(AREA + "/" + TEMPLATES_DIRECTORY + "/" + name + ".json", JSON.stringify(input["tasks"]));
  return "szablon " + name + " zapisany";
}

function isContiguous(ids: readonly string[]): boolean {
  return ids.every((id, index) => index === 0 || Number(id) === Number(ids[index - 1]) + 1);
}

/** Potwierdzenie jednowierszowe: `#12 pending` albo `#12-#19 (8)`; zadania istniejące w osobnej części. */
function confirmation(items: readonly CreatedItem[]): string {
  const fresh = items.filter((item) => !item.existing);
  const existing = [...new Set(items.filter((item) => item.existing).map((item) => item.id))];
  const first = items[0] as CreatedItem;
  if (items.length === 1) return "#" + first.id + " " + first.status + (first.existing ? " (istniejące)" : "");
  const ids = fresh.map((item) => item.id);
  const parts: string[] = [];
  if (ids.length > 2 && isContiguous(ids)) parts.push("#" + String(ids[0]) + "-#" + String(ids[ids.length - 1]) + " (" + String(ids.length) + ")");
  else if (ids.length > 0) parts.push(hashed(ids) + " (" + String(ids.length) + ")");
  if (existing.length > 0) parts.push("istniejące: " + hashed(existing));
  return parts.join("; ");
}

/** Kontrole wykonywane przed zapisem, aby błąd wejścia nie zostawił utworzonych zadań. */
function checkBeforeWrite(input: Raw, specs: readonly CreateSpec[], requireEvidence: boolean): void {
  if (input["save_template"] !== undefined && input["tasks"] === undefined) throw new ToolError("invalid_argument", "Parametr save_template wymaga wsadu tasks.");
  const closed = specs.find((spec) => spec.status === "completed" && typeof spec.done_when === "object");
  if (requireEvidence && closed !== undefined)
    throw new ToolError("evidence_missing", "Zadanie „" + closed.subject + "” ze sprawdzalnym done_when nie może powstać jako completed.", "Utwórz zadanie otwarte, zapisz dowód (EvidenceRecord) i zamknij je przez TaskUpdate.");
}

async function run(input: Raw, context: ToolContext): Promise<ToolResult> {
  const raws = rawSpecs(context, input);
  if (raws.length === 0) throw new ToolError("invalid_argument", "Wsad tasks jest pusty.");
  const specs: CreateSpec[] = raws.map(normalizeCreate);
  const store = openStore(context);
  checkBeforeWrite(input, specs, store.settings.requireEvidence);
  const dedupe = typeof input["dedupe"] === "boolean" ? input["dedupe"] : store.settings.dedupe;
  const outcome = store.mutate((state, now) => applyCreate(state, specs, dedupe, limitsOf(store), now));
  const lines = [confirmation(outcome.value)];
  const refs = outcome.value.filter((item) => item.ref !== undefined);
  if (input["verbosity"] === "verbose" && refs.length > 0) lines.push("ref: " + refs.map((item) => String(item.ref) + "=#" + item.id).join(" "));
  if (input["save_template"] !== undefined) lines.push(saveTemplate(context, input));
  context.audit({ event: "task_create", ids: outcome.value.map((item) => item.id) });
  const data = { ids: outcome.value.map((item) => item.id), created: outcome.value, rev: outcome.state.rev };
  const result = finish(input["format"], input["verbosity"] === "quiet" ? lines.slice(0, 1) : lines, data, outcome.warnings);
  return outcome.changed ? withEvent(result, store, "create", data.ids, outcome.state.rev) : result;
}

const { subject, ...itemFields } = CREATE_FIELDS;

/**
 * Definicja narzędzia TaskCreate, które tworzy zadanie albo wsad zadań na liście sesji z zależnościami, priorytetem, kryterium ukończenia, zakresem zapisu i budżetem. Wsad jest atomowy, a cykl zależności jest odrzucany. Błędy argumentów są zgłaszane jako `ToolError`, a efektem ubocznym jest zapis nowych zadań w magazynie sesji.
 */
const taskCreate = defineTool<Raw>({
  name: "TaskCreate",
  description:
    "Tworzy zadanie albo wsad zadań na liście sesji z zależnościami, priorytetem, kryterium ukończenia, zakresem zapisu i budżetem; zwraca numer `#12 pending` albo zakres `#12-#19 (8)`. " +
    "Wsad tasks jest atomowy; blockedBy, blocks i parent_id elementu wskazują ref z wsadu albo numer istniejącego zadania; cykl zależności jest odrzucany. " +
    "Parametr template tworzy łańcuch zadań z szablonu (wbudowane: change, bugfix; własne z save_template). " +
    "Do zmiany istniejącego zadania służy TaskUpdate. Nie twórz zadań dla czynności jednego wywołania i nie umieszczaj w metadata treści poufnych.",
  sideEffects: "write",
  inputSchema: {
    type: "object",
    properties: {
      ...CREATE_FIELDS,
      tasks: {
        type: "array",
        minItems: 1,
        maxItems: 200,
        items: { type: "object", properties: { subject: subject as NonNullable<typeof subject>, ...itemFields }, required: ["subject"], additionalProperties: false },
        description: "Wsad do 200 zadań z polami jak w trybie pojedynczym. Domyślnie brak.",
      },
      dedupe: { type: "boolean", description: "Zwraca istniejące otwarte zadanie o tym samym temacie zamiast kopii. Domyślnie false (ustawienie DANACO_TOOLS_TASKS_DEDUPE)." },
      template: { type: "string", pattern: TEMPLATE_PATTERN, description: "Nazwa szablonu wsadu: change (zmiana, testy, przegląd), bugfix albo szablon zapisany w sesji; pozostałe pola wywołania są wartościami domyślnymi zadań. Domyślnie brak." },
      save_template: { type: "string", pattern: TEMPLATE_PATTERN, description: "Zapisuje wsad tasks jako szablon sesji o tej nazwie i tworzy zadania. Domyślnie brak." },
      ...OUTPUT,
    },
    additionalProperties: false,
  },
  run,
});

export { taskCreate, BUILTIN_TEMPLATES };

// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe produktu Danaco Code udostępniane na warunkach licencji własnościowej;
// redystrybucja oraz modyfikacja bez pisemnej zgody podmiotu uprawnionego są zabronione.
// Wsparcie: support@danaco-group.pl.
// Koniec pliku.
