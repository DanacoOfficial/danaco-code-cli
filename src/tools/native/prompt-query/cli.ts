#!/usr/bin/env bun
// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: prompt-query/cli (interfejs wiersza poleceń kolejki).
// Odpowiedzialność: moduł udostępnia interfejs wiersza poleceń kolejki promptów Operatora: analizuje
//   argumenty, wykonuje polecenia na kolejce wskazanej sesji i zwraca kod zakończenia.
//   Polecenia inne niż count wymagają terminala Operatora.
// Zależności: moduł rdzenia narzędzi (błędy, wykrywanie uruchomienia przez narzędzie), moduł kolejki
//   oraz moduł prezentacji.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { ToolError, errorText } from "../core/index.ts";
import type { Clock, EnvSource } from "../core/index.ts";
import type { Scope } from "./model.ts";
import { PromptQueue } from "./queue.ts";
import { changeText, countText, itemText, listText } from "./render.ts";

/**
 * Stała dotyczy: tekst pomocy interfejsu wiersza poleceń.
 */
const USAGE = [
  "Użycie: bun native/prompt-query/cli.ts [--session KATALOG] [--position N] [--json] <polecenie> [argumenty]",
  "",
  "  count                         liczba pozycji oczekujących i stan wydawania",
  "  list [queue|history|all]      wykaz numerowany kolejki i historia",
  "  show POZYCJA                  pełna treść i metadane pozycji",
  "  add TREŚĆ...                  dodaje pozycje; „-” czyta jedną treść ze standardowego wejścia",
  "  edit POZYCJA TREŚĆ            zmienia treść pozycji; „-” czyta treść ze standardowego wejścia",
  "  move POZYCJA MIEJSCE          przenosi pozycję na wskazane miejsce",
  "  first POZYCJA | last POZYCJA  przenosi pozycję na początek albo koniec",
  "  swap POZYCJA POZYCJA          zamienia dwie pozycje miejscami",
  "  order POZYCJA...              ustawia całą kolejność od nowa",
  "  remove POZYCJA...             usuwa pozycje z kolejki",
  "  skip [POZYCJA]                pomija pozycję bez wydania (domyślnie pierwszą)",
  "  requeue POZYCJA               wstawia ponownie pozycję z historii",
  "  clear [queue|history|all]     czyści kolejkę (domyślnie), historię albo jedno i drugie",
  "  pause | resume                wstrzymuje albo wznawia wydawanie",
  "",
  "POZYCJA to stały identyfikator prompt-N albo bieżący numer kolejny. --position N wskazuje miejsce dla add i requeue.",
  "Sesję wskazuje --session albo zmienna DANACO_SESSION. Polecenia inne niż count wymagają terminala Operatora.",
].join("\n");

const SCOPES: readonly string[] = ["queue", "history", "all"];

/**
 * Typ dotyczy: wejście i wyjście polecenia; w testach podstawiane w pamięci.
 */
interface CliIo {
  env: EnvSource;
  /** Czy proces jest podłączony do terminala; bez terminala działa wyłącznie `count`. */
  interactive: boolean;
  out(text: string): void;
  err(text: string): void;
  input(): Promise<string>;
  clock?: Clock;
}

interface Parsed {
  command: string;
  args: string[];
  session: string | null;
  position: number | undefined;
  json: boolean;
  help: boolean;
}

class UsageError extends Error {}

function optionValue(argv: readonly string[], index: number, name: string): string {
  const value = argv[index + 1];
  if (value === undefined) throw new UsageError("Opcja " + name + " wymaga wartości.");
  return value;
}

function positionValue(raw: string): number {
  const value = Number(raw);
  if (!Number.isInteger(value) || value < 1) throw new UsageError("Miejsce musi być liczbą całkowitą od 1: " + raw + ".");
  return value;
}

/**
 * Rozdziela opcje i argumenty; tekst -- kończy opcje, a pojedynczy znak - jest argumentem.
 *
 * @param argv argumenty wiersza poleceń.
 * @returns Rozpoznane polecenie, argumenty i opcje.
 * @throws UsageError, gdy opcja jest nieznana albo brakuje jej wartości.
 */
function parse(argv: readonly string[]): Parsed {
  const parsed: Parsed = { command: "", args: [], session: null, position: undefined, json: false, help: false };
  const rest: string[] = [];
  let literal = false;
  for (let index = 0; index < argv.length; index += 1) {
    const word = argv[index] as string;
    if (literal || !word.startsWith("--")) rest.push(word);
    else if (word === "--") literal = true;
    else if (word === "--json") parsed.json = true;
    else if (word === "--help") parsed.help = true;
    else if (word === "--session") parsed.session = optionValue(argv, index++, word);
    else if (word === "--position") parsed.position = positionValue(optionValue(argv, index++, word));
    else throw new UsageError("Nieznana opcja " + word + ".");
  }
  parsed.command = rest[0] ?? "";
  parsed.args = rest.slice(1);
  return parsed;
}

function need(parsed: Parsed, minimum: number, maximum = minimum): string[] {
  if (parsed.args.length < minimum || parsed.args.length > maximum) throw new UsageError("Polecenie " + parsed.command + ": niepoprawna liczba argumentów.");
  return parsed.args;
}

