// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Opcje launchera stoją przed argumentami silnika i kończą się na `--` albo na pierwszym tokenie,
// który nie jest opcją launchera. Fazy roota i programy sesji launchera w Pythonie nie są tu
// przeniesione, bo silnik przenośny nie uruchamia fazy hosta.

import { BACKGROUND_VARIABLES, GATEWAY_VARIABLES, LAUNCHER_VARIABLES } from "./launch-file.ts";

const PROFILE_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*\/[a-z0-9]+(?:-[a-z0-9]+)*$/;
const VERSION_NAME = /^([0-9]+\.[0-9]+\.[0-9]+)(?:-[0-9A-Za-z]+)?$/;
const BACKGROUND_ENV_ENTRY = /^([A-Z][A-Z0-9_]*)=([\s\S]*)$/;
const ROLES = ["main", "background"] as const;
// Konto bez opcji `--profile` dostaje profil z tej mapy, jak w launcherze w Pythonie.
const ACCOUNT_PROFILES: Record<string, string> = {
  "danaco-official": "danaco-official/danaco-official",
};

type InvocationKind = "service" | "application" | "terminal";

interface Invocation {
  name: string;
  arguments: string[];
  profile?: string;
  check?: string;
  role?: (typeof ROLES)[number];
  backgroundEnv: string[];
}

class InvocationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "InvocationError";
  }
}

/** Aplikacja desktop wywołuje silnik nazwą wersji, a usługa podaje profil bez opcji `--check`. */
function invocationKind(invocation: Invocation): InvocationKind {
  if (invocation.profile && !invocation.check) return "service";
  return VERSION_NAME.test(invocation.name) ? "application" : "terminal";
}

function backgroundEnvironment(entries: readonly string[]): Record<string, string> {
  const result: Record<string, string> = {};
  for (const entry of entries) {
    const match = BACKGROUND_ENV_ENTRY.exec(entry);
    if (!match) {
      throw new InvocationError(`The --background-env value '${entry}' is not NAME=VALUE.`);
    }
    const name = match[1] ?? "";
    const allowed = name.startsWith("DANACO_") || BACKGROUND_VARIABLES.includes(name);
    if (!allowed) throw new InvocationError(`${name} is not a background process variable.`);
    if (LAUNCHER_VARIABLES.includes(name) || GATEWAY_VARIABLES.includes(name)) {
      throw new InvocationError(`${name} is set only by the launcher.`);
    }
    result[name] = match[2] ?? "";
  }
  return result;
}

function requireValue(argv: readonly string[], index: number, option: string): string {
  const value = argv[index + 1];
  if (value === undefined) throw new InvocationError(`Option ${option} requires a value.`);
  return value;
}

function checkInvocation(invocation: Invocation): void {
  for (const value of [invocation.profile, invocation.check]) {
    if (value !== undefined && !PROFILE_PATTERN.test(value)) {
      const form = "is not of the form <project>/<profile>";
      throw new InvocationError(`Profile identifier '${value}' ${form}.`);
    }
  }
  if (invocation.role !== undefined && !ROLES.includes(invocation.role)) {
    const allowed = ROLES.join(" and ");
    const role = invocation.role;
    throw new InvocationError(`Session role '${role}' is invalid. Allowed roles are ${allowed}.`);
  }
  if (invocation.backgroundEnv.length > 0 && invocation.role !== "background") {
    throw new InvocationError("Option --background-env requires --role background.");
  }
  backgroundEnvironment(invocation.backgroundEnv);
}

function parseInvocation(argv: readonly string[]): Invocation {
  const first = argv[0] ?? "danaco-code";
  const name = first.split("/").pop() ?? first;
  const invocation: Invocation = { name, arguments: [], backgroundEnv: [] };
  let index = 1;
  while (index < argv.length) {
    const token = argv[index] ?? "";
    if (token === "--") {
      index += 1;
      break;
    }
    if (token === "--profile") invocation.profile = requireValue(argv, index, token);
    else if (token === "--check") invocation.check = requireValue(argv, index, token);
    else if (token === "--role") {
      invocation.role = requireValue(argv, index, token) as (typeof ROLES)[number];
    } else if (token === "--background-env") {
      invocation.backgroundEnv.push(requireValue(argv, index, token));
    } else break;
    index += 2;
  }
  invocation.arguments = argv.slice(index);
  checkInvocation(invocation);
  return invocation;
}

function selectProfile(invocation: Invocation, account: string | undefined): string {
  if (invocation.profile) return invocation.profile;
  const profile = account === undefined ? undefined : ACCOUNT_PROFILES[account];
  if (profile) return profile;
  throw new InvocationError(
    `Account ${account} has no session profile for the application and the terminal, so the call ` +
      "requires the --profile option.",
  );
}

export {
  PROFILE_PATTERN,
  ACCOUNT_PROFILES,
  InvocationError,
  invocationKind,
  backgroundEnvironment,
  parseInvocation,
  selectProfile,
};
export type { Invocation, InvocationKind };
