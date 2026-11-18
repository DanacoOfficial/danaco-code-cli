// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Start z profilem zastępuje fazę sesji launchera w Pythonie: zamiast uruchamiać osobny program,
// zwraca środowisko, argumenty i katalog startowy, z którymi silnik wystartuje we własnym procesie.

import { randomUUID } from "node:crypto";
import { writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { newSessionFlags } from "./arguments.ts";
import { composeSession, loadProfile } from "./compose.ts";
import { backgroundEnvironment, invocationKind } from "./invocation.ts";
import { parseInvocation, selectProfile } from "./invocation.ts";
import { MCP_FILE, MODE_OVERLAY, SYSTEM_PROMPT_FILE } from "./launch-file.ts";
import { forbiddenVariables, layoutFor, storeDirectory } from "./profiles.ts";
import { sessionContext } from "./session.ts";
import {
  accountDirectory,
  accountTmpdir,
  createRuntimeDirectory,
  runtimeDirectory,
} from "./session-directory.ts";

const SESSION_NUMBER = /^[A-Za-z0-9][A-Za-z0-9-]{7,63}$/;
const SESSION_NUMBER_FLAGS = ["--session-id", "--resume", "-r"];

/** Numer sesji z argumentów wywołania; rozgałęzienie sesji zawsze dostaje nowy numer. */
function sessionNumber(args: readonly string[]): string | undefined {
  if (args.includes("--fork-session")) return undefined;
  for (let index = 0; index < args.length; index++) {
    const token = args[index] ?? "";
    for (const flag of SESSION_NUMBER_FLAGS) {
      let value: string | undefined;
      if (token === flag) value = args[index + 1];
      else if (token.startsWith(flag + "=")) value = token.slice(flag.length + 1);
      else continue;
      if (value === undefined) continue;
      return SESSION_NUMBER.test(value) ? value : undefined;
    }
  }
  return undefined;
}

interface ProfileHost {
  account: string;
  home: string;
  server: string;
  cwd: string;
  term?: string;
  configRoot: string;
  variablesRoot?: string;
  requireRoot?: boolean;
  parentSession?: string;
  store?: string;
}

interface ProfileLaunch {
  profile: string;
  environment: Record<string, string>;
  arguments: string[];
  cwd: string;
  runtime: string;
  createdDirectories: string[];
  applicationServers: string[] | null;
  notes: string[];
}

// Silnik przenośny czyta konfigurację systemową, katalog sesji i serwery MCP ze swoich grup
// zmiennych, a nie z flag programu launchera, dlatego profil wskazuje je tymi zmiennymi.
function engineEnvironment(files: Record<string, Buffer>, runtime: string): Record<string, string> {
  const environment: Record<string, string> = {
    DANACO_ENGINE_SESSION_DIR: dirname(runtime),
  };
  const prompt = files[SYSTEM_PROMPT_FILE];
  if (prompt) environment.DANACO_ENGINE_SYSTEM_PROMPT = prompt.toString("utf8");
  if (files[MCP_FILE]) environment.DANACO_PROGRAMS_CONFIG = join(runtime, MCP_FILE);
  return environment;
}

/**
 * Pliki sesji są zapisywane w katalogu `runtime` z prawami tylko dla konta, bo zawierają
 * ustawienia i konfigurację serwerów MCP profilu. Poświadczenie bramy zostaje puste, ponieważ
 * silnik przenośny loguje się własnym rejestrem kont zamiast sesji bramy z fazy hosta.
 */
function prepareProfileLaunch(argv: readonly string[], host: ProfileHost): ProfileLaunch {
  const invocation = parseInvocation(argv);
  const profile = selectProfile(invocation, host.account);
  const store = host.store ?? storeDirectory(host.server);
  const layout = layoutFor(store, host.configRoot);
  const launch = loadProfile(store, profile, layout, host.requireRoot ?? true);
  const role = invocation.role ?? "main";
  const newId = randomUUID();
  const naming = launch.mode === MODE_OVERLAY ? newSessionFlags(invocation.arguments, newId) : [];
  const number = sessionNumber([...invocation.arguments, ...naming]) ?? newId;
  const accountDir = accountDirectory(host.home);
  const runtime = runtimeDirectory({
    accountDir,
    number,
    role,
    parent: host.parentSession,
    server: host.server,
  });
  const context = sessionContext(
    {
      sessionId: number,
      sessionDir: runtime,
      account: host.account,
      home: host.home,
      accountDir,
      tmpdir: accountTmpdir(host.server, host.account),
    },
    {
      role,
      term: host.term ?? "xterm-256color",
      invocation: invocationKind(invocation),
      pathEntries: [join(runtime, "bin"), "/usr/local/bin", "/usr/bin", "/bin"],
      extraEnvironment:
        role === "background" ? backgroundEnvironment(invocation.backgroundEnv) : {},
      ...(host.parentSession !== undefined ? { parentSession: host.parentSession } : {}),
    },
  );
  const forbidden = forbiddenVariables(host.server, host.variablesRoot ?? "/");
  const composed = composeSession({
    launch,
    callerArguments: invocation.arguments,
    context,
    server: host.server,
    forbidden,
    cwd: host.cwd,
    newId,
  });
  const created = createRuntimeDirectory(runtime);
  for (const [name, bytes] of Object.entries(composed.files)) {
    writeFileSync(join(runtime, name), bytes, { mode: 0o600 });
  }
  return {
    profile,
    environment: { ...engineEnvironment(composed.files, runtime), ...composed.environment },
    arguments: composed.arguments,
    cwd: composed.startDirectory,
    runtime,
    createdDirectories: created,
    applicationServers: composed.applicationServers,
    notes: composed.notes,
  };
}

export { sessionNumber, prepareProfileLaunch };
export type { ProfileHost, ProfileLaunch };
