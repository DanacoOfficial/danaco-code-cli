// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/tools/native/vm/cloud/endpoint.ts
// Responsibility:   Moduł endpoint.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0
// License:          see the LICENSE file or https://www.danaco-group.pl

/**
 * Moduł: native/vm/cloud/endpoint — rozpoznanie i weryfikacja adresu usługi pul chmurowych.
 *
 * Odpowiedzialność: moduł rozpoznaje adres usługi w postaci gniazda uniksowego albo adresu sieciowego z
 * transportem szyfrowanym lub lokalnym, weryfikuje jego poprawność i dostępność, odczytuje token oraz
 * certyfikaty i składa cel połączenia albo zwraca przyczyny niedostępności puli.
 *
 * Zależności: moduł korzysta z operacji systemu plików i sieci środowiska uruchomieniowego oraz z typu
 * ustawień puli chmurowej.
 *
 * Autor: Danaco Official — Danaco Agent.
 * Wersja: 1.1.0.
 * Licencja: oprogramowanie własnościowe Danaco; wszelkie prawa zastrzeżone.
 */

import { accessSync, constants, readFileSync, statSync } from "node:fs";
import { isIP } from "node:net";
import { isAbsolute } from "node:path";
import type { CloudSettings } from "./settings.ts";

/**
 * To rozpoznany adres usługi. Wariant gniazda uniksowego niesie ścieżkę gniazda, a wariant sieciowy host oraz
 * port wraz z transportem szyfrowanym albo lokalnym; pole `text` zawiera znormalizowany zapis adresu.
 */
type Endpoint = { kind: "unix"; path: string; text: string } | { kind: "tcp" | "tls"; host: string; port: number; text: string };

/** To wynik rozpoznania wartości: wariant z wartością przy powodzeniu albo wariant z przyczyną przy niepowodzeniu. */
type Parsed<T> = { value: T; reason?: undefined } | { value?: undefined; reason: string };

const LOOPBACK_ADDRESS = /^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/;
const PORT_MAX = 65535;

/**
 * Sprawdza, czy host wskazuje pętlę zwrotną w wersji IPv4 albo IPv6.
 *
 * @param host Zapis hosta, opcjonalnie ujęty w nawiasy kwadratowe.
 * @returns Prawda, gdy host wskazuje pętlę zwrotną.
 */
function isLoopback(host: string): boolean {
  const bare = host.replace(/^\[|\]$/g, "");
  return bare === "::1" || (isIP(bare) === 4 && LOOPBACK_ADDRESS.test(bare));
}

/**
 * Rozpoznaje sieciowy adres usługi na podstawie adresu URL, weryfikując obecność hosta i portu oraz
 * dopuszczając transport lokalny wyłącznie na pętli zwrotnej.
 *
 * @param url Adres URL źródłowy.
 * @param kind Rodzaj transportu sieciowego: szyfrowany albo lokalny.
 * @param text Znormalizowany zapis adresu.
 * @returns Rozpoznany adres sieciowy albo przyczyna niepoprawności.
 */
function networkEndpoint(url: URL, kind: "tcp" | "tls", text: string): Parsed<Endpoint> {
  const port = Number(url.port);
  if (url.hostname === "") return { reason: "adres " + text + " nie podaje hosta" };
  if (!Number.isInteger(port) || port < 1 || port > PORT_MAX) return { reason: "adres " + text + " nie podaje portu" };
  if (kind === "tcp" && !isLoopback(url.hostname)) return { reason: "transport tcp:// działa tylko na pętli zwrotnej (127.0.0.1 albo [::1]); połączenie zdalne wymaga tls://" };
  return { value: { kind, host: url.hostname.replace(/^\[|\]$/g, ""), port, text } };
}

/**
 * Rozpoznaje adres usługi zapisany jako gniazdo uniksowe, adres z transportem szyfrowanym albo adres z
 * transportem lokalnym na pętli zwrotnej; inny zapis stanowi przyczynę niedostępności.
 *
 * @param text Zapis adresu usługi.
 * @returns Rozpoznany adres albo przyczyna niepoprawności zapisu.
 */
function parseEndpoint(text: string): Parsed<Endpoint> {
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    return { reason: "niepoprawny adres " + JSON.stringify(text) };
  }
  if (url.username !== "" || url.password !== "") return { reason: "adres nie może zawierać poświadczeń; token podaje plik tokenu" };
  if (url.protocol === "unix:") {
    const path = decodeURIComponent(url.pathname);
    if (url.hostname !== "" || !isAbsolute(path)) return { reason: "adres unix:// wymaga ścieżki bezwzględnej gniazda (unix:///ścieżka.sock)" };
    return { value: { kind: "unix", path, text: "unix://" + path } };
  }
  const clean = url.protocol + "//" + url.host;
  if (url.protocol === "tls:" || url.protocol === "tcp:") return networkEndpoint(url, url.protocol === "tls:" ? "tls" : "tcp", clean);
  return { reason: "nieobsługiwany transport " + url.protocol + " (unix://, tls://, tcp://)" };
}

