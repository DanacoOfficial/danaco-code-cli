// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0

import { accessSync, constants, readFileSync, statSync } from "node:fs";
import { isIP } from "node:net";
import { isAbsolute } from "node:path";
import type { CloudSettings } from "./settings.ts";

type Endpoint = { kind: "unix"; path: string; text: string } | { kind: "tcp" | "tls"; host: string; port: number; text: string };

type Parsed<T> = { value: T; reason?: undefined } | { value?: undefined; reason: string };

const LOOPBACK_ADDRESS = /^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/;
const PORT_MAX = 65535;

function isLoopback(host: string): boolean {
  const bare = host.replace(/^\[|\]$/g, "");
  return bare === "::1" || (isIP(bare) === 4 && LOOPBACK_ADDRESS.test(bare));
}

function networkEndpoint(url: URL, kind: "tcp" | "tls", text: string): Parsed<Endpoint> {
  const port = Number(url.port);
  if (url.hostname === "") return { reason: "adres " + text + " nie podaje hosta" };
  if (!Number.isInteger(port) || port < 1 || port > PORT_MAX) return { reason: "adres " + text + " nie podaje portu" };
  if (kind === "tcp" && !isLoopback(url.hostname)) return { reason: "transport tcp:// działa tylko na pętli zwrotnej (127.0.0.1 albo [::1]); połączenie zdalne wymaga tls://" };
  return { value: { kind, host: url.hostname.replace(/^\[|\]$/g, ""), port, text } };
}

/** Punkt połączenia `unix:///ścieżka.sock`, `tls://host:port` albo `tcp://127.0.0.1:port`; inny zapis jest powodem niedostępności. */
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

/** Token z pliku; treść nigdy nie trafia do powodu niedostępności. */
function readToken(path: string, variable: string): Parsed<string> {
  if (path === "") return { reason: "transport wymaga tokenu, a " + variable + " są puste" };
  try {
    const token = readFileSync(path, "utf8").trim();
    return token === "" ? { reason: "plik tokenu " + path + " jest pusty" } : { value: token };
  } catch {
    return { reason: "plik tokenu " + path + " nieczytelny" };
  }
}

function readCertificates(path: string): Parsed<string> {
  if (path === "") return { value: "" };
  try {
    return { value: readFileSync(path, "utf8") };
  } catch {
    return { reason: "plik certyfikatów CA " + path + " nieczytelny" };
  }
}

/** Gniazdo uniksowe istnieje, jest gniazdem i konto Code CLI może do niego pisać. */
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

interface Target {
  endpoint: Endpoint;
  token: string;
  ca: string;
  serverName: string;
}

type Resolved = { target: Target; reasons?: undefined } | { target?: undefined; reasons: string[] };

/** Punkt połączenia, token (tls i tcp) i certyfikaty CA (tls) środowiska albo powody niedostępności chmury. */
function resolveTarget(settings: CloudSettings): Resolved {
  const parsed = parseEndpoint(settings.endpoint);
  if (parsed.value === undefined) return { reasons: [parsed.reason + " (" + settings.prefix + "ENDPOINT)"] };
  const endpoint = parsed.value;
  if (endpoint.kind === "unix") {
    const reason = socketReason(endpoint.path);
    return reason === "" ? { target: { endpoint, token: "", ca: "", serverName: "" } } : { reasons: [reason + " (" + settings.prefix + "ENDPOINT)"] };
  }
  const token = readToken(settings.tokenFile, settings.prefix + "TOKEN_FILE i DANACO_VM_CLOUD_TOKEN_FILE");
  const ca = endpoint.kind === "tls" ? readCertificates(settings.caFile) : { value: "" };
  if (token.value === undefined || ca.value === undefined) return { reasons: [token.reason, ca.reason].filter((reason): reason is string => reason !== undefined) };
  return { target: { endpoint, token: token.value, ca: ca.value, serverName: settings.serverName } };
}

export { isLoopback, parseEndpoint, readToken, socketReason, resolveTarget };
export type { Endpoint, Parsed, Target, Resolved };
