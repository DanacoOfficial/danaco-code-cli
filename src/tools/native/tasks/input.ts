// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł: schematy wejścia i normalizacja parametrów programu zadań.
// Odpowiedzialność: moduł definiuje właściwości schematu JSON parametrów narzędzi, wzorce numerów
// zadań, tagów i terminów oraz funkcje normalizujące dane wejściowe do pól tworzenia i zmiany
// zadania.
// Zależności: moduł korzysta z warstwy narzędzi natywnych oraz modułów model i mutations.

import { ToolError } from "../core/index.ts";
import type { JsonSchemaProperty } from "../core/index.ts";
import { METADATA_MAX_CHARS, PRIORITIES, STATUSES, cleanId } from "./model.ts";
import type { DoneWhen } from "./model.ts";
import type { CreateSpec, TaskFields, UpdateFields } from "./mutations.ts";

/** Odwzorowanie nazw parametrów na definicje właściwości schematu. */
type Properties = Record<string, JsonSchemaProperty>;
/** Surowe, niezwalidowane dane wejściowe wywołania narzędzia. */
type Raw = Record<string, unknown>;

const ID_PATTERN = "^#?[0-9]{1,9}$";
const LINK_PATTERN = "^(#?[0-9]{1,9}|[A-Za-z][A-Za-z0-9_.-]{0,30})$";
const TAG_PATTERN = "^[\\w.:/#+@-]{1,40}$";
const DUE_PATTERN = "^$|^\\d{4}-\\d{2}-\\d{2}(?:[T ]\\d{2}:\\d{2}(?::\\d{2})?Z?)?$";

/**
 * Buduje definicję schematu parametru zawierającego identyfikator zadania.
 *
 * @param description Opis parametru w schemacie.
 * @returns Definicja właściwości schematu akceptująca identyfikator tekstowy lub liczbowy.
 */
function idProperty(description: string): JsonSchemaProperty {
  return { type: ["string", "integer"], pattern: ID_PATTERN, minimum: 1, description };
}

/**
 * Buduje definicję schematu parametru zawierającego listę identyfikatorów zadań, ograniczoną do 200 pozycji.
 *
 * @param description Opis parametru w schemacie.
 * @param pattern Wzorzec dopuszczalnego identyfikatora; domyślnie wzorzec identyfikatora zadania.
 * @returns Definicja właściwości schematu typu tablica.
 */
function idList(description: string, pattern = ID_PATTERN): JsonSchemaProperty {
  return { type: "array", maxItems: 200, items: { type: ["string", "integer"], pattern, minimum: 1 }, description };
}

function tagList(description: string): JsonSchemaProperty {
  return { type: "array", maxItems: 20, items: { type: "string", pattern: TAG_PATTERN }, description };
}

/** Pola opisujące zadanie, wspólne dla tworzenia i zmiany; opisy podają skutek przy tworzeniu. */
const DESCRIPTIVE: Properties = {
  description: { type: "string", maxLength: 20000, description: "Opis zadania: zakres i kontekst. Domyślnie brak." },
  activeForm: { type: "string", maxLength: 400, description: "Forma czynna tematu do paska postępu (Piszę testy); pusty napis usuwa. Domyślnie brak." },
  priority: { type: "string", enum: [...PRIORITIES], description: "Priorytet: low, normal, high albo urgent. Domyślnie normal przy tworzeniu, bez zmiany przy zmianie." },
  owner: { type: ["string", "integer"], maxLength: 80, description: "Przypisanie zadania: numer agenta albo nazwa adresata; pusty napis usuwa przypisanie. Domyślnie brak." },
  metadata: { type: "object", description: "Dane dodatkowe (obiekt JSON) do 8192 znaków; w zmianie klucze są scalane, a null usuwa klucz. Domyślnie brak." },
  done_when: {
    type: ["string", "object"],
    maxLength: 400,
    properties: {
      command: { type: "string", minLength: 1, maxLength: 400, description: "Polecenie sprawdzające ukończenie. Domyślnie brak." },
      expect_exit: { type: "integer", minimum: 0, maximum: 255, description: "Oczekiwany kod wyjścia polecenia. Domyślnie 0." },
      evidence: { type: "string", minLength: 1, maxLength: 200, description: "Nazwa albo identyfikator dowodu z EvidenceRecord. Domyślnie brak." },
    },
    additionalProperties: false,
    description:
      "Kryterium ukończenia: tekst albo postać sprawdzalna {command, expect_exit} lub {evidence}; postać sprawdzalna wymaga aktualnego dowodu przy zamknięciu zadania; pusty napis usuwa. Domyślnie brak.",
  },
  due: { type: "string", pattern: DUE_PATTERN, description: "Termin RRRR-MM-DD albo RRRR-MM-DDTGG:MM; pusty napis usuwa. Domyślnie brak." },
  estimate_min: { type: "integer", minimum: 0, maximum: 100000, description: "Szacunek pracy w minutach. Domyślnie brak." },
  parent_id: { type: ["string", "integer"], pattern: "^$|" + LINK_PATTERN, minimum: 1, description: "Numer zadania nadrzędnego (widok tree), we wsadzie także ref; pusty napis usuwa. Domyślnie brak." },
  progress: { type: "integer", minimum: 0, maximum: 100, description: "Postęp zadania w procentach, 0–100; 100 nie zmienia statusu. Domyślnie brak." },
  write_scope: { type: "array", maxItems: 50, items: { type: "string", minLength: 1, maxLength: 400 }, description: "Ścieżki, które wykonawca zadania może zmieniać (dane dla TaskDispatch); pusta lista usuwa. Domyślnie brak." },
  budget: {
    type: "object",
    properties: {
      tokens: { type: "integer", minimum: 0, description: "Limit tokenów wykonawcy. Domyślnie brak." },
      minutes: { type: "integer", minimum: 0, description: "Limit czasu wykonawcy w minutach. Domyślnie brak." },
      cost: { type: "number", minimum: 0, description: "Limit kosztu wykonawcy w walucie rozliczeń. Domyślnie brak." },
    },
    additionalProperties: false,
    description: "Budżet wykonawcy zadania {tokens, minutes, cost} (dane dla TaskDispatch); pusty obiekt usuwa. Domyślnie brak.",
  },
  work_ids: { type: "array", maxItems: 50, items: { type: "string", pattern: "^work-[0-9]+$" }, description: "Zadania w tle powiązane z zadaniem (work-N), pokazywane przez TaskGet with_work; pusta lista usuwa. Domyślnie brak." },
};

