// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/browser-test/rc.ts
// Responsibility:   Plik konfiguracji testów przeglądarki `.danaco-testrc`: odczyt podzbioru YAML, adres bazowy, dozwolone adresy (origin) i rozpoznanie hosta lokalnego.
// Dependencies:     biblioteka standardowa (URL).
// Author:           Danaco Official
// Version:          1.1.0
// License:          see the LICENSE file or https://www.danaco-group.pl

/** Nazwa pliku konfiguracji w katalogu projektu. */
const RC_FILE = ".danaco-testrc";
/** Adres bazowy, gdy konfiguracja go nie podaje. */
const DEFAULT_BASE_URL = "http://localhost:3000";

type RcValue = string | number | boolean | null | RcValue[] | { [key: string]: RcValue };

const BAD_KEYS = new Set(["__proto__", "constructor", "prototype"]);

function dictionary(): Record<string, RcValue> {
  return Object.create(null) as Record<string, RcValue>;
}

/** Odcina komentarz `#` poza cudzysłowami, gdy `#` stoi na początku wiersza albo po białym znaku. */
function stripComment(line: string): string {
  let single = false;
  let double = false;
  for (let index = 0; index < line.length; index += 1) {
    const char = line[index];
    if (char === "'" && !double) single = !single;
    else if (char === '"' && !single) double = !double;
    else if (char === "#" && !single && !double && (index === 0 || /\s/.test(line[index - 1] as string))) return line.slice(0, index);
  }
  return line;
}

function parseScalar(raw: string): RcValue {
  const value = raw.trim();
  if (value === "") return "";
  if ((value.startsWith('"') && value.endsWith('"') && value.length > 1) || (value.startsWith("'") && value.endsWith("'") && value.length > 1)) return value.slice(1, -1);
  if (value === "true" || value === "yes" || value === "on") return true;
  if (value === "false" || value === "no" || value === "off") return false;
  if (value === "null" || value === "~") return null;
  if (/^-?\d+(\.\d+)?$/.test(value)) return Number(value);
  if (value.startsWith("[") && value.endsWith("]")) {
    const inner = value.slice(1, -1).trim();
    return inner === "" ? [] : inner.split(",").map((part) => parseScalar(part));
  }
  if (value.startsWith("{") && value.endsWith("}")) {
    const object = dictionary();
    const inner = value.slice(1, -1).trim();
    if (inner !== "") {
      for (const part of inner.split(",")) {
        const colon = part.indexOf(":");
        const key = colon > 0 ? part.slice(0, colon).trim() : "";
        if (key !== "" && !BAD_KEYS.has(key)) object[key] = parseScalar(part.slice(colon + 1));
      }
    }
    return object;
  }
  return value;
}

/** Wynik odczytu: dane (obiekt bez prototypu) i ostrzeżenia o wierszach pominiętych. */
interface RcParse {
  readonly data: Record<string, RcValue>;
  readonly warnings: readonly string[];
}

/**
 * Czyta podzbiór YAML: klucze najwyższego poziomu ze skalarami, listami `[a, b]` i `- a`, mapami `{k: v}` i zagnieżdżone
 * wpisy `klucz:` pod kluczem. Klucze `__proto__`, `constructor` i `prototype` są odrzucane. Wiersz zaczynający się tabulatorem
 * i wiersze niezrozumiałe są pomijane z ostrzeżeniem.
 */
