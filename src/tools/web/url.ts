// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł adresu i polityki sieci. Odpowiada za kontrolę i normalizację adresu, rozpoznanie adresów
// IP niepublicznych (ochrona SSRF, także IPv4 ukrytych w IPv6), listę odrzucanych hostów,
// rozwiązywanie nazw z limitem czasu oraz nagłówki żądania z listy dozwolonej.

import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import { sleep } from "../../shared/index.ts";
import type { Clock } from "../../shared/index.ts";
import type { FetchConfig } from "./config.ts";

// --- Błąd operacji sieciowej ---
/**
 * Błąd transportu i polityki sieci. `code` pochodzi z listy kodów rdzenia (invalid_argument,
 * ssrf_blocked, not_found, network, loop, binary, no_match); `retryable` oznacza błąd przejściowy.
 */
class WebError extends Error {
  readonly code: string;
  readonly hint: string;
  readonly retryable: boolean;

  /** Błąd z kodem rdzenia, komunikatem, podpowiedzią i znacznikiem błędu przejściowego. */
  constructor(code: string, message: string, hint = "", retryable = false) {
    super(message);
    this.name = "WebError";
    this.code = code;
    this.hint = hint;
    this.retryable = retryable;
  }
}

/** Podpowiedź dołączana do każdej blokady adresu. */
const NO_BYPASS_HINT = "Do not look for a workaround.";

// --- Adres docelowy ---
/**
 * Adres po kontroli i normalizacji: host w ASCII (IDNA) małymi literami bez nawiasów IPv6, port
 * jawny, ścieżka z zapytaniem oraz postać znormalizowana bez fragmentu.
 */
interface Target {
  scheme: string;
  host: string;
  port: number;
  pathQuery: string;
  url: string;
}

/** Nagłówki żądania dozwolone w polu `headers` (bez Authorization, Cookie i podobnych). */
const ALLOWED_HEADERS = ["accept", "accept-language", "cache-control", "if-none-match", "if-modified-since", "range", "referer", "user-agent"] as const;

/** Nazwy hostów usług metadanych chmury blokowane bez rozwiązywania. */
const METADATA_HOSTS = ["metadata.google.internal", "metadata.goog", "metadata", "instance-data", "instance-data.ec2.internal", "metadata.azure.internal"];

/** Znak sterujący ASCII niedopuszczalny w adresie i wartości nagłówka. */
const CONTROL_CHAR = /[\x00-\x1f\x7f]/;

/**
 * Sprawdza i rozkłada adres: długość, znaki sterujące, schemat http/https, obecność hosta, brak
 * danych uwierzytelniających; zwraca znormalizowany `Target` albo rzuca `WebError`
 * invalid_argument.
 */
