// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Środowisko wykonawcze sesji, środowisko procesów potomnych i zapamiętany katalog powłoki.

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

interface ShellRuntime {
  settings: ShellSettings;
  manager: JobManager;
  pool: SessionPool;
  env: EnvSource;
  sessionId: string;
  finished: Job[];
}

/** Rejestr środowisk według sesji i katalogu zadań. */
const RUNTIMES = new Map<string, ShellRuntime>();

/** Środowisko tworzone raz na sesję i katalog zadań (z sprzątaniem po `JOBS_KEEP_DAYS`); ustawienia odświeżane przy wywołaniu. */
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

/** Zamyka powłoki i czyści rejestr (testy, koniec procesu). */
async function closeRuntimes(): Promise<void> {
  const runtimes = [...RUNTIMES.values()];
  RUNTIMES.clear();
  for (const runtime of runtimes) await runtime.pool.closeAll();
}

/** Środowisko polecenia: zestaw systemowy bez poświadczeń, identyfikatory sesji, `ENV_ALLOWED` i pole `env`. */
function childEnvironment(runtime: ShellRuntime, extra: Record<string, string> = {}): Record<string, string> {
  const source = runtime.env;
  const explicit: Record<string, string> = { TMPDIR: temporaryDirectory(source) };
  const session = source["DANACO_SESSION"];
  if (session !== undefined && session !== "") explicit["DANACO_SESSION"] = session;
  if (runtime.sessionId !== "") explicit["DANACO_CODE_CLI_SESSION_ID"] = runtime.sessionId;
  return commandEnvironment(source, explicit, runtime.settings.ENV_ALLOWED, extra);
}

/** Katalog zapisany w migawce powłoki `shell` (także chroniony), jeżeli istnieje; inaczej pusty. */
function recordedShellCwd(runtime: ShellRuntime, shell: string): string {
  let value = "";
  try {
    value = fs.readFileSync(path.join(runtime.pool.stateDir(shell), "cwd"), "utf-8");
  } catch {
    return "";
  }
  return value !== "" && fs.existsSync(value) && fs.statSync(value).isDirectory() ? value : "";
}

/** Zapamiętany katalog powłoki bez katalogów chronionych. */
function sessionShellCwd(runtime: ShellRuntime, shell: string): string {
  const value = recordedShellCwd(runtime, shell);
  return value !== "" && isProtected(value, runtime.settings, runtime.env) ? "" : value;
}

export { runtimeFor, closeRuntimes, childEnvironment, recordedShellCwd, sessionShellCwd, RUNTIMES };
export type { ShellRuntime };
