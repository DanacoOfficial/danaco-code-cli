// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: auth/setup-token-command (polecenie setup-token).
// Odpowiedzialność: moduł realizuje polecenie `danaco-code setup-token`, które wydaje długotrwały token
//   użytkownika Danaco do pracy na maszynach bez człowieka. Polecenie korzysta z zapisanego logowania
//   albo wykonuje logowanie urządzenia w przeglądarce, a następnie prosi interfejs danaco-code o
//   długotrwały token. Opcja `--list` wypisuje wydane tokeny, a opcja `--revoke <id>` unieważnia
//   wskazany token. Token trafia na maszynę bez człowieka przez zmienną DANACO_ACCESS_KEY albo przez
//   polecenie `danaco-code access-key set`; Code CLI używa go przy każdej sesji bez logowania.
// Zależności: adresy interfejsu, klient logowania urządzenia, wybór poświadczenia użytkownika oraz
//   klasa błędu produktu.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { API_URL_MISSING_MESSAGE, apiUrl, findApiBase } from "../api/endpoint.ts";
import { DanacoError } from "../shared/index.ts";
import { pollDeviceToken, startDeviceLogin } from "./device-login.ts";
import { defaultBrowserAvailable, defaultOpenBrowser } from "./login-command.ts";
import type { LoginCommandDeps } from "./login-command.ts";
import { resolveUserCredential } from "./user-credential.ts";

/** Stała dotyczy: opis użycia polecenia setup-token. */
const SETUP_TOKEN_USAGE = [
  "Użycie: danaco-code setup-token [--no-browser]   wydaje długotrwały token do pracy bez człowieka",
  "        danaco-code setup-token --list           wypisuje wydane tokeny",
  "        danaco-code setup-token --revoke <id>    unieważnia token o podanym identyfikatorze",
];

/** Ten opis zawiera token wydany przez interfejs: wartość, identyfikator i datę utworzenia. */
interface IssuedToken {
  token: string;
  id: string;
  createdAt: string;
}