function parseRc(text: string): RcParse {
  const data = dictionary();
  const pending = new Set<string>();
  const warnings: string[] = [];
  const lines = text.replace(/^\uFEFF/, "").split(/\r?\n/);
  let current: string | null = null;
  for (let index = 0; index < lines.length; index += 1) {
    const raw = stripComment(lines[index] as string);
    const number = index + 1;
    if (raw.trim() === "" || raw.trim() === "---") continue;
    if (raw.startsWith("\t")) {
      warnings.push("line " + number + ": starts with a tab (YAML indents with spaces), ignored");
      continue;
    }
    const indent = (/^ */.exec(raw) as RegExpExecArray)[0].length;
    const line = raw.trim();
    const entry = /^([A-Za-z_][\w.-]*)\s*:\s*(.*)$/.exec(line);
    if (indent === 0) {
      if (entry === null) {
        warnings.push("line " + number + ": not understood, ignored");
        current = null;
        continue;
      }
      const key = entry[1] as string;
      if (BAD_KEYS.has(key)) {
        warnings.push("line " + number + ': key "' + key + '" refused');
        current = null;
        continue;
      }
      if ((entry[2] as string) === "") {
        pending.add(key);
        current = key;
      } else {
        pending.delete(key);
        data[key] = parseScalar(entry[2] as string);
        current = null;
      }
    } else if (current !== null) {
      if (line.startsWith("- ")) {
        pending.delete(current);
        const existing = data[current];
        const list = Array.isArray(existing) ? existing : [];
        list.push(parseScalar(line.slice(2)));
        data[current] = list;
      } else {
        if (entry === null) {
          warnings.push("line " + number + ": not understood, ignored");
          continue;
        }
        if (BAD_KEYS.has(entry[1] as string)) {
          warnings.push("line " + number + ': key "' + entry[1] + '" refused');
          continue;
        }
        pending.delete(current);
        const existing = data[current];
        if (existing === undefined) data[current] = dictionary();
        const target = data[current];
        if (typeof target === "object" && target !== null && !Array.isArray(target)) target[entry[1] as string] = parseScalar(entry[2] as string);
        else warnings.push("line " + number + ": mapping entry under a non-mapping key, ignored");
      }
    } else {
      warnings.push("line " + number + ": unexpected indentation, ignored");
    }
  }
  return { data, warnings };
}

const HOST = /^(?=.{1,253}$)(?!\d+$)[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)*$/;
const V6 = /^\[[0-9a-f:]+\]$/;
const hostOk = (host: string): boolean => HOST.test(host) || V6.test(host) || /^\d{1,3}(\.\d{1,3}){3}$/.test(host);

/** Czy host to maszyna lokalna: `localhost`, `*.localhost`, 127.0.0.0/8, 0.0.0.0, `::1`, `::` i ich zapisy IPv4-mapped. */
function isLocalHost(host: string): boolean {
  let value = String(host).trim().toLowerCase();
  if (value === "") return false;
  if (!value.startsWith("[") && value.includes(":")) value = "[" + value + "]";
  let canonical: string;
  try {
    canonical = new URL("http://" + value + "/").hostname;
  } catch {
    return false;
  }
  if (/^localhost\.?$/.test(canonical) || /\.localhost\.?$/.test(canonical)) return true;
  if (/^\d+\.\d+\.\d+\.\d+$/.test(canonical)) return /^127\./.test(canonical) || canonical === "0.0.0.0";
  if (canonical.startsWith("[")) {
    const v6 = canonical.slice(1, -1);
    if (v6 === "::1" || v6 === "::") return true;
    const hex = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(v6);
    if (hex !== null) {
      const high = parseInt(hex[1] as string, 16);
      return high >> 8 === 127 || (high === 0 && parseInt(hex[2] as string, 16) === 0);
    }
    const dotted = /^::ffff:(\d+)\.\d+\.\d+\.\d+$/.exec(v6);
    if (dotted !== null) return dotted[1] === "127" || v6 === "::ffff:0.0.0.0";
  }
  return false;
}

/**
 * Sprowadza wpis dozwolonego adresu do postaci kanonicznej: `https://host[:port]` (sam origin, bez ścieżki) albo `host[:port]`.
 * Wpis ze ścieżką, zapytaniem, spacją, maską portu `:*` albo złym hostem lub portem daje `null`.
 */
