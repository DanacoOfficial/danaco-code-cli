// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/agents/team.ts
// Responsibility:   moduł obsługuje stan zespołu: odczytuje i rzutuje dokument pliku `zespol.json` na kształt portu stanu zespołu oraz buduje zgodny dokument na potrzeby tworzenia i rozwiązywania zespołu.
// Dependencies:     operacje systemu plików i ścieżek z bibliotek standardowych; definicja i odczyt grupy konfiguracji z modułu config; typy członka i stanu zespołu z modułu agents/shared-types.
// Author:           Danaco Official
// Version:          1.1.0
// License:          see the LICENSE file or https://www.danaco-group.pl

import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { defineGroup, groupNames, readGroup } from "@danaco-code-cli/config/index.ts";
import type { EnvSource, Values } from "@danaco-code-cli/config/index.ts";
import type { TeamMember, TeamState } from "./shared-types.ts";

/** To wersja formatu dokumentu zespołu zapisywanego na dysku. */
const TEAM_VERSION = 1;
/** To nazwa pliku dokumentu zespołu. */
const TEAM_FILE_NAME = "zespol.json";

/** To grupa konfiguracji zespołu: okres parkowania po rozwiązaniu zespołu, okres odpytywania skrzynki, sesja zdalna oraz limit rozsyłania. */
const TEAM = defineGroup("TEAM", {
  TEARDOWN_PARK_MS: { kind: "number", fallback: 30000 },
  INBOX_POLL_MS: { kind: "number", fallback: 700 },
  REMOTE_SESSION: { kind: "boolean", fallback: false },
  BROADCAST_MAX: { kind: "number", fallback: 20 },
});

/** To rozpoznane wartości grupy konfiguracji zespołu. */
type TeamSettings = Values<typeof TEAM.members>;

/**
 * Odczytuje wartości grupy konfiguracji zespołu.
 *
 * @param env Źródło zmiennych konfiguracyjnych.
 * @returns Rozpoznane wartości konfiguracji zespołu.
 */
function readTeamSettings(env: EnvSource): TeamSettings {
  return readGroup(TEAM, env);
}

/**
 * Zwraca nazwy zmiennych grupy konfiguracji zespołu.
 *
 * @returns Lista nazw zmiennych konfiguracji zespołu.
 */
function teamVariableNames(): string[] {
  return groupNames(TEAM);
}

/** To dokument stanu zespołu `zespol.json` z polami odczytywanymi przez narzędzia zespołu. */
interface NativeTeamDoc {
  version: number;
  id?: string;
  name?: string;
  session?: string;
  account?: string;
  state: string;
  task?: string;
  notes?: string;
  budget_usd?: number;
  since?: string;
  stopped_at?: string | null;
  park_until?: number | null;
  cwd?: string;
  work_dir?: string;
  orders?: unknown[];
  cost_usd?: number;
  roles?: Record<string, unknown>;
  updated_at?: string;
  debugger?: { started: Record<string, unknown>; reported: Record<string, unknown> };
}

/** To opis roli wejściowej przy tworzeniu zespołu: etykieta, typ agenta oraz opcjonalny model. */
interface RoleInput {
  label?: string;
  type?: string;
  model?: string;
}

