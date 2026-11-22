// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: ttl-source (sektor cache Danaco Code).
// Odpowiedzialność: moduł gromadzi dane wejściowe łańcucha decyzji o czasie życia znacznika:
//   rodzaj aktywnego konta, stan przekroczenia limitu, źródło zapytania, warstwę plików ustawień,
//   czas życia z definicji agenta oraz rodzinę modelu, i udostępnia je jako kontekst decyzji.
// Zależności: funkcje odczytu plików oraz katalogu domowego ze środowiska wykonawczego, funkcje
//   wykrywania i wczytywania warstwy ustawień z modułu konfiguracji, typy źródła zmiennych
//   i czytnika plików, konfiguracja sektora oraz typy i funkcja polityki czasu życia.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { discoverSettingsFiles, loadSettingsLayer } from "../config/index.ts";
import { resolvePlatformPaths } from "../config/platform.ts";
import type { EnvSource, FileReader } from "../config/index.ts";
import type { CacheKeys, Ttl } from "./keys.ts";
import { cachingDisabledForModel } from "./ttl-policy.ts";
import type { TtlContext } from "./ttl-policy.ts";

/** Rodzaje kont subskrypcyjnych; konto uwierzytelniane kluczem interfejsu nie kwalifikuje się do długiego czasu życia. */
const SUBSCRIPTION_KINDS: readonly string[] = ["oauth", "token"];

/** Stała dotyczy: identyfikator źródła wątku głównego. */
const MAIN_THREAD_SOURCE = "repl_main_thread";

/** Stała dotyczy: nazwa zmiennej środowiskowej z numerem agenta w tle. */
const AGENT_NUMBER = "DANACO_AGENT_NUMBER";

/** Stała dotyczy: nazwa zmiennej środowiskowej z czasem życia dla wątku głównego. */
const TTL_MAIN = "DANACO_CACHE_TTL_MAIN";

/** Stała dotyczy: nazwa zmiennej środowiskowej z czasem życia dla podagenta. */
const TTL_SUBAGENT = "DANACO_CACHE_TTL_SUBAGENT";

/**
 * Typ dotyczy: źródło informacji o kontach. Pole `registry` udostępnia aktywne konto grupy oraz listę kont
 * z ich rodzajem, a pole `limits` informację o korzystaniu z przekroczenia limitu dla konta.
 */
interface AccountSource {
  registry: { activeFor(group: string): string | undefined; list(): readonly { name: string; kind: string }[] };
  limits: { usingOverage(account: string): boolean };
}

/**
 * Typ dotyczy: parametry utworzenia źródła czasu życia. Pola obejmują źródło zmiennych, katalog roboczy,
 * konfigurację sektora, źródło kont oraz grupę konta. Opcjonalne `mainSource` określa źródło
 * wątku głównego, którym w trybie usługi jest `sdk`, a opcjonalne `read` czytnik plików.
 */
interface TtlSourceOptions {
  env: EnvSource;
  cwd: string;
  keys: CacheKeys;
  accounts: AccountSource;
  group: string;
  mainSource?: string;
  read?: FileReader;
}

/**
 * Typ dotyczy: źródło czasu życia. Pole `querySource` zawiera rozpoznane źródło zapytania, `keys` konfigurację
 * sektora z czasem życia pochodzącym ze zmiennych środowiskowych, a metoda `context` buduje kontekst
 * decyzji o czasie życia dla wskazanego modelu.
 */
interface TtlSource {
  querySource: string;
  keys: CacheKeys;
  context(model: string): TtlContext;
}

/**
 * Odczytuje zawartość pliku tekstowego, zwracając wartość niezdefiniowaną w razie niepowodzenia.
 *
 * @param path Ścieżka pliku.
 * @returns Zawartość pliku albo wartość niezdefiniowana, gdy odczyt się nie powiódł.
 */
function readText(path: string): string | undefined {
  try {
    return readFileSync(path, "utf8");
  } catch {
    return undefined;
  }
}

/**
 * Sprowadza wartość tekstową do czasu życia, odrzucając wartości spoza dopuszczalnego zbioru.
 *
 * @param value Wartość tekstowa albo wartość niezdefiniowana.
 * @returns Czas życia albo wartość niezdefiniowana.
 */
function asTtl(value: string | undefined): Ttl | undefined {
  return value === "5m" || value === "1h" ? value : undefined;
}

