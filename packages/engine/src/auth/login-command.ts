// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/auth/login-command.ts
// Responsibility:   moduł realizuje polecenia `danaco-code login`, `danaco-code logout` i `danaco-code status`. Polecenie login wykonuje logowanie urządzenia: wypisuje kod i adres, otwiera przeglądarkę, gdy jest dostępna, odpytuje interfejs o token i zapisuje tokeny w magazynie poświadczeń. Polecenie logout unieważnia logowanie w interfejsie i usuwa zapisane poświadczenia. Polecenie status wypisuje użytkownika, plan i źródło poświadczenia bez wypisywania tokenów.
// Dependencies:     klient logowania urządzenia, wybór poświadczenia, magazyn poświadczeń, adres interfejsu oraz klasa błędu produktu.
// Author:           Danaco Official
// Version:          1.1.0
// License:          see the LICENSE file or https://www.danaco-group.pl

import { processEnvironment } from "@danaco-code-cli/config/environment.ts";
import { spawn } from "node:child_process";
import { API_URL_MISSING_MESSAGE, findApiBase } from "../api/endpoint.ts";
import type { EnvSource } from "@danaco-code-cli/config/env.ts";
import { DanacoError } from "@danaco-code-cli/shared/index.ts";
import { fetchUserProfile, pollDeviceToken, revokeLogin, startDeviceLogin } from "./device-login.ts";
import type { HttpFetch, PollDeps } from "./device-login.ts";
import { openStore, resolveUserCredential } from "./user-credential.ts";
import type { UserCredentialSource } from "./user-credential.ts";
import type { TokenStore, UserProfile } from "./token-store.ts";

/** Ten opis zawiera zależności poleceń; testy podstawiają sieć, magazyn, zegar i przeglądarkę. */
interface LoginCommandDeps {
  env: EnvSource;
  out: (line: string) => void;
  err: (line: string) => void;
  store?: TokenStore;
  fetch?: HttpFetch;
  now?: () => number;
  sleep?: PollDeps["sleep"];
  signal?: AbortSignal;
  /** Funkcja otwiera adres w przeglądarce i zwraca prawdę, gdy ją uruchomiono. */
  openBrowser?: (url: string) => Promise<boolean>;
  /** Funkcja zwraca prawdę, gdy na tej maszynie można otworzyć przeglądarkę. */
  browserAvailable?: () => boolean;
}

/** Opis użycia poleceń logowania; zawiera wszystkie trzy polecenia. */
const LOGIN_USAGE = [
  "Użycie: danaco-code login [--no-browser]   logowanie urządzenia: wypisuje kod i adres, otwiera przeglądarkę, gdy jest dostępna",
  "        danaco-code logout                 wylogowanie i usunięcie zapisanych poświadczeń",
  "        danaco-code status                 użytkownik, plan i źródło poświadczenia",
];

/** Funkcja wypisuje opis użycia na wyjście standardowe, gdy argumenty to wyłącznie prośba o pomoc, i zwraca wtedy prawdę. */
function printedHelp(args: readonly string[], deps: LoginCommandDeps): boolean {
  if (args.length !== 1 || !["--help", "-h"].includes(args[0] ?? "")) return false;
  for (const line of LOGIN_USAGE) deps.out(line);
  return true;
}

/** Stała zawiera opisy źródeł poświadczenia wypisywane przez polecenie status. */
const SOURCE_LABELS: Readonly<Record<UserCredentialSource, string>> = {
  "access-key-env": "klucz dostępu ze zmiennej DANACO_CODE_CLI_ACCESS_KEY",
  "access-key-file": "klucz dostępu z pliku wskazanego zmienną DANACO_CODE_CLI_ACCESS_KEY_FILE",
  "access-key-store": "klucz dostępu zapisany w magazynie poświadczeń",
  login: "logowanie użytkownika Danaco zapisane w magazynie poświadczeń",
};

