// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Dane wejściowe łańcucha TTL z sesji Code CLI: rodzaj aktywnego konta, stan overage z nagłówków
// limitu, źródło zapytania, warstwa plików ustawień, TTL definicji agenta i rodziny modeli.

import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { discoverSettingsFiles, loadSettingsLayer } from "../config/index.ts";
import type { EnvSource, FileReader } from "../config/index.ts";
import type { CacheKeys, Ttl } from "./keys.ts";
import { cachingDisabledForModel } from "./ttl-policy.ts";
import type { TtlContext } from "./ttl-policy.ts";

/** Rodzaje kont subskrypcyjnych; konto z kluczem API nie kwalifikuje się do 1h. */
const SUBSCRIPTION_KINDS: readonly string[] = ["oauth", "token"];
const MAIN_THREAD_SOURCE = "repl_main_thread";
const AGENT_NUMBER = "DANACO_AGENT_NUMBER";
const TTL_MAIN = "DANACO_CACHE_TTL_MAIN";
const TTL_SUBAGENT = "DANACO_CACHE_TTL_SUBAGENT";

/** Rejestr kont i stan limitów bramy sesji. */
interface AccountSource {
  registry: { activeFor(group: string): string | undefined; list(): readonly { name: string; kind: string }[] };
  limits: { usingOverage(account: string): boolean };
}

/** `mainSource`: źródło wątku głównego, w trybie usługi `sdk`. */
interface TtlSourceOptions {
  env: EnvSource;
  cwd: string;
  keys: CacheKeys;
  accounts: AccountSource;
  group: string;
  mainSource?: string;
  read?: FileReader;
}

/** `keys` zawiera TTL ze środowiska bez wartości pochodzących z plików ustawień. */
interface TtlSource {
  querySource: string;
  keys: CacheKeys;
  context(model: string): TtlContext;
}

function readText(path: string): string | undefined {
  try {
    return readFileSync(path, "utf8");
  } catch {
    return undefined;
  }
}

function asTtl(value: string | undefined): Ttl | undefined {
  return value === "5m" || value === "1h" ? value : undefined;
}

function isSubagent(env: EnvSource): boolean {
  const number = env[AGENT_NUMBER];
  return number !== undefined && number !== "";
}

/** Podagent ma źródło `agent:<numer>`; nadpisanie z konfiguracji ma pierwszeństwo. */
function querySourceFor(env: EnvSource, keys: CacheKeys, mainSource: string = MAIN_THREAD_SOURCE): string {
  if (keys.querySource !== undefined) return keys.querySource;
  return isSubagent(env) ? "agent:" + String(env[AGENT_NUMBER]) : mainSource;
}

/** Środowisko sesji zawiera warstwę plików ustawień, więc wartość równa wpisowi pliku jest ustawieniem. */
function environmentTtl(env: EnvSource, layer: Readonly<Record<string, string>>, name: string): Ttl | undefined {
  const value = env[name];
  return value === layer[name] ? undefined : asTtl(value);
}

function settingFields(layer: Readonly<Record<string, string>>): Pick<TtlContext, "settingTtlMain" | "settingTtlSubagent"> {
  const main = asTtl(layer[TTL_MAIN]);
  const subagent = asTtl(layer[TTL_SUBAGENT]);
  return { ...(main !== undefined && { settingTtlMain: main }), ...(subagent !== undefined && { settingTtlSubagent: subagent }) };
}

function subscriberAccount(accounts: AccountSource, account: string | undefined): boolean {
  const kind = accounts.registry.list().find((descriptor) => descriptor.name === account)?.kind;
  return kind !== undefined && SUBSCRIPTION_KINDS.includes(kind);
}

/** Konto i stan overage są odczytywane przy każdym żądaniu, bo zmieniają się w trakcie sesji. */
function createTtlSource(options: TtlSourceOptions): TtlSource {
  const home = options.env["HOME"] ?? homedir();
  const layer = loadSettingsLayer(discoverSettingsFiles(options.cwd, home), options.read ?? readText);
  const keys: CacheKeys = {
    ...options.keys,
    ttlMain: environmentTtl(options.env, layer, TTL_MAIN),
    ttlSubagent: environmentTtl(options.env, layer, TTL_SUBAGENT),
  };
  const querySource = querySourceFor(options.env, options.keys, options.mainSource);
  const fixed = { ...settingFields(layer), ...(keys.agentTtl !== undefined && { agentFrontmatterTtl: keys.agentTtl }) };
  return {
    querySource,
    keys,
    context(model) {
      const account = options.accounts.registry.activeFor(options.group);
      return {
        querySource,
        subscriber: subscriberAccount(options.accounts, account),
        usingOverage: account !== undefined && options.accounts.limits.usingOverage(account),
        ...fixed,
        live5mModel: false,
        cachingDisabledForModel: cachingDisabledForModel(model, keys),
      };
    },
  };
}

export { createTtlSource, isSubagent, querySourceFor };
export type { AccountSource, TtlSource, TtlSourceOptions };
