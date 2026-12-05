#!/usr/bin/env bun
// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/tools/native/session/workspace/cli.ts
// Responsibility:   moduł zamienia argumenty wiersza poleceń na wejście narzędzia przestrzeni roboczej, uruchamia je i zwraca kod zakończenia.
// Dependencies:     moduł korzysta z rdzenia narzędzi oraz z modułu workspace programu przestrzeni roboczej.
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { processEnvironment } from "@danaco-code-cli/config/environment.ts";
import { Executor, ToolRegistry } from "../../core/index.ts";
import type { DeliveryChannel, DeliveryEvent, EnvSource, ResultEvent } from "../../core/index.ts";
import { sessionWorkspace } from "./workspace.ts";

/** Stała dotyczy: treść pomocy polecenia: składnia oraz opis poleceń i opcji. */
const USAGE = [
  "Użycie: bun native/session/workspace/cli.ts [--session KATALOG] <polecenie> [argumenty]",
  "",
  "  add KATALOG [--alias A] [--mode read|write] [--primary]   dodaje korzeń",
  "  remove ALIAS                                              odłącza korzeń",
  "  set ALIAS [--mode read|write] [--primary] [--scope a,b]   zmienia tryb, korzeń główny, zakres zapisu",
  "  list | status | diff                                      korzenie, stan git, podsumowanie zmian",
  "  resolve ADRES                                             alias:ścieżka na ścieżkę bezwzględną",
  "",
  "Sesję wskazuje --session albo zmienna DANACO_SESSION. Polecenia add, remove i set wymagają terminala Operatora.",
].join("\n");

/** Typ dotyczy: wejście i wyjście polecenia; w testach podstawiane w pamięci. */
interface CliIo {
  env: EnvSource;
  /** Czy proces działa w terminalu Operatora, poza wywołaniem narzędzia. */
  interactive: boolean;
  cwd: string;
  out(text: string): void;
  err(text: string): void;
}

class UsageError extends Error {}

interface Parsed {
  command: string;
  args: string[];
  options: Map<string, string>;
}

const VALUE_OPTIONS: readonly string[] = ["--session", "--alias", "--mode", "--scope"];
const FLAG_OPTIONS: readonly string[] = ["--primary", "--help"];
const PLAIN: readonly string[] = ["list", "status", "diff"];

/**
 * Rozbiera argumenty wiersza poleceń na opcje oraz polecenie z jego argumentami.
 *
 * @param argv Argumenty wiersza poleceń.
 * @returns Wynik rozbioru.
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

/** Funkcja dotyczy: opcje wspólne poleceń add i set w postaci parametrów narzędzia. */
function rootOptions(parsed: Parsed): Record<string, unknown> {
  const input: Record<string, unknown> = {};
  const mode = parsed.options.get("--mode");
  if (mode !== undefined) input["mode"] = mode;
  if (parsed.options.has("--primary")) input["primary"] = true;
  return input;
}

/** Zamienia wiersz poleceń na wejście narzędzia. */
function inputOf(parsed: Parsed): Record<string, unknown> {
  const [first] = parsed.args;
  if (PLAIN.includes(parsed.command) && first === undefined) return { action: parsed.command };
  if (first === undefined || parsed.args.length !== 1) throw new UsageError(parsed.command === "" ? "Brak polecenia." : "Nieznane polecenie albo niepoprawne argumenty: " + parsed.command + ".");
  if (parsed.command === "add") {
    const alias = parsed.options.get("--alias");
    return { action: "add", path: first, ...(alias === undefined ? {} : { alias }), ...rootOptions(parsed) };
  }
  if (parsed.command === "remove") return { action: "remove", alias: first };
  if (parsed.command === "resolve") return { action: "resolve", address: first };
  if (parsed.command === "set") {
    const scope = parsed.options.get("--scope");
    return { action: "set", alias: first, ...rootOptions(parsed), ...(scope === undefined ? {} : { write_scope: scope.split(",").filter((item) => item !== "") }) };
  }
  throw new UsageError("Nieznane polecenie " + parsed.command + ".");
}

/** Wykonuje jedno wywołanie narzędzia i zwraca zdarzenie wyniku; rolę Operatora daje wyłącznie terminal. */
async function call(input: Record<string, unknown>, env: EnvSource, io: CliIo): Promise<ResultEvent | string> {
  const registry = new ToolRegistry();
  registry.registerAll("session", [sessionWorkspace]);
  let settle: (event: ResultEvent) => void = () => undefined;
  const finished = new Promise<ResultEvent>((resolve) => {
    settle = resolve;
  });
  const channel: DeliveryChannel = { deliver: (event: DeliveryEvent) => (event.type === "result" ? settle(event) : undefined) };
  const executor = new Executor({ registry, env, cwd: io.cwd, channel });
  try {
    const receipt = executor.submit(sessionWorkspace.name, { ...input, max_chars: 20_000 }, io.interactive ? { role: "operator" } : {});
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
    const outcome = await call(input, session === undefined ? io.env : { ...io.env, DANACO_SESSION: session }, io);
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
    cwd: process.cwd(),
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
