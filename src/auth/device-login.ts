// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: auth/device-login (klient logowania urządzenia użytkownika Danaco).
// Odpowiedzialność: moduł wykonuje po stronie Code CLI żądania logowania z umowy interfejsu
//   danaco-code: rozpoczęcie logowania urządzenia, odpytywanie o token, odnowienie tokenu, wylogowanie
//   i odczyt danych użytkownika. Moduł nie przechowuje żadnych poświadczeń; zapis należy do
//   magazynu poświadczeń. Wszystkie adresy powstają z adresu bazowego interfejsu danaco-code.
// Zależności: adresy i ścieżki z modułu api/endpoint, typy magazynu poświadczeń oraz klasa błędu
//   produktu.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { apiUrl } from "../api/endpoint.ts";
import type { EnvSource } from "../config/env.ts";
import { DanacoError } from "../shared/index.ts";
import type { StoredLogin, UserProfile } from "./token-store.ts";

/** Ta funkcja wykonuje żądanie HTTP; testy podstawiają ją w miejsce globalnej funkcji fetch. */
type HttpFetch = (url: string, init: RequestInit) => Promise<Response>;

/** Ten opis zawiera odpowiedź interfejsu na rozpoczęcie logowania urządzenia. */
interface DeviceAuthorization {
  deviceCode: string;
  userCode: string;
  verificationUri: string;
  interval: number;
  expiresIn: number;
}

/** Ten typ wylicza błędy odpowiedzi na odpytywanie o token, które kończą logowanie niepowodzeniem. */
type DeviceFailure = "expired_token" | "access_denied";

/** Stała zawiera najkrótszy dopuszczony odstęp odpytywania w sekundach. */
const MIN_INTERVAL_SECONDS = 1;

/** Stała zawiera przyrost odstępu odpytywania po odpowiedzi „slow_down” w sekundach. */
const SLOW_DOWN_STEP_SECONDS = 5;

/** Stała zawiera limit czasu pojedynczego żądania w milisekundach. */
const REQUEST_TIMEOUT_MS = 30_000;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function text(value: unknown): string | undefined {
  return typeof value === "string" && value !== "" ? value : undefined;
}

function seconds(value: unknown, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : fallback;
}

/** Funkcja wysyła żądanie JSON do interfejsu i zwraca status oraz odczytany obiekt (pusty, gdy treść nie jest obiektem JSON). */
async function postJson(fetchFunction: HttpFetch, url: string, body: unknown, headers: Record<string, string> = {}): Promise<{ status: number; body: Record<string, unknown> }> {
  let response: Response;
  try {
    response = await fetchFunction(url, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json", ...headers },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
  } catch (cause) {
    throw new DanacoError("ERR_API_UNREACHABLE", "interfejs danaco-code jest nieosiągalny", { cause });
  }
  const parsed: unknown = await response.json().catch(() => ({}));
  return { status: response.status, body: isRecord(parsed) ? parsed : {} };
}

/**
 * Funkcja przekształca odpowiedź interfejsu na tokeny logowania; termin ważności liczy od chwili odbioru.
 *
 * @throws DanacoError, gdy odpowiedź nie zawiera tokenu dostępu albo tokenu odświeżania.
 */
function loginFromTokens(body: Record<string, unknown>, now: number, previous?: StoredLogin): StoredLogin {
  const accessToken = text(body["access_token"]);
  const refreshToken = text(body["refresh_token"]) ?? previous?.refreshToken;
  if (accessToken === undefined || refreshToken === undefined) {
    throw new DanacoError("ERR_LOGIN_RESPONSE_INVALID", "odpowiedź interfejsu danaco-code nie zawiera tokenów logowania");
  }
  const expiresIn = seconds(body["expires_in"], 3600);
  const user = isRecord(body["user"]) ? userProfile(body["user"]) : (previous?.user ?? null);
  return { accessToken, refreshToken, expiresAt: now + expiresIn * 1000, user };
}

function userProfile(value: Record<string, unknown>): UserProfile {
  return { id: String(value["id"] ?? ""), email: String(value["email"] ?? ""), name: String(value["name"] ?? ""), plan: String(value["plan"] ?? "") };
}

/**
 * Funkcja rozpoczyna logowanie urządzenia i zwraca kod użytkownika oraz adres do otwarcia w przeglądarce.
 *
 * @throws DanacoError, gdy interfejs jest nieosiągalny albo odpowiedź ma niepoprawny kształt.
 */
async function startDeviceLogin(env: EnvSource, fetchFunction: HttpFetch = fetch): Promise<DeviceAuthorization> {
  const { status, body } = await postJson(fetchFunction, apiUrl(env, "authDevice"), {});
  const deviceCode = text(body["device_code"]);
  const userCode = text(body["user_code"]);
  const verificationUri = text(body["verification_uri"]);
  if (status < 200 || status >= 300 || deviceCode === undefined || userCode === undefined || verificationUri === undefined) {
    throw new DanacoError("ERR_LOGIN_START_FAILED", `interfejs danaco-code nie rozpoczął logowania (kod ${status})`);
  }
  return {
    deviceCode,
    userCode,
    verificationUri,
    interval: Math.max(MIN_INTERVAL_SECONDS, seconds(body["interval"], 5)),
    expiresIn: seconds(body["expires_in"], 600),
  };
}

/** Ten opis zawiera zależności odpytywania: funkcję sieciową, zegar i oczekiwanie; testy skracają czas. */
interface PollDeps {
  fetch?: HttpFetch;
  now?: () => number;
  sleep?: (milliseconds: number, signal?: AbortSignal) => Promise<void>;
  signal?: AbortSignal;
}

function defaultSleep(milliseconds: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, milliseconds);
    signal?.addEventListener("abort", () => {
      clearTimeout(timer);
      resolve();
    }, { once: true });
  });
}

