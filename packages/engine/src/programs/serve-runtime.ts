// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/programs/serve-runtime.ts
// Responsibility:   moduł składa z rejestru narzędzi wbudowanych Code CLI, wejścia i wyjścia tekstowego oraz konfiguracji środowiska komplet danych wymagany przez pętlę serwera MCP: opcje serwera, fabrykę kontekstu narzędzia z własnym katalogiem sesji oraz parę wejścia i zapisu wiersza. Katalog sesji serwera jest tworzony jako katalog tymczasowy i usuwany przez funkcję zwolnienia zasobów. Zgodę na skutki uboczne rozstrzyga polecenie `mcp serve`, które podmienia funkcję zgody kontekstu; moduł nie dopuszcza żadnych skutków ubocznych samodzielnie.
// Dependencies:     moduł korzysta z rejestru narzędzi wbudowanych i fabryki kontekstu modułu tools, z grupy zmiennych PROGRAMS modułu programs oraz z typów konfiguracji i środowiska uruchomieniowego polecenia.
// Author:           Danaco Official
// Version:          1.1.0
// License:          see the LICENSE file or https://www.danaco-group.pl

import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { EnvSource } from "@danaco-code-cli/config/index.ts";
import { readGroup } from "@danaco-code-cli/config/index.ts";
import { err, ok } from "@danaco-code-cli/shared/index.ts";
import type { Result } from "@danaco-code-cli/shared/index.ts";
import { isNativeTool } from "../tools/native-adapter/tools.ts";
import { NativeSessions } from "../tools/native-adapter/session.ts";
import type { Delivered } from "../tools/native-adapter/contract.ts";
import type { Receipt } from "../tools/native/core/index.ts";
import { createBuiltinRegistry, createToolContext } from "../tools/registry.ts";
import { ToolRegistry } from "../tools/tool.ts";
import type { ToolDefinition } from "../tools/tool.ts";
import { PROGRAMS } from "./keys.ts";
import type { McpAsyncRuntime } from "./cli.ts";

/** To nazwa serwera zgłaszana klientowi MCP w odpowiedzi `initialize`. */
const SERVER_NAME = "danaco-code";
/** To wersja protokołu MCP przyjmowana od klienta obok wersji skonfigurowanej. */
const COMPATIBLE_PROTOCOL_VERSIONS = ["2025-03-26"] as const;

/** To dane wejściowe środowiska polecenia `mcp serve`: konfiguracja, katalog roboczy, wersja i kanały tekstowe. */
interface ServeRuntimeOptions {
  env: EnvSource;
  cwd: string;
  version: string;
  input: AsyncIterable<string>;
  write(line: string): void;
  signal?: AbortSignal;
}

/** To złożone środowisko polecenia wraz z funkcją zwalniającą zasoby sesji. */
interface ServeRuntime {
  runtime: McpAsyncRuntime;
  dispose(): Promise<void>;
}

/** To wynik wywołania narzędzia natywnego doręczony zdarzeniem po potwierdzeniu przyjęcia wywołania. */
type DeliveredResult = Delivered & { event: Extract<Delivered["event"], { type: "result" }> };

/** Rozpoznaje doręczenie będące zdarzeniem wyniku wywołania; pozostałe zdarzenia doręczeń są pomijane. */
function isResult(delivered: Delivered): delivered is DeliveredResult {
  return delivered.event.type === "result";
}

/**
 * Opakowuje narzędzie natywne tak, aby wywołanie kończyło się dopiero po doręczeniu wyniku. Narzędzie natywne
 * zwraca natychmiast potwierdzenie przyjęcia, a wynik nadchodzi osobnym zdarzeniem; serwer MCP odpowiada na
 * wywołanie jednym wynikiem, więc opakowanie czeka na zdarzenie wyniku o identyfikatorze z potwierdzenia.
 * Subskrypcja powstaje przed wywołaniem, aby wynik doręczony przed odczytem potwierdzenia nie został utracony.
 * Przerwanie wywołania sygnałem kończy oczekiwanie wynikiem błędu.
 */
