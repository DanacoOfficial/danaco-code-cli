#!/usr/bin/env bun
// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/tools/native/session/attach/cli.ts
// Responsibility:   moduł zamienia argumenty wiersza poleceń na wejście narzędzia SessionAttach, uruchamia je i zwraca kod zakończenia, a wejście i wyjście polecenia pozostają wymienne.
// Dependencies:     moduł korzysta z rdzenia narzędzi oraz z modułu attach programu załączników.
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { processEnvironment } from "@danaco-code-cli/config/environment.ts";
import { Executor, ToolRegistry } from "../../core/index.ts";
import type { DeliveryChannel, DeliveryEvent, EnvSource, ResultEvent } from "../../core/index.ts";
import { sessionAttach } from "./attach.ts";

/** Stała dotyczy: treść pomocy polecenia: składnia oraz opis poleceń i opcji. */
const USAGE = [
  "Użycie: bun native/session/attach/cli.ts [--session KATALOG] <polecenie> [argumenty]",
  "",
  "  add PLIK... [--note TEKST]   przyjmuje pliki jako załączniki sesji",
  "  list [--all]                 wykaz załączników; --all także z kosza sesji",
  "  show att-N                   opis załącznika i ścieżka treści",
  "  remove att-N...              podgląd usunięcia do kosza sesji",
  "  remove --plan plan-N         wykonanie usunięcia z podglądu",
  "",
  "Sesję wskazuje --session albo zmienna DANACO_SESSION. Polecenia add i remove wymagają terminala Operatora.",
].join("\n");

/** Typ dotyczy: wejście i wyjście polecenia; w testach podstawiane w pamięci. */
interface CliIo {
  env: EnvSource;
  /** Czy proces działa w terminalu Operatora, poza wywołaniem narzędzia. */
  interactive: boolean;
  out(text: string): void;
  err(text: string): void;
}

class UsageError extends Error {}

interface Parsed {
  command: string;
  args: string[];
  options: Map<string, string>;
}

const VALUE_OPTIONS: readonly string[] = ["--session", "--note", "--plan"];
const FLAG_OPTIONS: readonly string[] = ["--all", "--help"];

/**
 * Rozbiera argumenty wiersza poleceń na opcje oraz polecenie z jego argumentami.
 *
 * @param argv Argumenty wiersza poleceń.
 * @returns Wynik rozbioru zawierający opcje, polecenie i pozostałe argumenty.
 */
function parse(argv: readonly string[]): Parsed {
  const options = new Map<string, string>();
  const rest: string[] = [];
  for (let index = 0; index < argv.length; index += 1) {
    const word = argv[index] as string;
    if (FLAG_OPTIONS.includes(word)) options.set(word, "true");
    else if (VALUE_OPTIONS.includes(word)) {
      const value = argv[index + 1];
      if (value === undefined) throw new UsageError("Opcja " + word + " wymaga wartości.");
      options.set(word, value);
      index += 1;
    } else if (word.startsWith("--")) throw new UsageError("Nieznana opcja " + word + ".");
    else rest.push(word);
  }
  return { command: rest[0] ?? "", args: rest.slice(1), options };
}

function removeInput(parsed: Parsed): Record<string, unknown> {
  const plan = parsed.options.get("--plan");
  if (plan !== undefined) return { action: "remove", plan_id: plan };
  if (parsed.args.length === 0) throw new UsageError("Polecenie remove wymaga identyfikatorów albo opcji --plan.");
  return { action: "remove", attachment_ids: parsed.args };
}

/** Zamienia wiersz poleceń na wejście narzędzia. */
function inputOf(parsed: Parsed): Record<string, unknown> {
  if (parsed.command === "add") {
    if (parsed.args.length === 0) throw new UsageError("Polecenie add wymaga co najmniej jednego pliku.");
    const note = parsed.options.get("--note");
    return note === undefined ? { action: "add", paths: parsed.args } : { action: "add", paths: parsed.args, note };
  }
  if (parsed.command === "list") return { action: "list", include_removed: parsed.options.has("--all") };
  if (parsed.command === "show" && parsed.args.length === 1) return { action: "show", attachment_id: parsed.args[0] };
  if (parsed.command === "remove") return removeInput(parsed);
  throw new UsageError(parsed.command === "" ? "Brak polecenia." : "Nieznane polecenie albo niepoprawne argumenty: " + parsed.command + ".");
}

/** Wykonuje jedno wywołanie narzędzia i zwraca zdarzenie wyniku; rolę Operatora daje wyłącznie terminal. */
async function call(input: Record<string, unknown>, env: EnvSource, operator: boolean): Promise<ResultEvent | string> {
  const registry = new ToolRegistry();
  registry.registerAll("session", [sessionAttach]);
  let settle: (event: ResultEvent) => void = () => undefined;
  const finished = new Promise<ResultEvent>((resolve) => {
    settle = resolve;
  });
  const channel: DeliveryChannel = { deliver: (event: DeliveryEvent) => (event.type === "result" ? settle(event) : undefined) };
  const executor = new Executor({ registry, env, cwd: process.cwd(), channel });
  try {
    const receipt = executor.submit(sessionAttach.name, { ...input, max_chars: 20_000 }, operator ? { role: "operator" } : {});
    return receipt.accepted ? await finished : receipt.text;
  } finally {
    await executor.shutdown();
  }
}

/** Funkcja dotyczy: kod 0 po sukcesie, 1 po błędzie polecenia, 2 po błędnym użyciu. */
async function main(argv: readonly string[], io: CliIo): Promise<number> {
  try {
    const parsed = parse(argv);
    if (parsed.options.has("--help")) {
      io.out(USAGE);
      return 0;
    }
    const input = inputOf(parsed);
    const session = parsed.options.get("--session");
    const outcome = await call(input, session === undefined ? io.env : { ...io.env, DANACO_SESSION: session }, io.interactive);
    if (typeof outcome === "string" || outcome.isError) {
      io.err(typeof outcome === "string" ? outcome : outcome.text);
      return 1;
    }
    io.out(outcome.text);
    return 0;
  } catch (failure) {
    if (!(failure instanceof UsageError)) throw failure;
    io.err(failure.message + "\n" + USAGE);
    return 2;
  }
}

function processIo(): CliIo {
  return {
    env: processEnvironment(),
    interactive: (process.stdin.isTTY === true || process.stdout.isTTY === true || process.stderr.isTTY === true),
    out: (text) => void process.stdout.write(text + "\n"),
    err: (text) => void process.stderr.write(text + "\n"),
  };
}

if (import.meta.main) process.exit(await main(process.argv.slice(2), processIo()));

export { USAGE, main, parse, inputOf };
export type { CliIo };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
