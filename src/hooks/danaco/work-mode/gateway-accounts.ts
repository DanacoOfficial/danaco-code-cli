// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// Danaco Code — moduł work-mode/gateway-accounts.
//
// Odpowiedzialność: moduł pobiera widok kont modelu z bramy API i przekształca go w wiersze kont na
// potrzeby raportów kont i kosztów. Poświadczenie dostępu wysyłane jest wyłącznie na adres pętli
// zwrotnej, a błędy pobrania są rozpoznawane i opisywane.
//
// Zależności: biblioteka standardowa node:http, moduł config (grupy zmiennych), typ HookMessages,
// moduł gate/python oraz moduł work-mode/python-value.
//
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Holding Group Sp. z o.o.

import { request } from "node:http";
import { defineGroup, readGroup } from "../../../config/index.ts";
import type { EnvSource } from "../../../config/index.ts";
import type { HookMessages } from "../messages.ts";
import { compareText } from "../gate/python.ts";
import { PythonFloat, isPyDict, pyNumber, pyStr, pyTruthy } from "./python-value.ts";
import type { PyDict, PyValue } from "./python-value.ts";
import { parsePythonJson } from "./python-value.ts";

/**
 * Grupa GATEWAY: adres i poświadczenie sesji, czas oczekiwania oraz wzorzec ścieżki launchera.
 */
const GATEWAY = defineGroup("GATEWAY", {
  BASE_URL: { kind: "optional" },
  CREDENTIAL: { kind: "optional" },
  ACCOUNTS_TIMEOUT_S: { kind: "number", fallback: 5.0 },
  LAUNCHER_PATH_PATTERN: { kind: "string", fallback: "/{server}/danaco-services/danaco-code-cli/bin/danaco-code-cli-launcher" },
});

/** Zasobowa część adresu widoku kont bramy. */
const ACCOUNTS_PATH = "/gateway/accounts";
/** Dozwolone nazwy hostów pętli zwrotnej, na które wolno wysłać poświadczenie. */
const LOOPBACK_HOSTS: readonly string[] = ["127.0.0.1", "::1", "localhost"];
/** Rozpoznawane stany kont wykorzystywane do odczytu nazw stanów z katalogu komunikatów. */
const STATE_KEYS: readonly string[] = ["ok", "limited", "error", "replace", "denied"];

/**
 * Wyjątek sygnalizujący brak widoku kont wraz z kodem przyczyny, który przyjmuje wartości:
 * brak konfiguracji, niepoprawny adres, brak połączenia, niepoprawna odpowiedź albo kod odpowiedzi.
 */
class GatewayError extends Error {
  readonly reason: string;

  /**
   * Tworzy wyjątek braku widoku kont.
   *
   * @param reason Kod przyczyny braku widoku kont.
   */
  constructor(reason: string) {
    super(reason);
    this.reason = reason;
  }
}

/** Nazwy stanów kont z katalogu komunikatów. */
function accountStateNames(messages: HookMessages): Record<string, string> {
  const names: Record<string, string> = {};
  for (const key of STATE_KEYS) names[key] = messages.text(`work_mode.gateway.state_${key}`);
  return names;
}

/** Opis przyczyny braku widoku kont. */
function describeError(messages: HookMessages, reason: string): string {
  if (reason.startsWith("http:")) {
    const code = reason.slice(5);
    return messages.text(`work_mode.gateway.view_error.${code === "404" ? "http_404" : "http_other"}`, { code });
  }
  return messages.text(`work_mode.gateway.view_error.${reason}`);
}

/**
 * Nazwa hosta adresu jak `urlsplit(...).hostname`: bez danych logowania, portu i nawiasów, małymi
 * literami.
 */
function hostnameOf(base: string): { scheme: string; hostname: string | null } {
  const match = /^([A-Za-z][A-Za-z0-9+.-]*):(.*)$/s.exec(base);
  if (!match) return { scheme: "", hostname: null };
  const rest = match[2] as string;
  if (!rest.startsWith("//")) return { scheme: (match[1] as string).toLowerCase(), hostname: null };
  const netloc = /^\/\/([^/?#]*)/.exec(rest)?.[1] ?? "";
  const host = netloc.slice(netloc.lastIndexOf("@") + 1);
  const bracket = /^\[([^\]]*)\]/.exec(host);
  const name = bracket ? (bracket[1] as string) : host.split(":")[0];
  return { scheme: (match[1] as string).toLowerCase(), hostname: name ? name.toLowerCase() : null };
}

/**
 * Pobiera odpowiedź bramy bez proxy i bez przekierowań; błąd sieci to `unreachable`, kod
 * niepomyślny `http:<kod>`.
 */
function fetchAccounts(url: string, credential: string, timeoutSeconds: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const outgoing = request(url, { method: "GET", headers: { Authorization: "Bearer " + credential, Accept: "application/json" } }, (response) => {
      const code = response.statusCode ?? 0;
      if (code < 200 || code > 299) {
        response.resume();
        reject(new GatewayError(`http:${String(code)}`));
        return;
      }
      const chunks: Buffer[] = [];
      response.on("data", (chunk: Buffer) => chunks.push(chunk));
      response.on("end", () => resolve(Buffer.concat(chunks)));
      response.on("error", () => reject(new GatewayError("unreachable")));
    });
    outgoing.setTimeout(timeoutSeconds * 1000, () => outgoing.destroy(new Error("timeout")));
    outgoing.on("error", () => reject(new GatewayError("unreachable")));
    outgoing.end();
  });
}

