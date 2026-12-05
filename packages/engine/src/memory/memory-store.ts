// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/memory/memory-store.ts
// Responsibility:   Moduł memory-store.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0
// License:          see the LICENSE file or https://www.danaco-group.pl

/**
 * Moduł: memory/memory-store — zdarzeniowy magazyn wpisów pamięci.
 *
 * Odpowiedzialność: moduł definiuje magazyn stanu wpisów pamięci sesji, projektu i użytkownika
 * z komendami dodania, edycji, usunięcia, przypięcia, zmiany trybu, przełączenia pamięci
 * automatycznej, wyciągu automatycznego oraz czyszczenia. Magazyn obsługuje tryby pamięci
 * włączoną, wyłączoną i wstrzymaną, wyprowadza model widoku ze statystykami oraz kontroluje
 * niezmienniki stanu.
 *
 * Zależności: moduł korzysta z typów i funkcji sektora rdzenia produktu, z typu wyniku modułu
 * współdzielonego oraz z typów wpisów modułów `memory-file` i `keys` tego sektora.
 *
 * Autor: Danaco Official — Danaco Agent.
 * Wersja: 1.1.0.
 * Licencja: oprogramowanie własnościowe Danaco; wszelkie prawa zastrzeżone.
 */

import { err, ok } from "@danaco-code-cli/shared/index.ts";
import type { Result } from "@danaco-code-cli/shared/index.ts";
import type { ContentBlob, CoreConfig, EnvelopedEvent, HealthReport, StateStore, StoreCommand, StoreEvent, ViewModel } from "../core/index.ts";
import { HEALTH_OK, violations } from "../core/index.ts";
import type { MemoryType } from "./memory-file.ts";
import { MEMORY_TYPES } from "./memory-file.ts";
import type { MemoryConfig } from "./keys.ts";

/** To zakresy: projekt (katalog roboczy), użytkownik (między projektami) i sesja (ulotny). */
type MemoryScope = "project" | "user" | "session";

/**
 * To zbiór dopuszczalnych zakresów wpisów pamięci.
 */
const MEMORY_SCOPES: readonly MemoryScope[] = ["project", "user", "session"];

/** Przypięcie chroni wpis przed czyszczeniem. */
interface MemoryEntry {
  readonly id: string;
  readonly scope: MemoryScope;
  readonly kind: MemoryType;
  readonly text: string;
  readonly tags: readonly string[];
  readonly source: "operator" | "model" | "auto";
  readonly pinned: boolean;
  readonly createdSeq: number;
  readonly updatedSeq: number;
}

/**
 * To tryb pamięci: włączona, wyłączona albo wstrzymana.
 */
type MemoryMode = "on" | "off" | "paused";

/** To przyczyny przeładowania instrukcji po zmianie trybu pamięci automatycznej. */
type MemoryModeReason = "auto_memory_off" | "auto_memory_back_on" | "memory_paused" | "memory_resumed";

/** Pole `autoEnabled` jest przełącznikiem pamięci automatycznej w ramach bieżącej sesji. */
interface MemoryState {
  readonly entries: readonly MemoryEntry[];
  readonly mode: MemoryMode;
  readonly autoEnabled: boolean;
  readonly restoredMode: MemoryMode | undefined;
  readonly autoExtractions: number;
  readonly pinMax: number;
  readonly entryMaxChars: number;
}

/**
 * To zdarzenia magazynu pamięci: dodanie, edycja, usunięcie i przypięcie wpisu, zmiana trybu,
 * zmiana przełącznika pamięci automatycznej, wyciąg wpisów oraz wyczyszczenie pamięci.
 */