/** Funkcja sprawdza, czy na tej maszynie da się otworzyć przeglądarkę: system graficzny i brak sesji zdalnej. */
function defaultBrowserAvailable(env: EnvSource = processEnvironment()): boolean {
  if (env["SSH_CONNECTION"] !== undefined || env["SSH_TTY"] !== undefined) return false;
  if (process.platform === "darwin" || process.platform === "win32") return true;
  return env["DISPLAY"] !== undefined || env["WAYLAND_DISPLAY"] !== undefined;
}

/** Funkcja uruchamia domyślną przeglądarkę systemu; zwraca fałsz, gdy polecenia otwarcia nie udało się uruchomić. */
function defaultOpenBrowser(url: string): Promise<boolean> {
  const command = process.platform === "darwin" ? ["open", url] : process.platform === "win32" ? ["cmd", "/c", "start", "", url] : ["xdg-open", url];
  return new Promise((resolve) => {
    try {
      const child = spawn(command[0] ?? "", command.slice(1), { stdio: "ignore", detached: true });
      child.once("error", () => resolve(false));
      child.once("spawn", () => {
        child.unref();
        resolve(true);
      });
    } catch {
      resolve(false);
    }
  });
}

function describeUser(user: UserProfile | null): string {
  if (user === null) return "użytkownik Danaco";
  const name = user.email !== "" ? user.email : user.name;
  return user.plan !== "" ? `${name} (plan ${user.plan})` : name;
}

/**
 * Funkcja wykonuje polecenie `login`: logowanie urządzenia z wypisaniem kodu i adresu, otwarciem
 * przeglądarki i odpytywaniem o token.
 *
 * @returns Kod wyjścia: 0 po zalogowaniu, 1 po błędzie, 2 przy błędnym użyciu.
 */
async function runLogin(args: readonly string[], deps: LoginCommandDeps): Promise<number> {
  if (printedHelp(args, deps)) return 0;
  const noBrowser = args.includes("--no-browser");
  const unknown = args.filter((value) => value !== "--no-browser");
  if (unknown.length > 0) {
    for (const line of LOGIN_USAGE) deps.err(line);
    return 2;
  }
  if (findApiBase(deps.env) === undefined) {
    deps.err(API_URL_MISSING_MESSAGE);
    return 1;
  }
  try {
    const authorization = await startDeviceLogin(deps.env, deps.fetch);
    deps.out(`Otwórz adres: ${authorization.verificationUri}`);
    deps.out(`Wpisz kod: ${authorization.userCode}`);
    const available = (deps.browserAvailable ?? (() => defaultBrowserAvailable(deps.env)))();
    if (!noBrowser && available) {
      const opened = await (deps.openBrowser ?? defaultOpenBrowser)(authorization.verificationUri);
      if (opened) deps.out("Przeglądarka została otwarta.");
    }
    deps.out("Oczekiwanie na zatwierdzenie logowania…");
    const polling: PollDeps = { ...(deps.fetch !== undefined ? { fetch: deps.fetch } : {}), ...(deps.now !== undefined ? { now: deps.now } : {}), ...(deps.sleep !== undefined ? { sleep: deps.sleep } : {}), ...(deps.signal !== undefined ? { signal: deps.signal } : {}) };
    const login = await pollDeviceToken(deps.env, authorization, polling);
    const user = login.user ?? (await fetchUserProfile(deps.env, login.accessToken, deps.fetch));
    const store = openStore(deps.env, deps.store === undefined ? {} : { store: deps.store });
    await store.write({ login: { ...login, user } });
    deps.out(`Zalogowano jako ${describeUser(user)}. Poświadczenia zapisano w: ${store.location()}.`);
    if ((deps.env["DANACO_CODE_CLI_ACCESS_KEY"] ?? "").trim() !== "" || (deps.env["DANACO_CODE_CLI_ACCESS_KEY_FILE"] ?? "").trim() !== "") {
      deps.out("Uwaga: klucz dostępu ze zmiennej środowiska ma pierwszeństwo przed zapisanym logowaniem.");
    }
    return 0;
  } catch (error) {
    deps.err(error instanceof DanacoError ? error.message : "Logowanie nie powiodło się.");
    return 1;
  }
}

