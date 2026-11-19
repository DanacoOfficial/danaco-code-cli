// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Zakresy i zatwierdzanie serwerów MCP z projektowego .mcp.json: listy włączeń i wyłączeń,
// automatyczne zatwierdzenie całego projektu oraz trwały magazyn decyzji per katalog projektu.
// Serwer projektu bez zatwierdzenia nie jest ładowany, a rozstrzyganie przy wątpliwości idzie na NIE.

import { mkdirSync } from "node:fs";
import { readFileSync } from "node:fs";
import { dirname } from "node:path";
import { homedir } from "node:os";
import { err, ok, writeFileAtomicSync } from "../shared/index.ts";
import type { Result } from "../shared/index.ts";
import type { EnvSource } from "../config/index.ts";
import { readProgramsMcp } from "./mcp-keys.ts";

type ApprovalState = "approved" | "rejected" | "pending" | "disabled";

interface ScopeSettings {
  enabledJsonServers: string[];
  disabledJsonServers: string[];
  enableAllProject: boolean;
}

interface ApprovalSnapshot {
  approved: ReadonlySet<string>;
  rejected: ReadonlySet<string>;
}

interface ApprovalStore {
  snapshot(projectDir: string): ApprovalSnapshot;
  approve(projectDir: string, name: string): Result<void, string>;
  reject(projectDir: string, name: string): Result<void, string>;
  resetProject(projectDir: string): Result<void, string>;
}

interface ProjectApprovals {
  approved: string[];
  rejected: string[];
}

type ApprovalData = Record<string, ProjectApprovals>;

/** Odczytuje ustawienia zakresów serwerów projektu z grupy PROGRAMS. */
function readScopeSettings(env: EnvSource): ScopeSettings {
  const values = readProgramsMcp(env);
  return {
    enabledJsonServers: values.ENABLED_JSON_SERVERS,
    disabledJsonServers: values.DISABLED_JSON_SERVERS,
    enableAllProject: values.ENABLE_ALL_PROJECT,
  };
}

function entryFor(data: ApprovalData, dir: string): ProjectApprovals {
  const current = data[dir];
  return current ?? { approved: [], rejected: [] };
}

function without(list: string[], name: string): string[] {
  return list.filter((item) => item !== name);
}

function withUnique(list: string[], name: string): string[] {
  return list.includes(name) ? list : [...list, name];
}

class BaseApprovalStore implements ApprovalStore {
  readonly #data: ApprovalData;
  readonly #persist: (data: ApprovalData) => Result<void, string>;

  constructor(data: ApprovalData, persist: (data: ApprovalData) => Result<void, string>) {
    this.#data = data;
    this.#persist = persist;
  }

  snapshot(projectDir: string): ApprovalSnapshot {
    const entry = entryFor(this.#data, projectDir);
    return { approved: new Set(entry.approved), rejected: new Set(entry.rejected) };
  }

  approve(projectDir: string, name: string): Result<void, string> {
    const entry = entryFor(this.#data, projectDir);
    this.#data[projectDir] = { approved: withUnique(entry.approved, name), rejected: without(entry.rejected, name) };
    return this.#persist(this.#data);
  }

  reject(projectDir: string, name: string): Result<void, string> {
    const entry = entryFor(this.#data, projectDir);
    this.#data[projectDir] = { approved: without(entry.approved, name), rejected: withUnique(entry.rejected, name) };
    return this.#persist(this.#data);
  }

  resetProject(projectDir: string): Result<void, string> {
    delete this.#data[projectDir];
    return this.#persist(this.#data);
  }
}

/** Magazyn zatwierdzeń tylko w pamięci; używany w testach i gdy trwałość nie jest potrzebna. */
function memoryApprovalStore(initial: ApprovalData = {}): ApprovalStore {
  return new BaseApprovalStore(structuredClone(initial), () => ok(undefined));
}

function loadApprovalData(path: string): ApprovalData {
  let text: string;
  try {
    text = readFileSync(path, "utf8");
  } catch {
    return {};
  }
  try {
    const parsed: unknown = JSON.parse(text);
    return typeof parsed === "object" && parsed !== null ? (parsed as ApprovalData) : {};
  } catch {
    return {};
  }
}

/** Magazyn zatwierdzeń utrwalany w pliku JSON z prawami 0600; katalog tworzony przy zapisie. */
function fileApprovalStore(path: string): ApprovalStore {
  const persist = (data: ApprovalData): Result<void, string> => {
    try {
      mkdirSync(dirname(path), { recursive: true });
      writeFileAtomicSync(path, JSON.stringify(data, null, 2), { mode: 0o600 });
      return ok(undefined);
    } catch (error) {
      return err(error instanceof Error ? error.message : String(error));
    }
  };
  return new BaseApprovalStore(loadApprovalData(path), persist);
}

function expandHome(path: string, home: string): string {
  return path === "~" || path.startsWith("~/") ? home + path.slice(1) : path;
}

/** Ścieżka magazynu zatwierdzeń z klucza APPROVALS_STORE z rozwinięciem `~`. */
function approvalStorePath(env: EnvSource, home: string = homedir()): string {
  return expandHome(readProgramsMcp(env).APPROVALS_STORE, home);
}

/** Otwiera plikowy magazyn zatwierdzeń dla bieżącego środowiska. */
function openApprovalStore(env: EnvSource, home: string = homedir()): ApprovalStore {
  return fileApprovalStore(approvalStorePath(env, home));
}

/**
 * Stan zatwierdzenia serwera projektu: wyłączony ma pierwszeństwo, potem jawne odrzucenie, potem
 * źródła zatwierdzające (cały projekt, lista włączeń, magazyn), a brak decyzji daje oczekiwanie.
 */
function projectApproval(name: string, settings: ScopeSettings, approvals: ApprovalSnapshot): ApprovalState {
  if (settings.disabledJsonServers.includes(name)) return "disabled";
  if (approvals.rejected.has(name)) return "rejected";
  if (settings.enableAllProject || settings.enabledJsonServers.includes(name) || approvals.approved.has(name))
    return "approved";
  return "pending";
}

export {
  approvalStorePath,
  expandHome,
  fileApprovalStore,
  memoryApprovalStore,
  openApprovalStore,
  projectApproval,
  readScopeSettings,
};
export type { ApprovalSnapshot, ApprovalState, ApprovalStore, ScopeSettings };