type MemoryEvent =
  | (StoreEvent<Omit<MemoryEntry, "createdSeq" | "updatedSeq">> & { type: "memory.entry.added" })
  | (StoreEvent<{ id: string; text?: string; tags?: readonly string[]; kind?: MemoryType }> & { type: "memory.entry.edited" })
  | (StoreEvent<{ id: string }> & { type: "memory.entry.removed" })
  | (StoreEvent<{ id: string; pinned: boolean }> & { type: "memory.entry.pinned" })
  | (StoreEvent<{ mode: MemoryMode; restored: boolean; reason?: MemoryModeReason }> & { type: "memory.mode.changed" })
  | (StoreEvent<{ enabled: boolean }> & { type: "memory.auto.changed" })
  | (StoreEvent<{ added: number; written: number; durationMs: number }> & { type: "memory.auto.extracted" })
  | (StoreEvent<{ scope: MemoryScope | "all" }> & { type: "memory.cleared" });

/**
 * To komendy magazynu pamięci odpowiadające zdarzeniom magazynu: dodanie, edycja, usunięcie
 * i przypięcie wpisu, ustawienie trybu, ustawienie pamięci automatycznej, wyciąg wpisów
 * oraz wyczyszczenie pamięci.
 */
type MemoryCommand =
  | (StoreCommand<Omit<MemoryEntry, "createdSeq" | "updatedSeq" | "pinned"> & { pinned?: boolean }> & { type: "memory.add" })
  | (StoreCommand<{ id: string; text?: string; tags?: readonly string[]; kind?: MemoryType }> & { type: "memory.edit" })
  | (StoreCommand<{ id: string }> & { type: "memory.remove" })
  | (StoreCommand<{ id: string; pinned: boolean }> & { type: "memory.pin" })
  | (StoreCommand<{ mode: MemoryMode; restored?: boolean; reason?: MemoryModeReason }> & { type: "memory.setMode" })
  | (StoreCommand<{ enabled: boolean }> & { type: "memory.setAuto" })
  | (StoreCommand<{ entries: readonly Omit<MemoryEntry, "createdSeq" | "updatedSeq" | "pinned" | "source">[]; written?: number; durationMs?: number }> & { type: "memory.autoExtract" })
  | (StoreCommand<{ scope: MemoryScope | "all" }> & { type: "memory.clear" });

/**
 * To widok modelu pamięci: tryb, przełącznik pamięci automatycznej, liczby wpisów ogółem,
 * przypiętych oraz według zakresu i rodzaju, a także lista wpisów.
 */
interface MemoryView extends ViewModel {
  readonly kind: "memory";
  readonly mode: MemoryMode;
  readonly autoEnabled: boolean;
  readonly total: number;
  readonly pinned: number;
  readonly byScope: Readonly<Record<MemoryScope, number>>;
  readonly byKind: Readonly<Record<MemoryType, number>>;
  readonly entries: readonly MemoryEntry[];
  readonly autoExtractions: number;
}

/**
 * Sprawdza poprawność wpisu pamięci: niepusty identyfikator, niepusta treść w granicach limitu,
 * dopuszczalny zakres oraz dopuszczalny rodzaj.
 *
 * @param entry Wpis do sprawdzenia.
 * @param state Stan pamięci z limitem długości wpisu.
 * @returns Błąd opisujący naruszenie albo undefined, gdy wpis jest poprawny.
 */
function validateEntry(entry: { id: string; scope: MemoryScope; kind: MemoryType; text: string }, state: MemoryState): Error | undefined {
  if (entry.id === "") return new Error("memory entry id must not be empty");
  if (entry.text.trim() === "") return new Error("memory entry text must not be empty");
  if (entry.text.length > state.entryMaxChars) return new Error(`memory entry exceeds ${state.entryMaxChars} characters`);
  if (!MEMORY_SCOPES.includes(entry.scope)) return new Error("memory scope must be project, user or session");
  if (!MEMORY_TYPES.includes(entry.kind)) return new Error(`memory kind must be one of ${MEMORY_TYPES.join(", ")}`);
  return undefined;
}

/**
 * Ustala, czy stan pamięci przyjmuje zapisy; zapisy są przyjmowane wyłącznie w trybie włączonym.
 *
 * @param state Stan pamięci.
 * @returns Wartość true, gdy tryb pamięci jest włączony.
 */
function writable(state: MemoryState): boolean {
  return state.mode === "on";
}

