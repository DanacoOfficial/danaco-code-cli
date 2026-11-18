// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł składania guardów pomocniczych. Odpowiada za złożenie obiektu `GuardModules` oraz za
// komunikaty z banerem, jak podmiana `N.text = N.notice` w oryginalnym `guard.py`.

import { readFileSync } from "node:fs";
import type { EnvSource } from "../../../config/index.ts";
import type { HookMessages } from "../messages.ts";
import type { MessageValues } from "../python-format.ts";
import { bindAccounts } from "./accounts-guard.ts";
import type { GuardAccountsPort } from "./accounts-guard.ts";
import { bindComputerAccessGuard } from "./computer-access-guard.ts";
import { bindConfigGuard } from "./config-guard.ts";
import { bindDeleteGuard } from "./delete-guard.ts";
import { bindDiskGuard } from "./disk-guard.ts";
import type { GuardModules } from "./guard.ts";
import { bindRmTargetGuard } from "./rm-target-guard.ts";
import { bindSecretsGuard } from "./secrets-guard.ts";
import type { GuardSystem } from "./secrets-guard.ts";
import { fileUserDirectory } from "./password-socket.ts";
import { computerAccess, decision as markerDecision } from "./session-marker.ts";
import type { SessionMarkerContext } from "./session-marker.ts";

// --- Komunikaty z banerem ---
/** Zwraca widok komunikatów, w którym `text` działa jak `notice` z banerem. */
function bannerMessages(messages: HookMessages): HookMessages {
  return new Proxy(messages, {
    get(target, property) {
      if (property === "text") return (key: string, values: MessageValues = {}): string => target.notice(key, values);
      const value: unknown = Reflect.get(target, property, target);
      return typeof value === "function" ? (value as (...args: unknown[]) => unknown).bind(target) : value;
    },
  });
}

// --- Zależności składania ---
/** Zależności składania guardów. */
interface ModulesDeps {
  messages: HookMessages;
  env: EnvSource;
  marker: SessionMarkerContext;
  stderr: (line: string) => void;
  system?: GuardSystem;
  mounts?: readonly (readonly [string, string])[];
  lookup?: () => { uid: number; name?: string };
}

/** Złożone guardy, listy kont i komunikaty z banerem. */
interface ComposedGuards {
  modules: GuardModules;
  accounts: GuardAccountsPort;
  messages: HookMessages;
}

/** Odczytuje plik tekstowy; błąd odczytu jest zgłaszany wyjątkiem. */
function readText(path: string): string {
  return readFileSync(path, "utf8");
}

// --- Składanie ---
/** Zwraca konto procesu z pliku `passwd` według efektywnego UID (jak `pwd.getpwuid`). */
function passwdLookup(): { uid: number; name?: string } {
  const uid = typeof process.geteuid === "function" ? process.geteuid() : -1;
  const name = fileUserDirectory().userById(uid)?.name;
  return name === undefined ? { uid } : { uid, name };
}

/** Składa `GuardModules` z guardów pomocniczych, z komunikatami z banerem. */
function bindGuardModules(deps: ModulesDeps): ComposedGuards {
  const messages = bannerMessages(deps.messages);
  const system = deps.system ?? { readText };
  const accounts = bindAccounts({ env: deps.env, system, stderr: deps.stderr });
  const hookDeps = deps.system === undefined ? { messages, env: deps.env } : { messages, env: deps.env, system: deps.system };
  const diskDeps = deps.mounts === undefined ? hookDeps : { ...hookDeps, mounts: deps.mounts };
  const computerDeps = {
    messages,
    env: deps.env,
    system,
    stderr: deps.stderr,
    sessionMarker: {
      decision: () => markerDecision(deps.marker),
      computerAccess: (account: string, value: ReturnType<typeof markerDecision>) => computerAccess(deps.marker, account, value),
    },
    accounts,
  };
  const modules: GuardModules = {
    config: bindConfigGuard({ messages, env: deps.env }),
    secrets: bindSecretsGuard(hookDeps),
    disk: bindDiskGuard(diskDeps),
    computer: bindComputerAccessGuard(computerDeps, deps.lookup ?? passwdLookup),
    rmTarget: bindRmTargetGuard({ messages, env: deps.env }),
    delete: bindDeleteGuard({ messages }),
  };
  return { modules, accounts, messages };
}

export { bannerMessages, bindGuardModules };
export type { ComposedGuards, ModulesDeps };