function scope(parsed: Parsed, fallback: Scope): Scope {
  const value = need(parsed, 0, 1)[0] ?? fallback;
  if (!SCOPES.includes(value)) throw new UsageError("Zakres musi być jednym z: " + SCOPES.join(", ") + ".");
  return value as Scope;
}

async function content(raw: string, io: CliIo): Promise<string> {
  return raw === "-" ? (await io.input()).replace(/\n$/, "") : raw;
}

type Handler = (queue: PromptQueue, parsed: Parsed, io: CliIo) => Promise<string>;

function changing(verb: string, minimum: number, maximum: number, action: (queue: PromptQueue, args: string[]) => ReturnType<PromptQueue["add"]>): Handler {
  return async (queue, parsed) => {
    const change = await action(queue, need(parsed, minimum, maximum));
    return changeText(verb, change.state, change.items);
  };
}

const HANDLERS: Readonly<Record<string, Handler>> = {
  count: async (queue) => {
    const counted = queue.count();
    return countText(counted.pending, counted.paused);
  },
  list: async (queue, parsed) => listText(queue.snapshot(), scope(parsed, "all")),
  show: async (queue, parsed) => {
    const found = queue.show(need(parsed, 1)[0] as string);
    return itemText(found.item, found.number);
  },
  add: async (queue, parsed, io) => {
    const texts: string[] = [];
    for (const raw of need(parsed, 1, Number.MAX_SAFE_INTEGER)) texts.push(await content(raw, io));
    const change = await queue.add(texts, parsed.position);
    return changeText("dodano", change.state, change.items);
  },
  edit: async (queue, parsed, io) => {
    const [item, raw] = need(parsed, 2) as [string, string];
    const change = await queue.edit(item, await content(raw, io));
    return changeText("zmieniono", change.state, change.items);
  },
  move: changing("przeniesiono", 2, 2, (queue, args) => queue.move(args[0] as string, positionValue(args[1] as string))),
  first: changing("przeniesiono", 1, 1, (queue, args) => queue.first(args[0] as string)),
  last: changing("przeniesiono", 1, 1, (queue, args) => queue.last(args[0] as string)),
  swap: changing("zamieniono", 2, 2, (queue, args) => queue.swap(args[0] as string, args[1] as string)),
  order: changing("ustawiono kolejność", 1, Number.MAX_SAFE_INTEGER, async (queue, args) => ({ ...(await queue.order(args)), items: [] })),
  remove: changing("usunięto", 1, Number.MAX_SAFE_INTEGER, (queue, args) => queue.remove(args)),
  skip: changing("pominięto", 0, 1, (queue, args) => queue.skip(args[0])),
  requeue: async (queue, parsed) => {
    const change = await queue.requeue(need(parsed, 1)[0] as string, parsed.position);
    return changeText("wstawiono ponownie", change.state, change.items);
  },
  clear: async (queue, parsed) => {
    const cleared = await queue.clear(scope(parsed, "queue"));
    return "wyczyszczono: kolejka " + cleared.queue + ", historia " + cleared.history;
  },
  pause: changing("wydawanie wstrzymane", 0, 0, (queue) => queue.pause(true)),
  resume: changing("wydawanie wznowione", 0, 0, (queue) => queue.pause(false)),
};

async function execute(parsed: Parsed, io: CliIo): Promise<void> {
  const handler = HANDLERS[parsed.command];
  if (handler === undefined) throw new UsageError(parsed.command === "" ? "Brak polecenia." : "Nieznane polecenie " + parsed.command + ".");
  if (parsed.command !== "count" && !io.interactive)
    throw new ToolError("operator_required", "Polecenie " + parsed.command + " wymaga terminala Operatora.", "Bez terminala dostępne jest wyłącznie polecenie count.");
  const env: EnvSource = parsed.session === null ? io.env : { ...io.env, DANACO_SESSION: parsed.session };
  const queue = new PromptQueue(io.clock === undefined ? { env } : { env, clock: io.clock });
  const text = await handler(queue, parsed, io);
  io.out(parsed.json ? JSON.stringify(io.interactive ? queue.snapshot() : queue.count(), null, 1) : text);
}

/**
 * Wykonuje polecenie interfejsu wiersza poleceń.
 *
 * @param argv argumenty wiersza poleceń.
 * @param io wejście i wyjście polecenia.
 * @returns Kod zakończenia: 0 po sukcesie, 1 po błędzie polecenia, 2 po błędnym użyciu.
 */
async function main(argv: readonly string[], io: CliIo): Promise<number> {
  try {
    const parsed = parse(argv);
    if (parsed.help) {
      io.out(USAGE);
      return 0;
    }
    await execute(parsed, io);
    return 0;
  } catch (failure) {
    if (failure instanceof UsageError) {
      io.err(failure.message + "\n" + USAGE);
      return 2;
    }
    io.err(errorText(failure));
    return 1;
  }
}

function processIo(): CliIo {
  return {
    env: process.env,
    interactive: (process.stdin.isTTY === true || process.stdout.isTTY === true || process.stderr.isTTY === true),
    out: (text) => void process.stdout.write(text + "\n"),
    err: (text) => void process.stderr.write(text + "\n"),
    input: () => Bun.stdin.text(),
  };
}

if (import.meta.main) process.exit(await main(process.argv.slice(2), processIo()));

export { USAGE, main, parse };
export type { CliIo };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
