// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł stanu podsystemu shell. Odpowiada za środowisko wykonawcze jednej sesji (menedżer zadań
// i pula powłok) współdzielone między wywołaniami narzędzi oraz za środowisko procesów potomnych
// i zapamiętany katalog powłoki.

import fs from "node:fs";
import path from "node:path";
import type { EnvSource } from "../../config/index.ts";
import type { ToolContext } from "../tool.ts";
import { commandEnvironment, isProtected } from "./guard.ts";
import type { Job } from "./job.ts";
import { JobManager } from "./manager.ts";
import { SessionPool } from "./session.ts";
import { jobsDirectory, readShellSettings, temporaryDirectory } from "./settings.ts";
import type { ShellSettings } from "./settings.ts";

// --- Środowisko wykonawcze sesji ---
/** Menedżer zadań i pula powłok jednej sesji wraz z ustawieniami odczytanymi przy wywołaniu. */
interface ShellRuntime {
  settings: ShellSettings;
  manager: JobManager;
  pool: SessionPool;
  env: EnvSource;
  sessionId: string;
  finished: Job[];
}

/** Rejestr środowisk: klucz to identyfikator sesji i katalog zadań. */
const RUNTIMES = new Map<string, ShellRuntime>();

/**
 * Środowisko wykonawcze dla kontekstu wywołania: tworzone raz na sesję i katalog zadań (wtedy
 * też sprzątanie po `JOBS_KEEP_DAYS`); ustawienia i środowisko z kontekstu odświeżane przy
 * każdym wywołaniu.
 */
function runtimeFor(context: ToolContext): ShellRuntime {
  const env = context.env;
  const settings = readShellSettings(env);
  const directory = jobsDirectory(settings, env);
  const key = context.session.id + "|" + directory;
  let runtime = RUNTIMES.get(key);
  if (runtime === undefined) {
    const finished: Job[] = [];
    const manager = new JobManager(directory, context.session.id, settings, context.clock, { onFinish: (job) => finished.push(job) });
    runtime = { settings, manager, pool: new SessionPool(manager.sessionDir, context.clock), env, sessionId: context.session.id, finished };
    RUNTIMES.set(key, runtime);
    manager.ensureDirs();
    manager.pruneOld();
  }
  runtime.settings = settings;
  runtime.manager.settings = settings;
  runtime.env = env;
  return runtime;
}

/** Zamyka powłoki i usuwa z rejestru wszystkie środowiska (testy, koniec procesu). */
async function closeRuntimes(): Promise<void> {
  const runtimes = [...RUNTIMES.values()];
  RUNTIMES.clear();
  for (const runtime of runtimes) await runtime.pool.closeAll();
}

// --- Środowisko procesów potomnych ---
/**
 * Środowisko polecenia: zestaw systemowy bez poświadczeń, jawne TMPDIR, DANACO_SESSION
 * i DANACO_CODE_CLI_SESSION_ID, nazwy z `ENV_ALLOWED` oraz zmienne z pola `env`.
 */
function childEnvironment(runtime: ShellRuntime, extra: Record<string, string> = {}): Record<string, string> {
  const source = runtime.env;
  const explicit: Record<string, string> = { TMPDIR: temporaryDirectory(source) };
  const session = source["DANACO_SESSION"];
  if (session !== undefined && session !== "") explicit["DANACO_SESSION"] = session;
  if (runtime.sessionId !== "") explicit["DANACO_CODE_CLI_SESSION_ID"] = runtime.sessionId;
  return commandEnvironment(source, explicit, runtime.settings.ENV_ALLOWED, extra);
}

// --- Zapamiętany katalog powłoki ---
/**
 * Katalog zapisany w migawce powłoki `shell` (może być chroniony po `cd`), istniejący; inaczej
 * pusty.
 */
function recordedShellCwd(runtime: ShellRuntime, shell: string): string {
  let value = "";
  try {
    value = fs.readFileSync(path.join(runtime.pool.stateDir(shell), "cwd"), "utf-8");
  } catch {
    return "";
  }
  return value !== "" && fs.existsSync(value) && fs.statSync(value).isDirectory() ? value : "";
}

/** Zapamiętany katalog powłoki bez katalogów chronionych (te nie są zapamiętywane). */
function sessionShellCwd(runtime: ShellRuntime, shell: string): string {
  const value = recordedShellCwd(runtime, shell);
  return value !== "" && isProtected(value, runtime.settings, runtime.env) ? "" : value;
}

export { runtimeFor, closeRuntimes, childEnvironment, recordedShellCwd, sessionShellCwd, RUNTIMES };
export type { ShellRuntime };