function numberOr(value: unknown, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

function stringOr(value: unknown, fallback: string): string {
  return typeof value === "string" ? value : fallback;
}

/** Sprawdza, czy wartość jest dokumentem zespołu o obsługiwanej wersji i z polem stanu. */
function isNativeTeamDoc(value: unknown): value is NativeTeamDoc {
  if (typeof value !== "object" || value === null) return false;
  const doc = value as Record<string, unknown>;
  return doc["version"] === TEAM_VERSION && typeof doc["state"] === "string";
}

/**
 * Wyprowadza członków zespołu z definicji ról dokumentu.
 *
 * @param roles Mapa definicji ról albo wartość niezdefiniowana.
 * @returns Lista członków zespołu wyprowadzonych z ról.
 */
function roleMembers(roles: Record<string, unknown> | undefined): TeamMember[] {
  if (!roles) return [];
  const members: TeamMember[] = [];
  for (const [key, raw] of Object.entries(roles)) {
    const def = (typeof raw === "object" && raw !== null ? raw : {}) as Record<string, unknown>;
    members.push({ name: key, role: stringOr(def["type"] ?? def["label"], key), state: "idle" });
  }
  return members;
}

/**
 * Wyprowadza członków zespołu ze zleceń dokumentu, to jest z uruchomionych agentów.
 *
 * @param orders Lista zleceń albo wartość niezdefiniowana.
 * @returns Lista członków zespołu wyprowadzonych ze zleceń.
 */
function orderMembers(orders: unknown[] | undefined): TeamMember[] {
  if (!orders) return [];
  const members: TeamMember[] = [];
  for (const raw of orders) {
    if (typeof raw !== "object" || raw === null) continue;
    const order = raw as Record<string, unknown>;
    const role = stringOr(order["rola"] ?? order["role"], "");
    const member: TeamMember = { name: stringOr(order["nazwa"] ?? order["name"], role || "agent"), role, state: stringOr(order["stan"] ?? order["state"], "working") };
    if (typeof order["nr"] === "number") member.agentNumber = order["nr"] as number;
    else if (typeof order["number"] === "number") member.agentNumber = order["number"] as number;
    members.push(member);
  }
  return members;
}

/**
 * Zestawia członków zespołu z ról oraz zleceń dokumentu.
 *
 * @param doc Dokument stanu zespołu.
 * @returns Połączona lista członków zespołu.
 */
function teamMembers(doc: NativeTeamDoc): TeamMember[] {
  return [...roleMembers(doc.roles), ...orderMembers(doc.orders)];
}

/**
 * Rzutuje dokument stanu zespołu na kształt portu stanu zespołu.
 *
 * @param doc Dokument stanu zespołu.
 * @returns Stan zespołu w kształcie portu.
 */
function projectTeamState(doc: NativeTeamDoc): TeamState {
  return {
    version: doc.version,
    name: stringOr(doc.name ?? doc.id ?? doc.session, "team"),
    members: teamMembers(doc),
    budgetUsd: numberOr(doc.budget_usd, 0),
    createdAt: stringOr(doc.since, ""),
  };
}

/**
 * Ustala, czy zespół jest w stanie aktywnym.
 *
 * @param doc Dokument stanu zespołu.
 * @returns Wartość prawdziwa, gdy zespół jest aktywny; w przeciwnym razie wartość fałszywa.
 */
function isActive(doc: NativeTeamDoc): boolean {
  return doc.state === "active";
}

/**
 * Ustala, czy okres parkowania zespołu po rozwiązaniu wygasł i można utworzyć nowy zespół.
 *
 * @param doc Dokument stanu zespołu.
 * @param nowMs Bieżący znacznik czasu w milisekundach.
 * @returns Wartość prawdziwa, gdy okres parkowania wygasł; w przeciwnym razie wartość fałszywa.
 */
function parkExpired(doc: NativeTeamDoc, nowMs: number): boolean {
  if (doc.state !== "stopped") return false;
  const until = doc.park_until;
  return until === null || until === undefined || nowMs >= until;
}

/** Zestaw wejściowy tworzenia zespołu obejmujący nazwę, sesję, konto, katalogi, budżet, zadanie, notatki, role oraz identyfikator. */
interface CreateInput {
  name: string;
  session?: string;
  account?: string;
  cwd?: string;
  workDir?: string;
  budgetUsd: number;
  task?: string;
  notes?: string;
  roles?: Record<string, RoleInput>;
  id: string;
}

/**
 * Buduje dokument stanu zespołu dla nowego zespołu w stanie aktywnym.
 *
 * @param input Zestaw wejściowy tworzenia zespołu.
 * @param nowIso Bieżący znacznik czasu w formacie ISO.
 * @returns Dokument stanu zespołu opisujący nowy zespół.
 */
function buildCreateDoc(input: CreateInput, nowIso: string): NativeTeamDoc {
  const roles: Record<string, unknown> = {};
  for (const [key, def] of Object.entries(input.roles ?? {})) roles[key] = { label: def.label ?? key, type: def.type ?? key, ...(def.model !== undefined ? { model: def.model } : {}) };
  return {
    version: TEAM_VERSION,
    id: input.id,
    name: input.name,
    session: input.session ?? "",
    account: input.account ?? "",
    state: "active",
    task: input.task ?? "",
    notes: input.notes ?? "",
    budget_usd: input.budgetUsd,
    since: nowIso,
    stopped_at: null,
    park_until: null,
    cwd: input.cwd ?? "",
    work_dir: input.workDir ?? "",
    orders: [],
    cost_usd: 0,
    roles,
    updated_at: nowIso,
    debugger: { started: {}, reported: {} },
  };
}

/**
 * Oznacza dokument stanu zespołu jako rozwiązany i ustawia okres parkowania.
 *
 * @param doc Dokument stanu zespołu.
 * @param nowIso Bieżący znacznik czasu w formacie ISO.
 * @param nowMs Bieżący znacznik czasu w milisekundach.
 * @param parkMs Okres parkowania w milisekundach.
 * @returns Zaktualizowany dokument stanu zespołu w stanie rozwiązanym.
 */
function teardownDoc(doc: NativeTeamDoc, nowIso: string, nowMs: number, parkMs: number): NativeTeamDoc {
  return { ...doc, state: "stopped", stopped_at: nowIso, park_until: nowMs + parkMs, updated_at: nowIso };
}

/**
 * Buduje ścieżkę pliku stanu zespołu w katalogu sesji.
 *
 * @param sessionDir Katalog sesji.
 * @returns Ścieżka pliku stanu zespołu.
 */
function teamFilePath(sessionDir: string): string {
  return join(sessionDir, TEAM_FILE_NAME);
}

/** To port wejścia-wyjścia pliku zespołu udostępniający odczyt, zapis oraz sprawdzenie istnienia pliku. */
interface TeamIo {
  readText(path: string): string | null;
  writeText(path: string, content: string): void;
  exists(path: string): boolean;
}

/**
 * Tworzy port wejścia-wyjścia pliku zespołu oparty na systemie plików.
 *
 * @returns Port wejścia-wyjścia pliku zespołu wykonujący operacje na systemie plików.
 */
function nodeTeamIo(): TeamIo {
  return {
    readText(path: string): string | null {
      try {
        return readFileSync(path, "utf8");
      } catch {
        return null;
      }
    },
    writeText(path: string, content: string): void {
      mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
      const temporary = path + "." + String(process.pid) + ".new";
      writeFileSync(temporary, content, { encoding: "utf8", mode: 0o600 });
      renameSync(temporary, path);
    },
    exists(path: string): boolean {
      return existsSync(path);
    },
  };
}

/** To magazyn stanu zespołu operujący na pliku `zespol.json` za pośrednictwem portu wejścia-wyjścia. */
class TeamStore {
  readonly #io: TeamIo;

  constructor(io: TeamIo) {
    this.#io = io;
  }

  /**
   * Odczytuje i rozkłada dokument stanu zespołu z pliku.
   *
   * @param path Ścieżka pliku stanu zespołu.
   * @returns Dokument stanu zespołu albo wartość null, gdy pliku nie ma lub jest nieprawidłowy.
   */
  readDoc(path: string): NativeTeamDoc | null {
    const text = this.#io.readText(path);
    if (text === null) return null;
    try {
      const parsed = JSON.parse(text) as unknown;
      return isNativeTeamDoc(parsed) ? parsed : null;
    } catch {
      return null;
    }
  }

  /**
   * Odczytuje stan zespołu z pliku i rzutuje go na kształt portu stanu zespołu.
   *
   * @param path Ścieżka pliku stanu zespołu.
   * @returns Stan zespołu albo wartość null, gdy pliku nie ma lub jest nieprawidłowy.
   */
  read(path: string): TeamState | null {
    const doc = this.readDoc(path);
    return doc === null ? null : projectTeamState(doc);
  }

  /**
   * Zapisuje dokument stanu zespołu do pliku.
   *
   * @param path Ścieżka pliku stanu zespołu.
   * @param doc Dokument stanu zespołu do zapisania.
   * @remarks Metoda zapisuje plik za pośrednictwem portu wejścia-wyjścia.
   */
  writeDoc(path: string, doc: NativeTeamDoc): void {
    this.#io.writeText(path, JSON.stringify(doc, null, 2));
  }
}

export {
  TEAM,
  TEAM_VERSION,
  TEAM_FILE_NAME,
  readTeamSettings,
  teamVariableNames,
  isNativeTeamDoc,
  projectTeamState,
  teamMembers,
  roleMembers,
  orderMembers,
  isActive,
  parkExpired,
  buildCreateDoc,
  teardownDoc,
  teamFilePath,
  nodeTeamIo,
  TeamStore,
};
export type { NativeTeamDoc, RoleInput, CreateInput, TeamSettings, TeamIo };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