function parseUrl(raw: unknown, maxLength: number): Target {
  if (typeof raw !== "string" || raw.trim().length === 0)
    throw new WebError("invalid_argument", "Field url is required.", 'Provide a full address, e.g. url="https://example.org/".');
  const text = raw.trim();
  if (text.length > maxLength) throw new WebError("invalid_argument", "The address is longer than " + maxLength + " characters.");
  if (CONTROL_CHAR.test(text)) throw new WebError("invalid_argument", "The address contains control characters.");
  const schemeMatch = /^([a-zA-Z][a-zA-Z0-9+.-]*):/.exec(text);
  const scheme = schemeMatch?.[1]?.toLowerCase() ?? "";
  if (scheme !== "http" && scheme !== "https") throw new WebError("invalid_argument", "Only http and https addresses are allowed.");
  const authority = text.slice(scheme.length + 3).split(/[/?#]/, 1)[0] ?? "";
  if (authority.includes("@")) throw new WebError("invalid_argument", "An address with credentials is not allowed.");
  let parsed: URL;
  try {
    parsed = new URL(text.replace(/ /g, "%20"));
  } catch {
    throw new WebError("invalid_argument", "The address is invalid.");
  }
  let host = parsed.hostname.toLowerCase();
  if (host.startsWith("[") && host.endsWith("]")) host = host.slice(1, -1);
  else host = host.replace(/\.+$/, "");
  if (!host) throw new WebError("invalid_argument", "The address has no host name.");
  const defaultPort = scheme === "https" ? 443 : 80;
  const port = parsed.port ? Number(parsed.port) : defaultPort;
  const pathQuery = (parsed.pathname || "/") + parsed.search;
  const shownHost = host.includes(":") ? "[" + host + "]" : host;
  const url = scheme + "://" + shownHost + (port === defaultPort ? "" : ":" + port) + pathQuery;
  return { scheme, host, port, pathQuery, url };
}

// --- Rozpoznanie adresów IP niepublicznych ---
/** Adres IPv4 jako liczba 32-bitowa albo IPv6 jako BigInt 128-bitowy. */
type IpValue = { v: 4; n: number } | { v: 6; n: bigint };

/**
 * Zamienia tekst adresu IPv4 albo IPv6 na wartość liczbową; `undefined` dla tekstu niebędącego
 * adresem.
 */
function ipValue(text: string): IpValue | undefined {
  const kind = isIP(text);
  if (kind === 4) {
    const parts = text.split(".").map(Number);
    return { v: 4, n: ((parts[0]! << 24) >>> 0) + (parts[1]! << 16) + (parts[2]! << 8) + parts[3]! };
  }
  if (kind !== 6) return undefined;
  let body = text.split("%")[0]!;
  let tail = 0n;
  const dotted = /:(\d+\.\d+\.\d+\.\d+)$/.exec(body);
  if (dotted) {
    const v4 = ipValue(dotted[1]!);
    if (v4 === undefined || v4.v !== 4) return undefined;
    tail = BigInt(v4.n);
    body = body.slice(0, dotted.index) + ":0:0";
  }
  const [head, rest] = body.split("::");
  const headParts = head ? head.split(":") : [];
  const restParts = rest ? rest.split(":") : [];
  const missing = 8 - headParts.length - restParts.length;
  const groups = [...headParts, ...Array.from({ length: rest === undefined ? 0 : missing }, () => "0"), ...restParts];
  if (groups.length !== 8) return undefined;
  let n = 0n;
  for (const group of groups) n = (n << 16n) | BigInt(parseInt(group, 16));
  if (dotted) n = (n & ~0xffffffffn) | tail;
  return { v: 6, n };
}

/** Czy wartość IPv4 należy do sieci `base/prefix`. */
function in4(n: number, base: string, prefix: number): boolean {
  const b = ipValue(base);
  if (b === undefined || b.v !== 4) return false;
  const maskBits = prefix === 0 ? 0 : (0xffffffff << (32 - prefix)) >>> 0;
  return ((n & maskBits) >>> 0) === ((b.n & maskBits) >>> 0);
}

/** Czy wartość IPv6 należy do sieci `base/prefix`. */
function in6(n: bigint, base: string, prefix: number): boolean {
  const b = ipValue(base);
  if (b === undefined || b.v !== 6) return false;
  const shift = BigInt(128 - prefix);
  return n >> shift === b.n >> shift;
}

/** Sieci usług metadanych chmury w IPv4. */
const METADATA_V4: Array<[string, number]> = [["169.254.169.254", 32], ["169.254.170.2", 32], ["169.254.169.123", 32], ["100.100.100.200", 32], ["192.0.0.192", 32], ["168.63.129.16", 32]];
/** Sieci usług metadanych chmury w IPv6. */
const METADATA_V6: Array<[string, number]> = [["fd00:ec2::254", 128], ["fd00:ec2::23", 128]];

/** Sieci IPv4 prywatne w rozumieniu rejestru IANA (jak `ipaddress.is_private`). */
const PRIVATE_V4: Array<[string, number]> = [["0.0.0.0", 8], ["10.0.0.0", 8], ["127.0.0.0", 8], ["169.254.0.0", 16], ["172.16.0.0", 12], ["192.0.0.0", 29], ["192.0.0.170", 31], ["192.0.2.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15], ["198.51.100.0", 24], ["203.0.113.0", 24], ["240.0.0.0", 4], ["255.255.255.255", 32]];

/** Sieci IPv6 prywatne (bez wyjątków 2001::/23 uznanych za publiczne). */
const PRIVATE_V6: Array<[string, number]> = [["::1", 128], ["::", 128], ["::ffff:0:0", 96], ["64:ff9b:1::", 48], ["100::", 64], ["2001::", 23], ["2001:db8::", 32], ["2001:10::", 28], ["fc00::", 7], ["fe80::", 10]];

/** Podsieci 2001::/23 zarejestrowane jako publicznie osiągalne. */
const PUBLIC_V6_EXCEPTIONS: Array<[string, number]> = [["2001:1::1", 128], ["2001:1::2", 128], ["2001:3::", 32], ["2001:4:112::", 48], ["2001:20::", 28], ["2001:30::", 28]];

/** Powód odrzucenia adresu IPv4 albo pusty napis dla adresu publicznego. */
function reason4(n: number): string {
  if (METADATA_V4.some(([base, prefix]) => in4(n, base, prefix))) return "cloud metadata address";
  if (in4(n, "127.0.0.0", 8)) return "loopback address";
  if (in4(n, "169.254.0.0", 16)) return "link-local address";
  if (n === 0) return "unspecified address";
  if (in4(n, "224.0.0.0", 4)) return "multicast address";
  if (PRIVATE_V4.some(([base, prefix]) => in4(n, base, prefix))) return "private address";
  if (in4(n, "240.0.0.0", 4)) return "reserved address";
  if (in4(n, "100.64.0.0", 10)) return "non-public address";
  return "";
}

/** Adresy IPv4 ukryte w IPv6: mapowany, 6to4, Teredo, NAT64, zgodny z IPv4. */
function embedded4(n: bigint): number[] {
  const found: number[] = [];
  const low32 = Number(n & 0xffffffffn);
  if (in6(n, "::ffff:0:0", 96)) found.push(low32);
  if (in6(n, "2002::", 16)) found.push(Number((n >> 80n) & 0xffffffffn));
  if (in6(n, "2001::", 32)) {
    found.push(Number((n >> 64n) & 0xffffffffn));
    found.push(Number((~n) & 0xffffffffn));
  }
  if (in6(n, "64:ff9b::", 96) || n >> 32n === 0n) found.push(low32);
  return found;
}

/** Powód odrzucenia adresu IPv6 (bez adresów ukrytych) albo pusty napis dla adresu publicznego. */
function reason6(n: bigint): string {
  if (METADATA_V6.some(([base, prefix]) => in6(n, base, prefix))) return "cloud metadata address";
  if (n === 1n) return "loopback address";
  if (in6(n, "fe80::", 10)) return "link-local address";
  if (n === 0n) return "unspecified address";
  if (in6(n, "ff00::", 8)) return "multicast address";
  if (PUBLIC_V6_EXCEPTIONS.some(([base, prefix]) => in6(n, base, prefix))) return "";
  if (in6(n, "::ffff:0:0", 96)) return "";
  if (PRIVATE_V6.some(([base, prefix]) => in6(n, base, prefix))) return "private address";
  if (!in6(n, "2000::", 3)) return "reserved address";
  return "";
}

/**
 * Powód odrzucenia adresu IP albo pusty napis, gdy adres jest publiczny. Dla IPv6 sprawdza także
 * adresy IPv4 ukryte w adresie; tekst niebędący adresem IP daje „invalid address”.
 */
function blockedReason(address: string): string {
  const ip = ipValue(address);
  if (ip === undefined) return "invalid address";
  if (ip.v === 4) return reason4(ip.n);
  const own = reason6(ip.n);
  if (own) return own;
  for (const candidate of embedded4(ip.n)) {
    const reason = reason4(candidate);
    if (reason) return reason;
  }
  return "";
}

// --- Lista odrzucanych hostów ---
/** Rozkłada wpis `adres/prefiks` albo sam adres na wartość i prefiks; `undefined` dla nazwy. */
function parseNetwork(entry: string): { ip: IpValue; prefix: number } | undefined {
  const [addressText, prefixText] = entry.split("/");
  const ip = ipValue(addressText ?? "");
  if (ip === undefined) return undefined;
  const bits = ip.v === 4 ? 32 : 128;
  const prefix = prefixText === undefined ? bits : Number(prefixText);
  if (!Number.isInteger(prefix) || prefix < 0 || prefix > bits) return undefined;
  return { ip, prefix };
}

/** Czy adres IP należy do sieci wpisu (wersje IP muszą się zgadzać). */
function inNetwork(address: string, network: { ip: IpValue; prefix: number }): boolean {
  const ip = ipValue(address);
  if (ip === undefined || ip.v !== network.ip.v) return false;
  if (ip.v === 4 && network.ip.v === 4) {
    const maskBits = network.prefix === 0 ? 0 : (0xffffffff << (32 - network.prefix)) >>> 0;
    return ((ip.n & maskBits) >>> 0) === ((network.ip.n & maskBits) >>> 0);
  }
  if (ip.v === 6 && network.ip.v === 6) {
    const shift = BigInt(128 - network.prefix);
    return ip.n >> shift === network.ip.n >> shift;
  }
  return false;
}

/** Czy host (po nazwie) albo któryś z jego adresów pasuje do wpisów listy odrzuconych. */
function deniedMatch(host: string, ips: string[], denied: string[], networksOnly: boolean): boolean {
  for (const rawEntry of denied) {
    const entry = rawEntry.replace(/^\*+/, "");
    const network = parseNetwork(entry);
    if (network !== undefined) {
      if (ips.some((ip) => inNetwork(ip, network))) return true;
      continue;
    }
    if (networksOnly) continue;
    const bare = entry.replace(/^\.+|\.+$/g, "");
    if (bare && (host === bare || host.endsWith("." + bare))) return true;
  }
  return false;
}

/**
 * Odrzuca hosty z listy odrzuconych oraz (bez `allowLocal`) nazwy metadanych chmury i `localhost`.
 */
function checkHostName(host: string, cfg: FetchConfig): void {
  if (cfg.hostsDenied.length > 0 && deniedMatch(host, [], cfg.hostsDenied, false))
    throw new WebError("ssrf_blocked", "The host is on the denied list (DANACO_TOOLS_WEB_HOSTS_DENIED).", NO_BYPASS_HINT);
  if (!cfg.allowLocal && (METADATA_HOSTS.includes(host) || host === "localhost" || host.endsWith(".localhost")))
    throw new WebError("ssrf_blocked", "The target address is blocked by the network policy.", NO_BYPASS_HINT);
}

/** Odrzuca adresy z sieci odrzuconych oraz (bez `allowLocal`) każdy adres niepubliczny. */
function checkAddresses(host: string, ips: string[], cfg: FetchConfig): void {
  if (cfg.hostsDenied.length > 0 && deniedMatch(host, ips, cfg.hostsDenied, true))
    throw new WebError("ssrf_blocked", "The host address is on the denied list (DANACO_TOOLS_WEB_HOSTS_DENIED).", NO_BYPASS_HINT);
  if (cfg.allowLocal) return;
  for (const ip of ips) {
    const reason = blockedReason(ip);
    if (reason) throw new WebError("ssrf_blocked", "The target address is blocked by the network policy (" + reason + ").", NO_BYPASS_HINT);
  }
}

// --- Rozwiązywanie nazw ---
/** Funkcja rozwiązująca nazwę hosta na listę adresów IP (wstrzykiwana w testach). */
type Resolver = (host: string, port: number, timeoutMs: number) => Promise<string[]>;

/** Rozwiązuje nazwę systemowym DNS z limitem czasu; przekroczenie i błąd to `WebError` network. */
async function systemResolver(host: string, _port: number, timeoutMs: number, clock: Clock): Promise<string[]> {
  const controller = new AbortController();
  const timer = sleep(timeoutMs, clock, controller.signal).then(() => "timeout" as const, () => "cancelled" as const);
  const query = lookup(host, { all: true }).then((records) => records.map((record) => record.address.split("%")[0]!), () => "failed" as const);
  const outcome = await Promise.race([timer, query]);
  controller.abort();
  if (outcome === "timeout") throw new WebError("network", "Host name resolution timed out.", "", true);
  if (outcome === "failed" || outcome === "cancelled") throw new WebError("network", "The host name could not be resolved.");
  return [...new Set(outcome)];
}

/**
 * Zwraca adresy IP hosta zatwierdzone przez politykę sieci (lista niepusta) albo rzuca `WebError`.
 * Adres IP podany wprost nie jest rozwiązywany; nazwa jest sprawdzana przed rozwiązaniem, adresy
 * po.
 */
async function resolveHost(host: string, port: number, cfg: FetchConfig, timeoutMs: number, clock: Clock, resolver?: Resolver): Promise<string[]> {
  const name = host.replace(/\.+$/, "").toLowerCase();
  checkHostName(name, cfg);
  const ips = isIP(name) ? [name] : await (resolver ? resolver(name, port, timeoutMs) : systemResolver(name, port, timeoutMs, clock));
  if (ips.length === 0) throw new WebError("network", "The host name could not be resolved.");
  checkAddresses(name, ips, cfg);
  return ips;
}

// --- Nagłówki żądania ---
/**
 * Zwraca nagłówki z listy dozwolonej (nazwy małymi literami); nagłówek spoza listy, wartość ze
 * znakiem sterującym albo dłuższa niż limit powodują błąd, nie ciche pominięcie.
 */
function sanitizeHeaders(headers: unknown, valueMax: number): Record<string, string> {
  const clean: Record<string, string> = {};
  if (headers === undefined || headers === null) return clean;
  if (typeof headers !== "object" || Array.isArray(headers)) throw new WebError("invalid_argument", "Field headers must be an object of name: value pairs.");
  for (const [name, value] of Object.entries(headers as Record<string, unknown>)) {
    const lowered = name.trim().toLowerCase();
    if (!(ALLOWED_HEADERS as readonly string[]).includes(lowered))
      throw new WebError("invalid_argument", "Header " + name + " is not allowed. Allowed: " + ALLOWED_HEADERS.join(", ") + ".");
    const text = String(value);
    if (CONTROL_CHAR.test(text) || text.length > valueMax) throw new WebError("invalid_argument", "The value of header " + name + " is invalid.");
    clean[lowered] = text;
  }
  return clean;
}

export { WebError, NO_BYPASS_HINT, ALLOWED_HEADERS, METADATA_HOSTS, parseUrl, blockedReason, deniedMatch, checkHostName, checkAddresses, resolveHost, sanitizeHeaders };
export type { Target, Resolver };