/** Parametry wyniku wspólne narzędzi programu. */
const OUTPUT: Properties = {
  verbosity: { type: "string", enum: ["quiet", "normal", "verbose"], description: "Szczegółowość wyniku: quiet, normal albo verbose. Domyślnie normal." },
  format: { type: "string", enum: ["text", "compact", "json", "markdown"], description: "Postać wyniku: text (zwarta; compact to ta sama postać), json albo markdown. Domyślnie text." },
};

/** Wykaz pól schematu parametrów tworzenia zadania. */
const CREATE_FIELDS: Properties = {
  subject: { type: "string", minLength: 1, maxLength: 300, description: "Temat zadania; z parametrem template przedrostek tematów szablonu. Domyślnie brak (wymagany, gdy tasks i template są pominięte)." },
  ...DESCRIPTIVE,
  status: { type: "string", enum: [...STATUSES], description: "Status początkowy zadania. Domyślnie pending." },
  tags: tagList("Tagi zadania (najwyżej 20; litery, cyfry, . : / # + @ -). Domyślnie brak."),
  blockedBy: idList("Numery zadań blokujących albo ref z wsadu (to zadanie czeka na ich zamknięcie). Domyślnie brak.", LINK_PATTERN),
  blocks: idList("Numery zadań albo ref z wsadu czekających na zamknięcie tego zadania. Domyślnie brak.", LINK_PATTERN),
  ref: { type: "string", pattern: "^[A-Za-z][A-Za-z0-9_.-]{0,30}$", description: "Lokalna nazwa zadania we wsadzie (litera, potem litery, cyfry, _ . -). Domyślnie brak." },
};

/** Wykaz pól schematu parametrów zmiany zadania. */
const UPDATE_FIELDS: Properties = {
  status: { type: "string", enum: [...STATUSES, "deleted"], description: "Nowy status; deleted nie usuwa od razu, tylko zwraca plan usunięcia do wykonania poleceniem apply. Domyślnie bez zmiany." },
  subject: { type: "string", minLength: 1, maxLength: 300, description: "Nowy temat (jedno zadanie). Domyślnie bez zmiany." },
  ...DESCRIPTIVE,
  tags: tagList("Nowa pełna lista tagów. Domyślnie bez zmiany."),
  add_tags: tagList("Tagi do dopisania. Domyślnie brak."),
  remove_tags: tagList("Tagi do usunięcia. Domyślnie brak."),
  addBlockedBy: idList("Numery zadań blokujących do dodania. Domyślnie brak."),
  removeBlockedBy: idList("Numery zadań blokujących do usunięcia. Domyślnie brak."),
  addBlocks: idList("Numery zadań czekających na to zadanie, do dodania. Domyślnie brak."),
  removeBlocks: idList("Numery zadań czekających na to zadanie, do usunięcia. Domyślnie brak."),
  comment: { type: "string", maxLength: 400, description: "Komentarz do historii zadania. Domyślnie brak." },
  done_summary: { type: "string", maxLength: 300, description: "Podsumowanie ukończenia do 300 znaków, widoczne w tablicy i raporcie. Domyślnie brak." },
  expect_rev: { type: "integer", minimum: 1, description: "Oczekiwana rewizja zadania (jedno zadanie); inna rewizja odrzuca zmianę. Domyślnie brak." },
};

function text(value: unknown): string {
  return String(value).trim();
}

function uniqueTexts(values: unknown, clean: (value: unknown) => string = text): string[] {
  return [...new Set((values as unknown[]).map(clean))];
}

