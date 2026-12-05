#!/usr/bin/env bun
// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/tools/native/session/rewind/cli.ts
// Responsibility:   moduł zamienia argumenty wiersza poleceń na wejście narzędzia cofania rozmowy, uruchamia je i zwraca kod zakończenia: 0 po powodzeniu, 1 po błędzie polecenia, 2 po błędnym użyciu.
// Dependencies:     moduł korzysta z rdzenia narzędzi oraz z modułów checkpoint i rewind programu sesji.
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { processEnvironment } from "@danaco-code-cli/config/environment.ts";
import { Executor, ToolError, ToolRegistry, errorText } from "../../core/index.ts";
import type { Clock, DeliveryChannel, EnvSource, ResultEvent } from "../../core/index.ts";
import { tools as checkpointTools } from "../checkpoint/index.ts";
import { tools as rewindTools } from "./index.ts";

/** Stała dotyczy: treść pomocy polecenia: składnia oraz opis poleceń i parametrów. */
const USAGE = [
  "Użycie: bun native/session/rewind/cli.ts [--session KATALOG] checkpoint|rewind POLECENIE [parametr=wartość ...]",
  "",
  "  checkpoint create label=\"przed zmianą\"       punkt kontrolny bieżącego stanu plików",
  "  checkpoint list | show | diff | settings      wykaz, szczegóły, różnica, ustawienia (mode=turn|manual|off)",
  "  checkpoint restore checkpoint_id=cp-3         podgląd przywrócenia; wykonanie: restore plan_id=plan-N",
  "  rewind preview | list                         co zostanie cofnięte; tury i zachowane próby",
  "  rewind retry hint=\"inne podejście\"            powtórzenie ostatniej tury; wykonanie: retry plan_id=plan-N",
  "  rewind change turn=2 message=\"nowa treść\"     powrót do tury ze zmienioną treścią polecenia",
  "  rewind compare attempt=3.1 | adopt attempt=3.1",
  "",
  "Wartość parametru jest czytana jako JSON (true, 5, [\"a\"]), a gdy nie jest poprawnym JSON — jako napis.",
  "Sesję wskazuje --session albo zmienna DANACO_SESSION. Polecenie wymaga terminala Operatora i działa z rolą Operatora.",
  "Bez podłączonego sterowania rozmową polecenia rewind cofają pliki i wypisują wiadomość do ponownego wysłania.",
].join("\n");

const NAMES: Record<string, string> = { checkpoint: "SessionCheckpoint", rewind: "SessionRewind" };

/** Typ dotyczy: wejście i wyjście polecenia; w testach podstawiane w pamięci. */
interface CliIo {
  env: EnvSource;
  cwd: string;
  /** Czy proces jest podłączony do terminala Operatora. */
  interactive: boolean;
  out(text: string): void;
  err(text: string): void;
  clock?: Clock;
  services?: Record<string, unknown>;
}

interface Parsed {
  session: string | null;
  tool: string;
  input: Record<string, unknown>;
  help: boolean;
}

class UsageError extends Error {}

function parseValue(raw: string): unknown {
  try {
    return JSON.parse(raw);
  } catch {
    return raw;
  }
}

/**
 * Rozbiera argumenty wiersza poleceń na katalog sesji, narzędzie i dane wejściowe.
 *
 * @param argv Argumenty wiersza poleceń.
 * @returns Wynik rozbioru.
 */
function parse(argv: readonly string[]): Parsed {
  const parsed: Parsed = { session: null, tool: "", input: {}, help: false };
  const rest: string[] = [];
  for (let index = 0; index < argv.length; index += 1) {
    const word = argv[index] as string;
    if (word === "--help") parsed.help = true;
    else if (word === "--session") {
      index += 1;
      const value = argv[index];
      if (value === undefined) throw new UsageError("Opcja --session wymaga wartości.");
      parsed.session = value;
    } else rest.push(word);
  }
  if (parsed.help) return parsed;
  const tool = NAMES[rest[0] ?? ""];
  if (tool === undefined) throw new UsageError("Pierwszy argument to checkpoint albo rewind.");
  parsed.tool = tool;
  if (rest[1] !== undefined && !rest[1].includes("=")) parsed.input["action"] = rest[1];
  for (const word of rest.slice(parsed.input["action"] === undefined ? 1 : 2)) {
    const split = word.indexOf("=");
    if (split < 1) throw new UsageError("Parametr ma postać nazwa=wartość: " + word + ".");
    parsed.input[word.slice(0, split)] = parseValue(word.slice(split + 1));
  }
  return parsed;
}

async function execute(parsed: Parsed, io: CliIo): Promise<number> {
  if (!io.interactive) throw new ToolError("operator_required", "Polecenie wymaga terminala Operatora.");
  const registry = new ToolRegistry();
  registry.registerAll("session", [...checkpointTools, ...rewindTools]);
  let deliver: (event: ResultEvent) => void = () => undefined;
  const delivered = new Promise<ResultEvent>((resolve) => {
    deliver = resolve;
  });
  const channel: DeliveryChannel = { deliver: (event) => void (event.type === "result" && deliver(event)) };
  const env: EnvSource = parsed.session === null ? io.env : { ...io.env, DANACO_SESSION: parsed.session };
  const executor = new Executor({ registry, env, cwd: io.cwd, channel, ...(io.clock === undefined ? {} : { clock: io.clock }), ...(io.services === undefined ? {} : { services: io.services }) });
  try {
    const receipt = executor.submit(parsed.tool, parsed.input, { role: "operator" });
    if (!receipt.accepted) {
      io.err(receipt.text);
      return 1;
    }
    const event = await delivered;
    (event.isError ? io.err : io.out)(event.text);
    return event.isError ? 1 : 0;
  } finally {
    await executor.shutdown();
  }
}

/** Wykonuje polecenie; kod 0 po sukcesie, 1 po błędzie polecenia, 2 po błędnym użyciu. */
async function main(argv: readonly string[], io: CliIo): Promise<number> {
  try {
    const parsed = parse(argv);
    if (parsed.help) {
      io.out(USAGE);
      return 0;
    }
    return await execute(parsed, io);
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
    env: processEnvironment(),
    cwd: process.cwd(),
    interactive: (process.stdin.isTTY === true || process.stdout.isTTY === true || process.stderr.isTTY === true),
    out: (text) => void process.stdout.write(text + "\n"),
    err: (text) => void process.stderr.write(text + "\n"),
  };
}

if (import.meta.main) process.exit(await main(process.argv.slice(2), processIo()));

export { USAGE, main, parse };
export type { CliIo };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
