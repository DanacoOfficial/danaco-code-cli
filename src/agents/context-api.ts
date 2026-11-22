// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// Danaco Code — moduł agents/context-api.
//
// Odpowiedzialność: moduł udostępnia programową orkiestrację kontekstów agentów: tworzenie,
// zwalnianie oraz wyliczanie kontekstów nad portem uruchamiającym agentów, wraz z uchwytem
// dostarczającym stan, podgląd końca dziennika, wynik oraz kanał przekazywania wiadomości.
//
// Zależności: typy orkiestracji kontekstów z modułu agents/shared-types; typy AgentId oraz
// AgentSpec z modułu agents/types.
//
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Holding Group Sp. z o.o.

import type { AgentCompletion, AgentLauncher, AgentToolInput, ContextApi, ContextHandle } from "./shared-types.ts";
import type { AgentId, AgentSpec } from "./types.ts";

/** Stan uchwytu kontekstu agenta. */
type ContextStatus = ContextHandle["status"];

/**
 * Czytnik stanu kontekstu dostarczający informacje, których port uruchamiający agentów sam nie
 * udostępnia: bieżący stan, podgląd końca dziennika, wynik, przekazanie wiadomości oraz zwolnienie.
 */
interface ContextReader {
  status(agentId: AgentId): ContextStatus;
  tail(agentId: AgentId, lines: number): Promise<string>;
  result(agentId: AgentId): Promise<AgentCompletion>;
  deliver(agentId: AgentId, text: string): Promise<void>;
  release(agentId: AgentId): Promise<void>;
}

/** Wpis ewidencji kontekstu: nazwa, identyfikator agenta, numer oraz znacznik zwolnienia. */
interface ContextEntry {
  name: string;
  agentId: AgentId;
  number: number;
  released: boolean;
}

/**
 * Buduje specyfikację agenta na podstawie roli i treści początkowej, wybierając tryb uruchomienia.
 *
 * @param role Nazwa roli przypisanej agentowi.
 * @param prompt Początkowa treść przekazywana agentowi.
 * @param fork Wartość prawdziwa wybiera tryb kopii sesji; w przeciwnym razie tryb zagnieżdżony.
 * @returns Specyfikacja agenta z dziedziczonym modelem i trybem izolacji dziedziczonym po rodzicu.
 */
function specFromRole(role: string, prompt: string, fork: boolean): AgentSpec {
  return { role, modelCode: "inherit", launchMode: fork ? "fork" : "nested", isolation: "inherit", source: "built-in", prompt };
}

/**
 * Buduje zestaw wejściowy narzędzia agenta dla uruchomienia w tle.
 *
 * @param prompt Początkowa treść przekazywana agentowi.
 * @param fork Wartość prawdziwa wybiera uruchomienie jako kopię sesji.
 * @returns Zestaw wejściowy narzędzia agenta z trybem pracy w tle i kanałem wejścia-wyjścia stdio.
 */
function inputFor(prompt: string, fork: boolean): AgentToolInput {
  return { prompt, runMode: "background", fork, isolation: "stdio" };
}

/**
 * Tworzy interfejs orkiestracji kontekstów nad portem uruchamiającym agentów oraz czytnikiem stanu.
 *
 * @param launcher Port uruchamiający agentów w tle.
 * @param reader Czytnik stanu kontekstu dostarczający informacje spoza portu uruchamiającego.
 * @param options Opcje interfejsu; pole defaultRole wyznacza rolę domyślną nowych kontekstów.
 * @returns Interfejs orkiestracji z operacjami tworzenia, zwalniania oraz wyliczania kontekstów.
 * @remarks Operacja tworzenia kontekstu zgłasza błąd, gdy kontekst o danej nazwie już istnieje,
 *   a operacja zwalniania zgłasza błąd dla nieznanej nazwy.
 */
function createContextApi(launcher: AgentLauncher, reader: ContextReader, options: { defaultRole?: string } = {}): ContextApi {
  const entries = new Map<string, ContextEntry>();
  const defaultRole = options.defaultRole ?? "executor";

  function handleOf(entry: ContextEntry): ContextHandle {
    return {
      name: entry.name,
      status: entry.released ? "released" : reader.status(entry.agentId),
      tail: (lines: number) => reader.tail(entry.agentId, lines),
      result: () => reader.result(entry.agentId),
      log: (text: string) => reader.deliver(entry.agentId, text),
    };
  }

  return {
    async spawnContext(spawn): Promise<ContextHandle> {
      if (entries.has(spawn.name)) throw new Error("context " + spawn.name + " already exists");
      const fork = spawn.fork === true;
      const spec = specFromRole(spawn.role || defaultRole, spawn.initialPrompt, fork);
      const launched = await launcher.launchBackground(spec, inputFor(spawn.initialPrompt, fork));
      const entry: ContextEntry = { name: spawn.name, agentId: launched.agentId, number: launched.number, released: false };
      entries.set(spawn.name, entry);
      return handleOf(entry);
    },
    async releaseContext(name): Promise<void> {
      const entry = entries.get(name);
      if (entry === undefined) throw new Error("no context named " + name);
      if (!entry.released) {
        await reader.release(entry.agentId);
        entry.released = true;
      }
    },
    async listContexts(): Promise<ContextHandle[]> {
      return [...entries.values()].map((entry) => handleOf(entry));
    },
  };
}

export { createContextApi, specFromRole, inputFor };
export type { ContextReader, ContextEntry, ContextStatus };

// Copyright (c) 2026 Danaco Holding Group Sp. z o.o. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe; wykorzystanie i redystrybucja wyłącznie na podstawie odrębnej licencji.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
