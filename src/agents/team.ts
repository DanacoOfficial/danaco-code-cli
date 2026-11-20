// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Stan zespołu: odczyt i projekcja natywnego pliku `zespol.json` hooka /team do kształtu portu
// TeamState oraz budowa zgodnego dokumentu dla narzędzi TeamCreate i TeamTeardown.

import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { defineGroup, groupNames, readGroup } from "../config/index.ts";
import type { EnvSource, Values } from "../config/index.ts";
import type { TeamMember, TeamState } from "./shared-types.ts";

const TEAM_VERSION = 1;
const TEAM_FILE_NAME = "zespol.json";

/** Grupa zmiennych TEAM: okres parkowania po rozwiązaniu zespołu, okres odpytywania skrzynki, sesja zdalna i limit rozsyłania. */
const TEAM = defineGroup("TEAM", {
  TEARDOWN_PARK_MS: { kind: "number", fallback: 30000 },
  INBOX_POLL_MS: { kind: "number", fallback: 700 },
  REMOTE_SESSION: { kind: "boolean", fallback: false },
  BROADCAST_MAX: { kind: "number", fallback: 20 },
});

type TeamSettings = Values<typeof TEAM.members>;

function readTeamSettings(env: EnvSource): TeamSettings {
  return readGroup(TEAM, env);
}

function teamVariableNames(): string[] {
  return groupNames(TEAM);
}

/** Natywny dokument `zespol.json` z hooka /team; pola czytane przez narzędzia zespołu. */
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

/** Deskryptor roli wejściowej TeamCreate: etykieta i typ agenta. */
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

function isNativeTeamDoc(value: unknown): value is NativeTeamDoc {
  if (typeof value !== "object" || value === null) return false;
  const doc = value as Record<string, unknown>;
  return doc["version"] === TEAM_VERSION && typeof doc["state"] === "string";
}

/** Członkowie wyprowadzeni z definicji ról dokumentu. */
function roleMembers(roles: Record<string, unknown> | undefined): TeamMember[] {
  if (!roles) return [];
  const members: TeamMember[] = [];
  for (const [key, raw] of Object.entries(roles)) {
    const def = (typeof raw === "object" && raw !== null ? raw : {}) as Record<string, unknown>;
    members.push({ name: key, role: stringOr(def["type"] ?? def["label"], key), state: "idle" });
  }
  return members;
}

/** Członkowie wyprowadzeni ze zleceń (uruchomionych agentów) dokumentu. */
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

function teamMembers(doc: NativeTeamDoc): TeamMember[] {
  return [...roleMembers(doc.roles), ...orderMembers(doc.orders)];
}

/** Projekcja natywnego dokumentu na kształt portu TeamState. */
function projectTeamState(doc: NativeTeamDoc): TeamState {
  return {
    version: doc.version,
    name: stringOr(doc.name ?? doc.id ?? doc.session, "team"),
    members: teamMembers(doc),
    budgetUsd: numberOr(doc.budget_usd, 0),
    createdAt: stringOr(doc.since, ""),
  };
}

function isActive(doc: NativeTeamDoc): boolean {
  return doc.state === "active";
}

/** Czy zespół w parkingu po rozwiązaniu już wygasł i można utworzyć nowy. */
function parkExpired(doc: NativeTeamDoc, nowMs: number): boolean {
  if (doc.state !== "stopped") return false;
  const until = doc.park_until;
  return until === null || until === undefined || nowMs >= until;
}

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

/** Buduje dokument zgodny z hookiem /team dla nowego zespołu (stan aktywny). */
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

/** Oznacza dokument jako rozwiązany z okresem parkowania. */
function teardownDoc(doc: NativeTeamDoc, nowIso: string, nowMs: number, parkMs: number): NativeTeamDoc {
  return { ...doc, state: "stopped", stopped_at: nowIso, park_until: nowMs + parkMs, updated_at: nowIso };
}

function teamFilePath(sessionDir: string): string {
  return join(sessionDir, TEAM_FILE_NAME);
}

/** Wejście–wyjście pliku zespołu; wstrzykiwane, aby test nie dotykał dysku. */
interface TeamIo {
  readText(path: string): string | null;
  writeText(path: string, content: string): void;
  exists(path: string): boolean;
}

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

/** Magazyn stanu zespołu nad plikiem `zespol.json`. */
class TeamStore {
  readonly #io: TeamIo;

  constructor(io: TeamIo) {
    this.#io = io;
  }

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

  read(path: string): TeamState | null {
    const doc = this.readDoc(path);
    return doc === null ? null : projectTeamState(doc);
  }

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