/**
 * Rozpoznaje, czy bieżący proces jest agentem w tle na podstawie zmiennej z numerem agenta.
 *
 * @param env Źródło zmiennych środowiskowych.
 * @returns Wartość prawda, gdy zmienna numeru agenta jest ustawiona i niepusta.
 */
function isSubagent(env: EnvSource): boolean {
  const number = env[AGENT_NUMBER];
  return number !== undefined && number !== "";
}

/**
 * Wyznacza źródło zapytania. Nadpisanie z konfiguracji ma pierwszeństwo; w jego braku podagent
 * otrzymuje źródło złożone z numeru agenta, a pozostałe procesy źródło wątku głównego.
 *
 * @param env Źródło zmiennych środowiskowych.
 * @param keys Konfiguracja sektora z ewentualnym nadpisaniem źródła zapytania.
 * @param mainSource Źródło wątku głównego stosowane poza procesem agenta.
 * @returns Rozpoznane źródło zapytania.
 */
function querySourceFor(env: EnvSource, keys: CacheKeys, mainSource: string = MAIN_THREAD_SOURCE): string {
  if (keys.querySource !== undefined) return keys.querySource;
  return isSubagent(env) ? "agent:" + String(env[AGENT_NUMBER]) : mainSource;
}

/**
 * Wyznacza czas życia pochodzący ze środowiska z pominięciem wartości wnoszonych przez warstwę
 * plików ustawień; wartość równa wpisowi tej warstwy jest traktowana jako ustawienie, a nie jako
 * nadpisanie środowiskowe.
 *
 * @param env Źródło zmiennych środowiskowych.
 * @param layer Warstwa plików ustawień.
 * @param name Nazwa zmiennej czasu życia.
 * @returns Czas życia ze środowiska albo wartość niezdefiniowana.
 */
function environmentTtl(env: EnvSource, layer: Readonly<Record<string, string>>, name: string): Ttl | undefined {
  const value = env[name];
  return value === layer[name] ? undefined : asTtl(value);
}

/**
 * Wydobywa z warstwy plików ustawień czas życia dla wątku głównego oraz dla podagenta.
 *
 * @param layer Warstwa plików ustawień.
 * @returns Pola kontekstu decyzji z czasem życia pochodzącym z plików ustawień.
 */
function settingFields(layer: Readonly<Record<string, string>>): Pick<TtlContext, "settingTtlMain" | "settingTtlSubagent"> {
  const main = asTtl(layer[TTL_MAIN]);
  const subagent = asTtl(layer[TTL_SUBAGENT]);
  return { ...(main !== undefined && { settingTtlMain: main }), ...(subagent !== undefined && { settingTtlSubagent: subagent }) };
}

/**
 * Rozpoznaje, czy wskazane konto jest kontem subskrypcyjnym.
 *
 * @param accounts Źródło informacji o kontach.
 * @param account Nazwa konta albo wartość niezdefiniowana.
 * @returns Wartość prawda, gdy rodzaj konta należy do rodzajów subskrypcyjnych.
 */
function subscriberAccount(accounts: AccountSource, account: string | undefined): boolean {
  const kind = accounts.registry.list().find((descriptor) => descriptor.name === account)?.kind;
  return kind !== undefined && SUBSCRIPTION_KINDS.includes(kind);
}

/**
 * Tworzy źródło czasu życia na podstawie parametrów sesji. Aktywne konto oraz stan przekroczenia
 * limitu są odczytywane przy każdym budowaniu kontekstu, ponieważ zmieniają się w trakcie sesji.
 *
 * @param options Parametry utworzenia źródła czasu życia.
 * @returns Źródło czasu życia udostępniające źródło zapytania, konfigurację oraz kontekst decyzji.
 */
function createTtlSource(options: TtlSourceOptions): TtlSource {
  const home = options.env["HOME"] ?? homedir();
  const layer = loadSettingsLayer(discoverSettingsFiles(options.cwd, resolvePlatformPaths({ env: options.env, homeDir: home }).configHome), options.read ?? readText);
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

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------

// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe produktu Danaco Code udostępniane na warunkach licencji własnościowej;
// redystrybucja oraz modyfikacja bez pisemnej zgody podmiotu uprawnionego są zabronione.
// Wsparcie: support@danaco-group.pl.
// Koniec pliku.
