// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: prompt-query/tool (definicja narzędzia PromptQuery).
// Odpowiedzialność: moduł definiuje narzędzie PromptQuery: schematy parametrów, polecenia odczytu i zmiany
//   kolejki promptów Operatora oraz reguły dostępu do poszczególnych poleceń.
// Zależności: moduł rdzenia narzędzi (definicja narzędzia poleceniowego, błędy), moduły access, queue,
//   model i render tego samego narzędzia.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { ToolError, defineCommandTool } from "../core/index.ts";
import type { JsonSchemaProperty, ToolContext, ToolResult } from "../core/index.ts";
import { originOf, requireOperator, requireQueueAccess } from "./access.ts";
import { REFERENCE_PATTERN } from "./model.ts";
import type { QueueState, Scope } from "./model.ts";
import { PromptQueue } from "./queue.ts";
import type { Change } from "./queue.ts";
import { changeText, countText, itemText, listText } from "./render.ts";

type Input = Record<string, unknown>;

const ITEM: JsonSchemaProperty = {
  type: "string",
  pattern: REFERENCE_PATTERN,
  description: "Pozycja: stały identyfikator prompt-N albo bieżący numer kolejny; w poleceniu skip pominięcie parametru wskazuje pierwszą pozycję. Domyślnie brak.",
};
const OTHER: JsonSchemaProperty = { type: "string", pattern: REFERENCE_PATTERN, description: "Druga pozycja zamiany: identyfikator prompt-N albo numer kolejny. Domyślnie brak (wymagany)." };
const ITEMS: JsonSchemaProperty = {
  type: "array",
  minItems: 1,
  items: { type: "string", pattern: REFERENCE_PATTERN },
  description: "Pozycje: identyfikatory prompt-N albo numery kolejne sprzed zmiany; w poleceniu order pełna nowa kolejność. Domyślnie brak.",
};
const CONTENT: JsonSchemaProperty = { type: "string", minLength: 1, description: "Treść jednej pozycji. Domyślnie brak." };
const CONTENTS: JsonSchemaProperty = { type: "array", minItems: 1, items: { type: "string", minLength: 1 }, description: "Treści wielu pozycji w kolejności dodania. Domyślnie brak." };
const POSITION: JsonSchemaProperty = { type: "integer", minimum: 1, description: "Miejsce docelowe liczone od 1; wartość większa od długości kolejki oznacza koniec. Domyślnie koniec kolejki." };
const SCOPE: JsonSchemaProperty = { type: "string", enum: ["queue", "history", "all"], description: "Zakres: queue (kolejka), history (historia) albo all. Domyślnie all w poleceniu list i queue w poleceniu clear." };

function text(input: Input, name: string): string | undefined {
  const value = input[name];
  return typeof value === "string" ? value : undefined;
}

function required(input: Input, name: string): string {
  const value = text(input, name);
  if (value === undefined) throw new ToolError("invalid_argument", "Brak parametru " + name + ".");
  return value;
}

function position(input: Input): number | undefined {
  const value = input["position"];
  return typeof value === "number" ? value : undefined;
}

function references(input: Input): string[] {
  const single = text(input, "item");
  const many = Array.isArray(input["items"]) ? (input["items"] as string[]) : [];
  if ((single === undefined) === (many.length === 0)) throw new ToolError("invalid_argument", "Podaj item albo items.");
  return single === undefined ? many : [single];
}

function contents(input: Input): string[] {
  const single = text(input, "content");
  const many = Array.isArray(input["contents"]) ? (input["contents"] as string[]) : [];
  if ((single === undefined) === (many.length === 0)) throw new ToolError("invalid_argument", "Podaj content albo contents.");
  return single === undefined ? many : [single];
}

function open(context: ToolContext): PromptQueue {
  return new PromptQueue({ env: context.env, clock: context.clock });
}

function summary(state: QueueState): { pending: number; history: number; paused: boolean; order: string[] } {
  return { pending: state.pending.length, history: state.history.length, paused: state.paused, order: state.pending.map((item) => item.id) };
}

/**
 * Buduje wynik zmiany: wiersz skutku i wykaz kolejki po zmianie; treść pozycji nie trafia do
 * dziennika audytu.
 *
 * @param context kontekst wywołania.
 * @param verb opis wykonanej czynności.
 * @param change wynik zmiany kolejki.
 * @returns Wynik narzędzia.
 */
function changed(context: ToolContext, verb: string, change: Change): ToolResult {
  const ids = change.items.map((item) => item.id);
  context.audit({ event: "prompt_query_change", command: context.call.command, items: ids, ...(context.call.role === "assistant" ? { actor: context.call.actor } : {}) });
  return { text: changeText(verb, change.state, change.items), data: { items: ids, ...summary(change.state) } };
}

type Action = (queue: PromptQueue, input: Input, context: ToolContext) => Promise<ToolResult>;

/**
 * Opakowuje polecenie zastrzeżone dla Operatora; odmowa następuje przed otwarciem kolejki.
 *
 * @param action działanie wykonywane na kolejce.
 * @returns Funkcja obsługująca wywołanie.
 */
function operatorOnly(action: Action): (input: Input, context: ToolContext) => Promise<ToolResult> {
  return async (input, context) => {
    requireOperator(context);
    return action(open(context), input, context);
  };
}

/**
 * Opakowuje polecenie dostępne Operatorowi oraz asystentowi z wąskim upoważnieniem.
 *
 * @param action działanie wykonywane na kolejce.
 * @returns Funkcja obsługująca wywołanie.
 */
function shared(action: Action): (input: Input, context: ToolContext) => Promise<ToolResult> {
  return async (input, context) => {
    requireQueueAccess(context);
    return action(open(context), input, context);
  };
}