/** Ten opis zawiera wpis wykazu tokenów: identyfikator, datę utworzenia i datę ostatniego użycia, gdy interfejs ją podaje. */
interface TokenListing {
  id: string;
  createdAt: string;
  lastUsedAt: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function text(value: unknown): string {
  return typeof value === "string" ? value : "";
}

/** Funkcja wykonuje żądanie z tokenem sesji i zwraca status oraz odczytaną treść JSON. */
async function call(deps: LoginCommandDeps, method: string, url: string, token: string, body?: unknown): Promise<{ status: number; body: unknown }> {
  const fetchFunction = deps.fetch ?? fetch;
  let response: Response;
  try {
    response = await fetchFunction(url, {
      method,
      headers: { Accept: "application/json", Authorization: `Bearer ${token}`, ...(body === undefined ? {} : { "Content-Type": "application/json" }) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      signal: AbortSignal.timeout(30_000),
    });
  } catch (cause) {
    throw new DanacoError("ERR_API_UNREACHABLE", "interfejs danaco-code jest nieosiągalny", { cause });
  }
  return { status: response.status, body: await response.json().catch(() => null) };
}

/**
 * Funkcja ustala token sesji: używa zapisanego poświadczenia, a bez niego wykonuje logowanie urządzenia
 * w przeglądarce. Token logowania wykonanego tu nie jest zapisywany.
 */
async function sessionToken(deps: LoginCommandDeps, noBrowser: boolean): Promise<string> {
  const credential = await resolveUserCredential(deps.env, { ...(deps.store !== undefined ? { store: deps.store } : {}), ...(deps.fetch !== undefined ? { fetch: deps.fetch } : {}), ...(deps.now !== undefined ? { now: deps.now } : {}) });
  if (credential !== null) return credential.getToken();
  const authorization = await startDeviceLogin(deps.env, deps.fetch);
  deps.out(`Otwórz adres: ${authorization.verificationUri}`);
  deps.out(`Wpisz kod: ${authorization.userCode}`);
  const available = (deps.browserAvailable ?? (() => defaultBrowserAvailable(deps.env)))();
  if (!noBrowser && available && (await (deps.openBrowser ?? defaultOpenBrowser)(authorization.verificationUri))) deps.out("Przeglądarka została otwarta.");
  deps.out("Oczekiwanie na zatwierdzenie logowania…");
  const login = await pollDeviceToken(deps.env, authorization, { ...(deps.fetch !== undefined ? { fetch: deps.fetch } : {}), ...(deps.now !== undefined ? { now: deps.now } : {}), ...(deps.sleep !== undefined ? { sleep: deps.sleep } : {}), ...(deps.signal !== undefined ? { signal: deps.signal } : {}) });
  return login.accessToken;
}

function refuse(status: number, action: string): DanacoError {
  if (status === 401 || status === 403) return new DanacoError("ERR_API_UNAUTHORIZED", `interfejs danaco-code odrzucił poświadczenie podczas operacji: ${action} (kod ${status}); zaloguj się poleceniem \`danaco-code login\``);
  return new DanacoError("ERR_API_FAILED", `operacja nie powiodła się: ${action} (kod ${status})`);
}

/** Funkcja prosi interfejs o długotrwały token. */
async function createToken(deps: LoginCommandDeps, token: string): Promise<IssuedToken> {
  const { status, body } = await call(deps, "POST", apiUrl(deps.env, "longLivedTokens"), token, {});
  if (status < 200 || status >= 300) throw refuse(status, "wydanie długotrwałego tokenu");
  const record = isRecord(body) ? body : {};
  const issued = text(record["token"]);
  if (issued === "") throw new DanacoError("ERR_API_RESPONSE_INVALID", "odpowiedź interfejsu danaco-code nie zawiera tokenu");
  return { token: issued, id: text(record["id"]), createdAt: text(record["created_at"]) };
}

/** Funkcja pobiera wykaz wydanych tokenów; akceptuje listę albo obiekt z polem `tokens` lub `data`. */
async function listTokens(deps: LoginCommandDeps, token: string): Promise<TokenListing[]> {
  const { status, body } = await call(deps, "GET", apiUrl(deps.env, "longLivedTokens"), token);
  if (status < 200 || status >= 300) throw refuse(status, "odczyt wykazu tokenów");
  const rows = Array.isArray(body) ? body : isRecord(body) && Array.isArray(body["tokens"]) ? body["tokens"] : isRecord(body) && Array.isArray(body["data"]) ? body["data"] : [];
  return rows.filter(isRecord).map((row) => ({ id: text(row["id"]), createdAt: text(row["created_at"]), lastUsedAt: text(row["last_used_at"]) }));
}

/** Funkcja unieważnia token o podanym identyfikatorze. */
async function revokeToken(deps: LoginCommandDeps, token: string, id: string): Promise<void> {
  const { status } = await call(deps, "DELETE", apiUrl(deps.env, "longLivedTokens", `/${encodeURIComponent(id)}`), token);
  if (status === 404) throw new DanacoError("ERR_TOKEN_NOT_FOUND", `nie znaleziono tokenu o identyfikatorze: ${id}`);
  if (status < 200 || status >= 300) throw refuse(status, "unieważnienie tokenu");
}

/**
 * Funkcja wykonuje polecenie `setup-token`.
 *
 * @returns Kod wyjścia: 0 po powodzeniu, 1 po błędzie, 2 przy błędnym użyciu.
 */
async function runSetupToken(args: readonly string[], deps: LoginCommandDeps): Promise<number> {
  const noBrowser = args.includes("--no-browser");
  const rest = args.filter((value) => value !== "--no-browser");
  const list = rest.length === 1 && rest[0] === "--list";
  const revoke = rest.length === 2 && rest[0] === "--revoke" && (rest[1] ?? "") !== "" ? rest[1] : undefined;
  if (rest.length > 0 && !list && revoke === undefined) {
    for (const line of SETUP_TOKEN_USAGE) deps.err(line);
    return 2;
  }
  if (findApiBase(deps.env) === undefined) {
    deps.err(API_URL_MISSING_MESSAGE);
    return 1;
  }
  try {
    const token = await sessionToken(deps, noBrowser);
    if (list) {
      const tokens = await listTokens(deps, token);
      if (tokens.length === 0) deps.out("Nie wydano żadnych długotrwałych tokenów.");
      for (const item of tokens) deps.out([item.id, item.createdAt, item.lastUsedAt === "" ? "" : `ostatnie użycie: ${item.lastUsedAt}`].filter((part) => part !== "").join("  "));
      return 0;
    }
    if (revoke !== undefined) {
      await revokeToken(deps, token, revoke);
      deps.out(`Unieważniono token ${revoke}.`);
      return 0;
    }
    const issued = await createToken(deps, token);
    deps.out(`Wydano długotrwały token${issued.id === "" ? "" : ` (id: ${issued.id}`}${issued.id !== "" && issued.createdAt !== "" ? `, utworzony: ${issued.createdAt}` : ""}${issued.id === "" ? "" : ")"}.`);
    deps.out("Zapisz go teraz; interfejs nie pokaże go ponownie:");
    deps.out(issued.token);
    deps.out("Na maszynie bez człowieka podaj token w zmiennej DANACO_ACCESS_KEY albo zapisz go poleceniem `danaco-code access-key set` (token czytany ze standardowego wejścia).");
    deps.out("Code CLI używa go przy każdej sesji bez logowania.");
    if (issued.id !== "") deps.out(`Unieważnienie: danaco-code setup-token --revoke ${issued.id}`);
    return 0;
  } catch (error) {
    deps.err(error instanceof DanacoError ? error.message : "Polecenie setup-token nie powiodło się.");
    return 1;
  }
}

export { SETUP_TOKEN_USAGE, createToken, listTokens, revokeToken, runSetupToken };
export type { IssuedToken, TokenListing };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