/** Widok kont z bramy API; poświadczenie jest wysyłane wyłącznie na adres pętli zwrotnej. */
async function gatewayView(env: EnvSource, timeoutSeconds?: number): Promise<PyDict> {
  const values = readGroup(GATEWAY, env);
  const base = values.BASE_URL ?? "";
  const credential = values.CREDENTIAL ?? "";
  if (!base || !credential) throw new GatewayError("environment");
  const parts = hostnameOf(base);
  if (parts.scheme !== "http" || parts.hostname === null || !LOOPBACK_HOSTS.includes(parts.hostname)) throw new GatewayError("address");
  const body = await fetchAccounts(base.replace(/\/+$/, "") + ACCOUNTS_PATH, credential, timeoutSeconds ?? values.ACCOUNTS_TIMEOUT_S);
  let data: PyValue;
  try {
    data = parsePythonJson(new TextDecoder("utf-8", { fatal: true }).decode(body));
  } catch {
    throw new GatewayError("response");
  }
  if (!isPyDict(data) || !isPyDict(data["accounts"] as PyValue)) throw new GatewayError("response");
  return data;
}

/**
 * Widok kont i opis błędu: przy powodzeniu opis jest pusty, przy błędzie widok ma wartość null.
 */
async function accountsSnapshot(env: EnvSource, messages: HookMessages): Promise<[PyDict | null, string]> {
  try {
    return [await gatewayView(env), ""];
  } catch (failure) {
    if (failure instanceof GatewayError) return [null, describeError(messages, failure.reason)];
    throw failure;
  }
}

/** Czy wartość jest liczbą (`int` lub `float`, także wartością logiczną). */
function isNumberValue(value: PyValue | undefined): boolean {
  return typeof value === "number" || typeof value === "boolean" || value instanceof PythonFloat;
}

/**
 * Przekształca widok kont z bramy w uporządkowane wiersze kont.
 *
 * @param view Widok kont pobrany z bramy.
 * @returns Tablica wierszy kont zawierających stan, zużycie tygodniowe, termin odnowienia oraz kod
 *   odpowiedzi.
 */
function rowsOfAccounts(view: PyDict): PyDict[] {
  const accounts = view["accounts"] as PyDict;
  const checked: PyValue[] = [];
  for (const entry of Object.values(accounts)) {
    if (isPyDict(entry) && isNumberValue(entry["checked_at"])) checked.push(entry["checked_at"] as PyValue);
  }
  let latest: PyValue | null = null;
  for (const value of checked) if (latest === null || pyNumber(value) > pyNumber(latest)) latest = value;
  const rows: PyDict[] = [];
  for (const account of Object.keys(accounts).sort(compareText)) {
    const raw = accounts[account] as PyValue;
    const entry: PyDict = isPyDict(raw) ? raw : {};
    const renewal = entry["state"] === "limited" ? entry["reset"] : entry["reset_7d"];
    rows.push({
      konto: account,
      stan: pyStr(pyTruthy(entry["state"]) ? entry["state"] : "-"),
      util_7d: entry["util_7d"] ?? null,
      odnowienie: renewal ?? null,
      http: entry["http"] ?? null,
      zmierzono: checked.length > 0 ? (latest as PyValue) : null,
      szczegol: pyTruthy(entry["detail"]) ? (entry["detail"] as PyValue) : "",
      miesiac: pyTruthy(entry["month"]) ? (entry["month"] as PyValue) : {},
      dzien: pyTruthy(entry["day"]) ? (entry["day"] as PyValue) : {},
    });
  }
  return rows;
}

/** Wiersze kont z bramy; lista pusta, gdy brama nie odpowiada. */
async function accountsState(env: EnvSource, messages: HookMessages): Promise<PyDict[]> {
  const [view] = await accountsSnapshot(env, messages);
  return view && pyTruthy(view) ? rowsOfAccounts(view) : [];
}

export { GATEWAY, ACCOUNTS_PATH, GatewayError, accountStateNames, describeError, gatewayView, accountsSnapshot, rowsOfAccounts, accountsState };

// Copyright (c) 2026 Danaco Holding Group Sp. z o.o. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe; wykorzystanie i redystrybucja wyłącznie na podstawie odrębnej licencji.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