function normaliseOrigin(entry: unknown): string | null {
  if (typeof entry !== "string") return null;
  const text = entry.trim().toLowerCase();
  if (text === "" || /[\s/?#]/.test(text.replace(/^https?:\/\//, ""))) return null;
  if (/^(https?:\/\/)([^/:]+|\[[0-9a-f:]+\]):\*$/.test(text)) return null;
  if (/^https?:\/\//.test(text)) {
    try {
      const url = new URL(text);
      if (url.origin !== "null" && hostOk(url.hostname) && (url.pathname === "/" || url.pathname === "")) return url.origin;
    } catch {
      return null;
    }
    return null;
  }
  const match = /^([^:[\]]+|\[[0-9a-f:]+\])(:\d{1,5})?$/.exec(text);
  if (match === null || !hostOk(match[1] as string)) return null;
  const port = match[2] === undefined ? null : Number((match[2] as string).slice(1));
  if (port !== null && (port < 1 || port > 65535)) return null;
  try {
    const url = new URL("http://" + text);
    return url.hostname + (url.port !== "" ? ":" + url.port : port !== null ? ":" + port : "");
  } catch {
    return null;
  }
}

/** Adres bazowy: `http` albo `https`, bez danych logowania, z dozwolonym hostem; fragment jest odcinany. Zła wartość daje `null`. */
function parseBaseUrl(value: unknown): URL | null {
  if (typeof value !== "string" || value.trim() === "") return null;
  try {
    const url = new URL(value.trim());
    if (url.protocol !== "http:" && url.protocol !== "https:") return null;
    if (url.username !== "" || url.password !== "") return null;
    if (!hostOk(url.hostname.toLowerCase())) return null;
    url.hash = "";
    return url;
  } catch {
    return null;
  }
}

/** Konfiguracja testów po odczycie i sprawdzeniu. */
interface TestConfig {
  readonly baseUrl: URL;
  readonly baseUrlIsLocal: boolean;
  /** Dozwolone adresy poza adresem bazowym w postaci kanonicznej, bez powtórzeń. */
  readonly allowedOrigins: readonly string[];
  readonly browser: string | null;
  /** Polecenie przygotowujące dane przed uruchomieniem; wykonywane dopiero po zgodzie użytkownika. */
  readonly setupCommand: string | null;
  readonly warnings: readonly string[];
}

/** Składa konfigurację z tekstu `.danaco-testrc`: `baseUrl`, `allowedOrigins`, `browser`, `setupCommand`. */
function readTestConfig(text: string): TestConfig {
  const { data, warnings } = parseRc(text);
  const out = [...warnings];
  let baseUrl = parseBaseUrl(DEFAULT_BASE_URL) as URL;
  if (data["baseUrl"] !== undefined) {
    const parsed = parseBaseUrl(data["baseUrl"]);
    if (parsed === null) out.push("baseUrl is not an http(s) address without credentials: using " + DEFAULT_BASE_URL);
    else baseUrl = parsed;
  }
  const origins: string[] = [];
  const rawOrigins = data["allowedOrigins"];
  if (rawOrigins !== undefined) {
    for (const entry of Array.isArray(rawOrigins) ? rawOrigins : [rawOrigins]) {
      const origin = normaliseOrigin(entry);
      if (origin === null) out.push("allowedOrigins entry is not an origin and is ignored: " + String(entry));
      else if (!origins.includes(origin)) origins.push(origin);
    }
  }
  const browser = typeof data["browser"] === "string" && data["browser"] !== "" ? (data["browser"] as string) : null;
  const setup = typeof data["setupCommand"] === "string" && data["setupCommand"].trim() !== "" ? (data["setupCommand"] as string).trim() : null;
  return { baseUrl, baseUrlIsLocal: isLocalHost(baseUrl.hostname), allowedOrigins: origins, browser, setupCommand: setup, warnings: out };
}

export { DEFAULT_BASE_URL, RC_FILE, isLocalHost, normaliseOrigin, parseBaseUrl, parseRc, readTestConfig };
export type { RcParse, RcValue, TestConfig };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