const list: Action = async (queue, input) => {
  const state = queue.snapshot();
  return { text: listText(state, (text(input, "scope") ?? "all") as Scope), data: summary(state) };
};

const show: Action = async (queue, input) => {
  const found = queue.show(required(input, "item"));
  return { text: itemText(found.item, found.number), data: { item: found.item, number: found.number } };
};

const clear: Action = async (queue, input, context) => {
  const cleared = await queue.clear((text(input, "scope") ?? "queue") as Scope);
  context.audit({ event: "prompt_query_change", command: "clear", queue: cleared.queue, history: cleared.history });
  return { text: "wyczyszczono: kolejka " + cleared.queue + ", historia " + cleared.history, data: summary(cleared.state) };
};

async function count(_input: Input, context: ToolContext): Promise<ToolResult> {
  const counted = open(context).count();
  return { text: countText(counted.pending, counted.paused), data: counted };
}

/**
 * Definicja narzędzia PromptQuery: kolejka promptów Operatora z poleceniami odczytu i zmiany.
 */
const promptQuery = defineCommandTool({
  name: "PromptQuery",
  title: "Kolejka promptów Operatora",
  description:
    "Kolejka promptów Operatora: Operator zapisuje kolejne wiadomości, gdy model pracuje, a po każdej turze zakończonej raportem końcowym model otrzymuje dokładnie jedną, pierwszą w bieżącej kolejności. Polecenia zmieniające i odczytujące treść wymagają roli Operatora; bez niej dostępne jest wyłącznie count. Koordynator z upoważnieniem asystenta odczytuje kolejkę, dodaje pozycje oznaczone jego nazwą i zmienia kolejność.",
  sideEffects: "write",
  control: true,
  defaultCommand: "count",
  commands: {
    count: { description: "liczba pozycji oczekujących i stan wydawania; dostępne bez roli Operatora", sideEffects: "read", run: count },
    list: { description: "wykaz numerowany kolejki i historia pozycji wydanych, pominiętych i usuniętych", sideEffects: "read", properties: { scope: SCOPE }, run: shared(list) },
    show: { description: "pełna treść i metadane pozycji z kolejki albo historii", sideEffects: "read", properties: { item: ITEM }, required: ["item"], run: shared(show) },
    add: {
      description: "dodaje jedną pozycję (content) albo wiele (contents) na końcu albo od miejsca position",
      properties: { content: CONTENT, contents: CONTENTS, position: POSITION },
      run: shared(async (queue, input, context) => changed(context, "dodano", await queue.add(contents(input), position(input), originOf(context)))),
    },
    edit: {
      description: "zmienia treść pozycji oczekującej",
      properties: { item: ITEM, content: CONTENT },
      required: ["item", "content"],
      run: operatorOnly(async (queue, input, context) => changed(context, "zmieniono", await queue.edit(required(input, "item"), required(input, "content")))),
    },
    move: {
      description: "przenosi pozycję na miejsce position",
      properties: { item: ITEM, position: POSITION },
      required: ["item", "position"],
      run: shared(async (queue, input, context) => changed(context, "przeniesiono", await queue.move(required(input, "item"), position(input) ?? 1))),
    },
    first: {
      description: "przenosi pozycję na początek kolejki",
      properties: { item: ITEM },
      required: ["item"],
      run: shared(async (queue, input, context) => changed(context, "przeniesiono", await queue.first(required(input, "item")))),
    },
    last: {
      description: "przenosi pozycję na koniec kolejki",
      properties: { item: ITEM },
      required: ["item"],
      run: shared(async (queue, input, context) => changed(context, "przeniesiono", await queue.last(required(input, "item")))),
    },
    swap: {
      description: "zamienia miejscami pozycje item i other",
      properties: { item: ITEM, other: OTHER },
      required: ["item", "other"],
      run: shared(async (queue, input, context) => changed(context, "zamieniono", await queue.swap(required(input, "item"), required(input, "other")))),
    },
    order: {
      description: "ustawia całą kolejność od nowa według listy items",
      properties: { items: ITEMS },
      required: ["items"],
      run: shared(async (queue, input, context) => changed(context, "ustawiono kolejność", { ...(await queue.order(references(input))), items: [] })),
    },
    remove: {
      description: "usuwa pozycje z kolejki; wpis pozostaje w historii jako usunięty",
      properties: { item: ITEM, items: ITEMS },
      run: operatorOnly(async (queue, input, context) => changed(context, "usunięto", await queue.remove(references(input)))),
    },
    skip: {
      description: "pomija pozycję bez wydania; bez item pierwszą w kolejce",
      properties: { item: ITEM },
      run: operatorOnly(async (queue, input, context) => changed(context, "pominięto", await queue.skip(text(input, "item")))),
    },
    requeue: {
      description: "wstawia ponownie pozycję z historii jako nową pozycję kolejki",
      properties: { item: ITEM, position: POSITION },
      required: ["item"],
      run: operatorOnly(async (queue, input, context) => changed(context, "wstawiono ponownie", await queue.requeue(required(input, "item"), position(input)))),
    },
    clear: { description: "czyści kolejkę, historię albo jedno i drugie", properties: { scope: SCOPE }, run: operatorOnly(clear) },
    pause: { description: "wstrzymuje wydawanie; kolejkę nadal można zmieniać", run: operatorOnly(async (queue, _input, context) => changed(context, "wydawanie wstrzymane", await queue.pause(true))) },
    resume: { description: "wznawia wydawanie od następnej zakończonej tury", run: operatorOnly(async (queue, _input, context) => changed(context, "wydawanie wznowione", await queue.pause(false))) },
  },
});

export { promptQuery };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