/**
 * Funkcja odpytuje interfejs o token, dopóki użytkownik nie zatwierdzi logowania. Odpowiedź
 * „authorization_pending” oznacza dalsze oczekiwanie, „slow_down” wydłuża odstęp, a „expired_token”
 * i „access_denied” kończą logowanie błędem.
 *
 * @returns Tokeny logowania z terminem ważności.
 * @throws DanacoError, gdy logowanie wygasło, zostało odrzucone, przerwane albo odpowiedź jest niepoprawna.
 */
async function pollDeviceToken(env: EnvSource, authorization: DeviceAuthorization, deps: PollDeps = {}): Promise<StoredLogin> {
  const fetchFunction = deps.fetch ?? fetch;
  const now = deps.now ?? Date.now;
  const sleep = deps.sleep ?? defaultSleep;
  const deadline = now() + authorization.expiresIn * 1000;
  let interval = authorization.interval;
  const url = apiUrl(env, "authToken");
  while (now() < deadline) {
    await sleep(interval * 1000, deps.signal);
    if (deps.signal?.aborted === true) throw new DanacoError("ERR_LOGIN_ABORTED", "logowanie zostało przerwane");
    const { status, body } = await postJson(fetchFunction, url, { device_code: authorization.deviceCode });
    const failure = text(body["error"]);
    if (failure === undefined && status >= 200 && status < 300) return loginFromTokens(body, now());
    if (failure === "authorization_pending") continue;
    if (failure === "slow_down") {
      interval += SLOW_DOWN_STEP_SECONDS;
      continue;
    }
    if (failure === "expired_token") throw new DanacoError("ERR_LOGIN_EXPIRED", "kod logowania wygasł: uruchom ponownie `danaco-code login`");
    if (failure === "access_denied") throw new DanacoError("ERR_LOGIN_DENIED", "logowanie zostało odrzucone w przeglądarce");
    throw new DanacoError("ERR_LOGIN_FAILED", `interfejs danaco-code odrzucił logowanie (kod ${status})`);
  }
  throw new DanacoError("ERR_LOGIN_EXPIRED", "kod logowania wygasł: uruchom ponownie `danaco-code login`");
}

/** Ten wynik odnowienia rozróżnia odnowione tokeny od odrzucenia tokenu odświeżania przez interfejs. */
type RefreshOutcome = { kind: "refreshed"; login: StoredLogin } | { kind: "rejected" };

/**
 * Funkcja odnawia token dostępu na podstawie tokenu odświeżania.
 *
 * @returns Odnowione tokeny albo „rejected”, gdy interfejs odrzucił token odświeżania (kody 400 i 401).
 * @throws DanacoError, gdy interfejs jest nieosiągalny albo zwraca błąd serwera.
 */
async function refreshLogin(env: EnvSource, current: StoredLogin, fetchFunction: HttpFetch = fetch, now: () => number = Date.now): Promise<RefreshOutcome> {
  const { status, body } = await postJson(fetchFunction, apiUrl(env, "authRefresh"), { refresh_token: current.refreshToken });
  if (status === 400 || status === 401 || status === 403) return { kind: "rejected" };
  if (status < 200 || status >= 300) throw new DanacoError("ERR_LOGIN_REFRESH_FAILED", `interfejs danaco-code nie odnowił tokenu (kod ${status})`);
  return { kind: "refreshed", login: loginFromTokens(body, now(), current) };
}

/** Funkcja unieważnia logowanie po stronie interfejsu; niepowodzenie nie jest błędem, bo lokalne poświadczenia i tak są usuwane. */
async function revokeLogin(env: EnvSource, token: string, refreshToken: string | undefined, fetchFunction: HttpFetch = fetch): Promise<boolean> {
  try {
    const { status } = await postJson(fetchFunction, apiUrl(env, "authLogout"), refreshToken === undefined ? {} : { refresh_token: refreshToken }, { Authorization: `Bearer ${token}` });
    return status >= 200 && status < 300;
  } catch {
    return false;
  }
}

/** Funkcja odczytuje dane użytkownika tokenu; zwraca null, gdy interfejs odrzuca token albo jest nieosiągalny. */
async function fetchUserProfile(env: EnvSource, token: string, fetchFunction: HttpFetch = fetch): Promise<UserProfile | null> {
  try {
    const response = await fetchFunction(apiUrl(env, "authMe"), { method: "GET", headers: { Accept: "application/json", Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
    if (!response.ok) return null;
    const parsed: unknown = await response.json().catch(() => null);
    return isRecord(parsed) ? userProfile(parsed) : null;
  } catch {
    return null;
  }
}

export { fetchUserProfile, loginFromTokens, pollDeviceToken, refreshLogin, revokeLogin, startDeviceLogin };
export type { DeviceAuthorization, DeviceFailure, HttpFetch, PollDeps, RefreshOutcome };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