/**
 * Pamięć wyłączona albo wstrzymana odrzuca zapisy komendami bez zdarzeń. Wyciąg automatyczny
 * pomija wpisy o znanych lub powtórzonych identyfikatorach, a czyszczenie nie usuwa wpisów
 * przypiętych.
 */
function createMemoryStore(memory: MemoryConfig): StateStore<MemoryState, MemoryEvent, MemoryCommand, MemoryView> {
  return {
  id: "memory",
  schemaVersion: 1,

  init(config: CoreConfig): MemoryState {
    return { entries: [], mode: memory.autoEnabled ? "on" : "off", autoEnabled: memory.autoEnabled, restoredMode: undefined, autoExtractions: 0, pinMax: config.contextPinMax, entryMaxChars: memory.entryMaxBytes };
  },

  reduce(state: MemoryState, event: EnvelopedEvent): MemoryState {
    switch (event.type) {
      case "memory.entry.added": {
        const payload = event.payload as Omit<MemoryEntry, "createdSeq" | "updatedSeq">;
        if (state.entries.some((entry) => entry.id === payload.id)) return state;
        return { ...state, entries: [...state.entries, { ...payload, createdSeq: event.seq, updatedSeq: event.seq }] };
      }
      case "memory.entry.edited": {
        const payload = event.payload as { id: string; text?: string; tags?: readonly string[]; kind?: MemoryType };
        return { ...state, entries: state.entries.map((entry) => (entry.id !== payload.id ? entry : { ...entry, ...(payload.text !== undefined && { text: payload.text }), ...(payload.tags !== undefined && { tags: payload.tags }), ...(payload.kind !== undefined && { kind: payload.kind }), updatedSeq: event.seq })) };
      }
      case "memory.entry.removed":
        return { ...state, entries: state.entries.filter((entry) => entry.id !== (event.payload as { id: string }).id) };
      case "memory.entry.pinned": {
        const payload = event.payload as { id: string; pinned: boolean };
        return { ...state, entries: state.entries.map((entry) => (entry.id === payload.id ? { ...entry, pinned: payload.pinned } : entry)) };
      }
      case "memory.mode.changed": {
        const payload = event.payload as { mode: MemoryMode; restored: boolean };
        return { ...state, mode: payload.mode, restoredMode: payload.restored ? payload.mode : state.restoredMode };
      }
      case "memory.auto.changed":
        return { ...state, autoEnabled: (event.payload as { enabled: boolean }).enabled };
      case "memory.auto.extracted":
        return { ...state, autoExtractions: state.autoExtractions + 1 };
      case "memory.cleared": {
        const scope = (event.payload as { scope: MemoryScope | "all" }).scope;
        return { ...state, entries: state.entries.filter((entry) => entry.pinned || (scope !== "all" && entry.scope !== scope)) };
      }
      default:
        return state;
    }
  },

  apply(state: MemoryState, command: MemoryCommand): Result<readonly MemoryEvent[], Error> {
    switch (command.type) {
      case "memory.add": {
        if (!writable(state)) return err(new Error(`memory is ${state.mode}; writes are rejected`));
        const invalid = validateEntry(command.payload, state);
        if (invalid) return err(invalid);
        if (state.entries.some((entry) => entry.id === command.payload.id)) return err(new Error(`memory entry already exists: ${command.payload.id}`));
        if (command.payload.pinned && state.entries.filter((entry) => entry.pinned).length >= state.pinMax) return err(new Error(`pin limit reached (${state.pinMax})`));
        const { pinned, ...rest } = command.payload;
        return ok([{ type: "memory.entry.added", payload: { ...rest, pinned: pinned ?? false } }]);
      }
      case "memory.edit": {
        if (!writable(state)) return err(new Error(`memory is ${state.mode}; writes are rejected`));
        const target = state.entries.find((entry) => entry.id === command.payload.id);
        if (!target) return err(new Error(`unknown memory entry: ${command.payload.id}`));
        if (command.payload.text !== undefined) {
          const invalid = validateEntry({ ...target, text: command.payload.text }, state);
          if (invalid) return err(invalid);
        }
        if (command.payload.kind !== undefined && !MEMORY_TYPES.includes(command.payload.kind)) return err(new Error("memory kind is invalid"));
        return ok([{ type: "memory.entry.edited", payload: command.payload }]);
      }
      case "memory.remove":
        if (!state.entries.some((entry) => entry.id === command.payload.id)) return err(new Error(`unknown memory entry: ${command.payload.id}`));
        return ok([{ type: "memory.entry.removed", payload: command.payload }]);
      case "memory.pin": {
        const target = state.entries.find((entry) => entry.id === command.payload.id);
        if (!target) return err(new Error(`unknown memory entry: ${command.payload.id}`));
        if (command.payload.pinned && !target.pinned && state.entries.filter((entry) => entry.pinned).length >= state.pinMax) return err(new Error(`pin limit reached (${state.pinMax})`));
        return ok([{ type: "memory.entry.pinned", payload: command.payload }]);
      }
      case "memory.setMode":
        if (!["on", "off", "paused"].includes(command.payload.mode)) return err(new Error("memory mode must be on, off or paused"));
        return ok([{ type: "memory.mode.changed", payload: { mode: command.payload.mode, restored: command.payload.restored ?? false, ...(command.payload.reason !== undefined && { reason: command.payload.reason }) } }]);
      case "memory.setAuto":
        return ok([{ type: "memory.auto.changed", payload: { enabled: command.payload.enabled } }]);
      case "memory.autoExtract": {
        if (!writable(state) || !state.autoEnabled) return err(new Error("automatic memory is not active"));
        const known = new Set(state.entries.map((entry) => entry.id));
        const fresh = command.payload.entries.filter((entry) => {
          if (known.has(entry.id) || validateEntry(entry, state) !== undefined) return false;
          known.add(entry.id);
          return true;
        });
        const events: MemoryEvent[] = fresh.map((entry) => ({ type: "memory.entry.added", payload: { ...entry, source: "auto", pinned: false } }));
        events.push({ type: "memory.auto.extracted", payload: { added: fresh.length, written: command.payload.written ?? fresh.length, durationMs: command.payload.durationMs ?? 0 } });
        return ok(events);
      }
      case "memory.clear":
        return ok([{ type: "memory.cleared", payload: command.payload }]);
    }
  },

  selectView(state: MemoryState, _config: CoreConfig, seq: number): MemoryView {
    const byScope: Record<MemoryScope, number> = { project: 0, user: 0, session: 0 };
    const byKind: Record<MemoryType, number> = { user: 0, feedback: 0, project: 0, reference: 0 };
    let pinned = 0;
    for (const entry of state.entries) {
      byScope[entry.scope]++;
      byKind[entry.kind]++;
      if (entry.pinned) pinned++;
    }
    return { kind: "memory", title: "Memory", updatedSeq: seq, mode: state.mode, autoEnabled: state.autoEnabled, total: state.entries.length, pinned, byScope, byKind, entries: state.entries, autoExtractions: state.autoExtractions };
  },

  snapshot(state: MemoryState): ContentBlob {
    return { schemaVersion: 1, data: state };
  },

  restore(blob: ContentBlob): MemoryState {
    return blob.data as MemoryState;
  },

  invariants(state: MemoryState) {
    const list: string[] = [];
    const ids = new Set<string>();
    for (const entry of state.entries) {
      if (ids.has(entry.id)) list.push(`duplicate memory entry id ${entry.id}`);
      ids.add(entry.id);
      if (entry.updatedSeq < entry.createdSeq) list.push(`entry ${entry.id} updated before it was created`);
    }
    if (state.entries.filter((entry) => entry.pinned).length > state.pinMax) list.push("pinned entries exceed the pin limit");
    return violations(list);
  },

  healthProbe(state: MemoryState): HealthReport {
    if (state.mode === "off") return { level: "degraded", details: ["memory is switched off for this session"] };
    return HEALTH_OK;
  },
};
}

export { createMemoryStore, MEMORY_SCOPES, validateEntry, writable };
export type { MemoryScope, MemoryEntry, MemoryMode, MemoryModeReason, MemoryState, MemoryEvent, MemoryCommand, MemoryView };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