function normalizeDoneWhen(value: unknown): DoneWhen {
  if (typeof value === "string") return value.trim();
  const criterion = value as { command?: string; expect_exit?: number; evidence?: string };
  const hasCommand = criterion.command !== undefined;
  if (hasCommand === (criterion.evidence !== undefined))
    throw new ToolError("invalid_argument", "Pole done_when w postaci obiektu wymaga dokładnie jednego z pól: command albo evidence.");
  return hasCommand ? { command: text(criterion.command), expect_exit: criterion.expect_exit ?? 0 } : { evidence: text(criterion.evidence) };
}

function normalizeMetadata(value: unknown): Record<string, unknown> {
  if (JSON.stringify(value).length > METADATA_MAX_CHARS)
    throw new ToolError("invalid_argument", "Pole metadata może mieć najwyżej " + String(METADATA_MAX_CHARS) + " znaków po serializacji.");
  return value as Record<string, unknown>;
}

function requiredText(value: unknown, name: string): string {
  const cleaned = text(value);
  if (cleaned === "") throw new ToolError("invalid_argument", "Pole " + name + " nie może być puste.");
  return cleaned;
}

/** Funkcje normalizujące pola wspólne; klucz wyniku może różnić się od nazwy parametru. */
const NORMALIZERS: Record<string, (value: unknown) => [keyof TaskFields, unknown]> = {
  subject: (value) => ["subject", requiredText(value, "subject")],
  description: (value) => ["description", text(value)],
  activeForm: (value) => ["activeForm", text(value)],
  status: (value) => ["status", value],
  priority: (value) => ["priority", value],
  owner: (value) => ["assignee", text(value)],
  metadata: (value) => ["metadata", normalizeMetadata(value)],
  tags: (value) => ["tags", uniqueTexts(value)],
  done_when: (value) => ["done_when", normalizeDoneWhen(value)],
  due: (value) => ["due", text(value)],
  estimate_min: (value) => ["estimate_min", value],
  parent_id: (value) => ["parent_id", cleanId(value)],
  progress: (value) => ["progress", value],
  write_scope: (value) => ["write_scope", uniqueTexts(value)],
  budget: (value) => ["budget", Object.keys(value as object).length === 0 ? null : value],
  work_ids: (value) => ["work_ids", uniqueTexts(value)],
};

function normalizeFields(raw: Raw): TaskFields {
  const fields: Record<string, unknown> = {};
  for (const [name, normalize] of Object.entries(NORMALIZERS)) {
    if (raw[name] === undefined) continue;
    const [key, value] = normalize(raw[name]);
    fields[key] = value;
  }
  return fields as TaskFields;
}

/** Specyfikacja nowego zadania z surowego wejścia albo elementu wsadu. */
function normalizeCreate(raw: Raw): CreateSpec {
  const fields = normalizeFields(raw);
  const spec: CreateSpec = { ...fields, subject: requiredText(raw["subject"] ?? "", "subject"), blockedBy: uniqueTexts(raw["blockedBy"] ?? [], cleanId), blocks: uniqueTexts(raw["blocks"] ?? [], cleanId) };
  if (typeof raw["ref"] === "string") spec.ref = raw["ref"];
  return spec;
}

const ID_LISTS = ["addBlockedBy", "removeBlockedBy", "addBlocks", "removeBlocks"] as const;
const TAG_LISTS = ["add_tags", "remove_tags"] as const;

/** Pola zmiany zadania z surowego wejścia albo elementu wsadu `updates`. */
function normalizeUpdate(raw: Raw): UpdateFields {
  const fields: UpdateFields = normalizeFields(raw);
  for (const key of ID_LISTS) if (raw[key] !== undefined) fields[key] = uniqueTexts(raw[key], cleanId);
  for (const key of TAG_LISTS) if (raw[key] !== undefined) fields[key] = uniqueTexts(raw[key]);
  if (typeof raw["comment"] === "string") fields.comment = raw["comment"].trim();
  if (typeof raw["done_summary"] === "string") fields.done_summary = raw["done_summary"].trim();
  return fields;
}

/** Numery zadań z `taskId` i `ids` bez powtórzeń, w kolejności podania. */
function targetIds(raw: Raw): string[] {
  const ids: unknown[] = [];
  if (raw["taskId"] !== undefined) ids.push(raw["taskId"]);
  if (Array.isArray(raw["ids"])) ids.push(...(raw["ids"] as unknown[]));
  return uniqueTexts(ids, cleanId);
}

export { DESCRIPTIVE, OUTPUT, CREATE_FIELDS, UPDATE_FIELDS, idProperty, idList, normalizeCreate, normalizeUpdate, targetIds };
export type { Properties, Raw };

// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe produktu Danaco Code udostępniane na warunkach licencji własnościowej;
// redystrybucja oraz modyfikacja bez pisemnej zgody podmiotu uprawnionego są zabronione.
// Wsparcie: support@danaco-group.pl.
// Koniec pliku.