/**
 * Funkcja wykonuje polecenie `logout`: unieważnia logowanie w interfejsie, gdy to możliwe, i usuwa
 * zapisane poświadczenia z magazynu.
 *
 * @returns Kod wyjścia: 0 po wylogowaniu, 1 po błędzie, 2 przy błędnym użyciu.
 */
async function runLogout(args: readonly string[], deps: LoginCommandDeps): Promise<number> {
  if (printedHelp(args, deps)) return 0;
  if (args.length > 0) {
    for (const line of LOGIN_USAGE) deps.err(line);
    return 2;
  }
  try {
    const store = openStore(deps.env, deps.store === undefined ? {} : { store: deps.store });
    const stored = await store.read();
    if (stored.login !== undefined && findApiBase(deps.env) !== undefined) {
      const revoked = await revokeLogin(deps.env, stored.login.accessToken, stored.login.refreshToken, deps.fetch);
      if (!revoked) deps.out("Interfejs danaco-code nie potwierdził unieważnienia logowania; zapisane poświadczenia zostaną usunięte lokalnie.");
    }
    await store.clear();
    deps.out(stored.login === undefined && stored.accessKey === undefined ? "Nie było zapisanych poświadczeń." : "Wylogowano; zapisane poświadczenia usunięto.");
    if ((deps.env["DANACO_CODE_CLI_ACCESS_KEY"] ?? "").trim() !== "" || (deps.env["DANACO_CODE_CLI_ACCESS_KEY_FILE"] ?? "").trim() !== "") {
      deps.out("Uwaga: klucz dostępu ze zmiennej środowiska pozostaje w mocy.");
    }
    return 0;
  } catch (error) {
    deps.err(error instanceof DanacoError ? error.message : "Wylogowanie nie powiodło się.");
    return 1;
  }
}

/**
 * Funkcja wykonuje polecenie `status`: wypisuje adres interfejsu, źródło poświadczenia, użytkownika i
 * plan. Tokeny nigdy nie trafiają na wyjście.
 *
 * @returns Kod wyjścia: 0, gdy poświadczenie istnieje, 1, gdy go brak, 2 przy błędnym użyciu.
 */
async function runStatus(args: readonly string[], deps: LoginCommandDeps): Promise<number> {
  if (printedHelp(args, deps)) return 0;
  if (args.length > 0) {
    for (const line of LOGIN_USAGE) deps.err(line);
    return 2;
  }
  try {
    const base = findApiBase(deps.env);
    deps.out(base === undefined ? `Adres interfejsu danaco-code: ${API_URL_MISSING_MESSAGE}` : `Adres interfejsu danaco-code: ${base.url}`);
    const store = openStore(deps.env, deps.store === undefined ? {} : { store: deps.store });
    const credential = await resolveUserCredential(deps.env, { store, ...(deps.fetch !== undefined ? { fetch: deps.fetch } : {}), ...(deps.now !== undefined ? { now: deps.now } : {}) });
    if (credential === null) {
      deps.out("Nie zalogowano. Użyj `danaco-code login` albo `danaco-code access-key set`.");
      return 1;
    }
    deps.out(`Poświadczenie: ${SOURCE_LABELS[credential.source]}.`);
    const stored = (await store.read()).login;
    let user: UserProfile | null = credential.source === "login" ? (stored?.user ?? null) : null;
    if (base !== undefined) user = (await fetchUserProfile(deps.env, await credential.getToken(), deps.fetch)) ?? user;
    if (user !== null) deps.out(`Użytkownik: ${describeUser(user)}.`);
    if (credential.source === "login" && stored !== undefined) deps.out(`Token dostępu ważny do: ${new Date(stored.expiresAt).toISOString()}.`);
    return 0;
  } catch (error) {
    deps.err(error instanceof DanacoError ? error.message : "Nie udało się ustalić stanu logowania.");
    return 1;
  }
}

export { LOGIN_USAGE, SOURCE_LABELS, defaultBrowserAvailable, defaultOpenBrowser, runLogin, runLogout, runStatus };
export type { LoginCommandDeps };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