function awaitingResult(tool: ToolDefinition, sessions: NativeSessions): ToolDefinition {
  return {
    ...tool,
    run: async (input, context) => {
      const session = sessions.for(context);
      const early = new Map<string, DeliveredResult>();
      const waiting = new Map<string, (delivered: DeliveredResult) => void>();
      const unsubscribe = session.subscribe((delivered) => {
        if (!isResult(delivered)) return;
        const resolve = waiting.get(delivered.event.id);
        if (resolve === undefined) early.set(delivered.event.id, delivered);
        else resolve(delivered);
      });
      try {
        const receipt = await tool.run(input, context);
        const data = receipt.data as Receipt | undefined;
        if (data === undefined || !data.accepted || data.id === null) return receipt;
        const id = data.id;
        const delivered = early.get(id) ?? (await waitFor(id, waiting, context.signal));
        if (delivered === undefined) return { view: receipt.view, text: `${tool.name}: the call was cancelled before a result was delivered`, isError: true };
        session.drain();
        return {
          view: delivered.view,
          text: delivered.text,
          ...(delivered.event.data !== undefined ? { data: delivered.event.data } : {}),
          isError: delivered.event.isError,
        };
      } finally {
        unsubscribe();
      }
    },
  };
}

/**
 * Oczekuje na zdarzenie wyniku o podanym identyfikatorze zadania. Przerwanie sygnałem kończy oczekiwanie
 * wartością nieokreśloną i usuwa wpis oczekiwania; doręczenie wyniku usuwa nasłuch przerwania.
 */
function waitFor(id: string, waiting: Map<string, (delivered: DeliveredResult) => void>, signal: AbortSignal): Promise<DeliveredResult | undefined> {
  return new Promise((resolve) => {
    const onAbort = (): void => {
      waiting.delete(id);
      resolve(undefined);
    };
    if (signal.aborted) return onAbort();
    signal.addEventListener("abort", onAbort, { once: true });
    waiting.set(id, (delivered) => {
      signal.removeEventListener("abort", onAbort);
      waiting.delete(id);
      resolve(delivered);
    });
  });
}

/** Buduje rejestr serwera: narzędzia wbudowane, w których narzędzia natywne zwracają wynik zamiast potwierdzenia. */
function buildServeRegistry(env: EnvSource, sessions: NativeSessions): Result<ToolRegistry, string> {
  const built = createBuiltinRegistry(env, sessions);
  if (!built.ok) return err(built.error.message);
  const registry = new ToolRegistry();
  for (const tool of built.value.list()) {
    const registered = registry.register(isNativeTool(tool) ? awaitingResult(tool, sessions) : tool);
    if (!registered.ok) return err(registered.error.message);
  }
  return ok(registry);
}

/**
 * Składa środowisko polecenia `mcp serve` nad rejestrem narzędzi wbudowanych Code CLI. Funkcja tworzy katalog
 * tymczasowy sesji serwera oraz własny zbiór sesji narzędzi natywnych, które zwalnia wywołanie `dispose`.
 * Wersja protokołu pochodzi ze zmiennej `DANACO_CODE_CLI_PROGRAMS_PROTOCOL_VERSION`.
 *
 * @param options Konfiguracja środowiska, katalog roboczy, wersja produktu, wejście i zapis wiersza.
 * @returns Środowisko polecenia z funkcją zwolnienia zasobów albo opis błędu budowy rejestru narzędzi.
 */
function createServeRuntime(options: ServeRuntimeOptions): Result<ServeRuntime, string> {
  const sessions = new NativeSessions();
  const registered = buildServeRegistry(options.env, sessions);
  if (!registered.ok) return err(`mcp serve: ${registered.error}`);
  const protocolVersion = readGroup(PROGRAMS, options.env).PROTOCOL_VERSION;
  const session = { id: randomUUID(), dir: mkdtempSync(join(tmpdir(), "danaco-mcp-serve-")) };
  const runtime: McpAsyncRuntime = {
    serve: {
      options: {
        registry: registered.value,
        createContext: (signal) => createToolContext({ env: options.env, cwd: options.cwd, signal, session, emit: () => undefined }),
        serverInfo: { name: SERVER_NAME, version: options.version },
        protocolVersion,
        supportedVersions: [...new Set([...COMPATIBLE_PROTOCOL_VERSIONS, protocolVersion])],
      },
      io: { input: options.input, write: options.write, ...(options.signal !== undefined ? { signal: options.signal } : {}) },
    },
  };
  const dispose = async (): Promise<void> => {
    await sessions.shutdownAll("mcp serve closed");
    rmSync(session.dir, { recursive: true, force: true });
  };
  return ok({ runtime, dispose });
}

export { createServeRuntime };
export type { ServeRuntime, ServeRuntimeOptions };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