/**
 * Odczytuje token z pliku; jego treść nigdy nie jest umieszczana w przyczynie niedostępności.
 *
 * @param path Ścieżka pliku tokenu.
 * @param variable Nazwa zmiennych wskazujących plik tokenu, używana w przyczynie niedostępności.
 * @returns Odczytany token albo przyczyna jego braku lub nieczytelności.
 */
function readToken(path: string, variable: string): Parsed<string> {
  if (path === "") return { reason: "transport wymaga tokenu, a " + variable + " są puste" };
  try {
    const token = readFileSync(path, "utf8").trim();
    return token === "" ? { reason: "plik tokenu " + path + " jest pusty" } : { value: token };
  } catch {
    return { reason: "plik tokenu " + path + " nieczytelny" };
  }
}

/**
 * Odczytuje zawartość pliku certyfikatów; pusta ścieżka oznacza brak certyfikatów i daje wartość pustą.
 *
 * @param path Ścieżka pliku certyfikatów.
 * @returns Zawartość pliku certyfikatów albo przyczyna jego nieczytelności.
 */
function readCertificates(path: string): Parsed<string> {
  if (path === "") return { value: "" };
  try {
    return { value: readFileSync(path, "utf8") };
  } catch {
    return { reason: "plik certyfikatów CA " + path + " nieczytelny" };
  }
}

/**
 * Sprawdza, czy gniazdo uniksowe istnieje, jest gniazdem oraz czy konto bieżące ma do niego prawo zapisu.
 *
 * @param path Ścieżka gniazda uniksowego.
 * @returns Pusty ciąg przy spełnieniu warunków albo opis przyczyny niedostępności gniazda.
 */
function socketReason(path: string): string {
  const stat = statSync(path, { throwIfNoEntry: false });
  if (stat === undefined) return "brak gniazda " + path;
  if (!stat.isSocket()) return path + " nie jest gniazdem";
  try {
    accessSync(path, constants.R_OK | constants.W_OK);
    return "";
  } catch {
    return "brak dostępu do gniazda " + path + " (konto bez uprawnień grupy gniazda)";
  }
}

/** To cel połączenia z usługą: rozpoznany adres, token, certyfikaty oraz oczekiwana nazwa serwera. */
interface Target {
  endpoint: Endpoint;
  token: string;
  ca: string;
  serverName: string;
}

/** To wynik składania celu połączenia: wariant z celem przy powodzeniu albo wariant z listą przyczyn przy niepowodzeniu. */
type Resolved = { target: Target; reasons?: undefined } | { target?: undefined; reasons: string[] };

/**
 * Składa cel połączenia z usługą puli chmurowej: rozpoznaje adres, a dla transportu sieciowego odczytuje token
 * oraz certyfikaty, albo zwraca listę przyczyn niedostępności puli.
 *
 * @param settings Ustawienia puli chmurowej wskazujące adres oraz ścieżki plików tokenu i certyfikatów.
 * @returns Cel połączenia przy powodzeniu albo lista przyczyn niedostępności.
 */
function resolveTarget(settings: CloudSettings): Resolved {
  if (settings.endpoint === "") return { reasons: ["adres usługi chmury nie jest skonfigurowany; ustaw " + settings.prefix + "ENDPOINT (unix://, tls:// albo tcp://)"] };
  const parsed = parseEndpoint(settings.endpoint);
  if (parsed.value === undefined) return { reasons: [parsed.reason + " (" + settings.prefix + "ENDPOINT)"] };
  const endpoint = parsed.value;
  if (endpoint.kind === "unix") {
    const reason = socketReason(endpoint.path);
    return reason === "" ? { target: { endpoint, token: "", ca: "", serverName: "" } } : { reasons: [reason + " (" + settings.prefix + "ENDPOINT)"] };
  }
  const token = readToken(settings.tokenFile, settings.prefix + "TOKEN_FILE i DANACO_CODE_CLI_VM_CLOUD_TOKEN_FILE");
  const ca = endpoint.kind === "tls" ? readCertificates(settings.caFile) : { value: "" };
  if (token.value === undefined || ca.value === undefined) return { reasons: [token.reason, ca.reason].filter((reason): reason is string => reason !== undefined) };
  return { target: { endpoint, token: token.value, ca: ca.value, serverName: settings.serverName } };
}

export { isLoopback, parseEndpoint, readToken, socketReason, resolveTarget };
export type { Endpoint, Parsed, Target, Resolved };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
