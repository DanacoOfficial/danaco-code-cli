// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/browser-test/auth-state.ts
// Responsibility:   Zapisany stan logowania testów przeglądarki (storageState): kontrola kształtu, zawężenie do hosta lokalnego, prywatny zapis z odmową dowiązań, przypisanie do projektu i opis pliku.
// Dependencies:     moduł tools (kontrola praw katalogu); biblioteka standardowa (node:fs, node:path, node:crypto).
// Author:           Danaco Official
// Version:          1.1.0
// License:          see the LICENSE file or https://www.danaco-group.pl

import { createHash } from "node:crypto";
import { chmodSync, existsSync, lstatSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, resolve } from "node:path";
import { dirNotPrivateProblem } from "./tools.ts";
import type { ToolsEnvironment } from "./tools.ts";

/** Nazwa pliku stanu przeglądarki zwracanego przez skrypt logowania. */
const STATE_FILE_NAME = "storageState.json";
/** Największy własny plik stanu, jaki narzędzie zapisuje i ładuje do przeglądarki. */
const MAX_OWN_STATE_BYTES = 16 * 1024 * 1024;
/** Największy stan zwrócony przez skrypt logowania. */
const MAX_STATE_BYTES = 1024 * 1024;
const LOOPBACK_HOSTS = ["localhost", "127.0.0.1", "[::1]", "::1"];

interface StorageCookie {
  name: string;
  value: string;
  url?: string;
  domain?: string;
  path?: string;
  expires?: number;
  httpOnly?: boolean;
  secure?: boolean;
  sameSite?: "Strict" | "Lax" | "None";
}
interface StorageOrigin {
  origin: string;
  localStorage: Array<{ name: string; value: string }>;
  indexedDB?: unknown[];
}
/** Stan przeglądarki w formacie Playwright: ciasteczka i pamięć lokalna według origin. */
interface StorageState {
  cookies: StorageCookie[];
  origins: StorageOrigin[];
}

const EMPTY_STATE: StorageState = Object.freeze({ cookies: [], origins: [] }) as StorageState;

const isLoopbackHost = (host: string): boolean => {
  const bare = host.replace(/^\[|\]$/g, "").toLowerCase();
  return LOOPBACK_HOSTS.includes(host.toLowerCase()) || LOOPBACK_HOSTS.includes(bare);
};

const mib = (bytes: number): string => (bytes / 1048576).toFixed(1) + " MiB";

function effective(value: unknown): string | undefined {
  return typeof value === "string" && value !== "" ? value : undefined;
}

/** Opis pierwszego błędu kształtu stanu albo `null`, gdy stan jest poprawny (ciasteczka z `url` albo parą `domain`+`path`, origin `http(s)` z `localStorage`). */
function storageStateShapeProblem(state: unknown): string | null {
  const value = state as { cookies?: unknown; origins?: unknown } | null;
  if (value === null || typeof value !== "object" || !Array.isArray(value.cookies) || !Array.isArray(value.origins)) return "not a Playwright storage state (need cookies[] and origins[])";
  const badCookie = value.cookies.findIndex((raw) => {
    const cookie = raw as Record<string, unknown> | null;
    const url = effective(cookie?.["url"]);
    const domain = effective(cookie?.["domain"]);
    const path = effective(cookie?.["path"]);
    const expires = cookie?.["expires"];
    return (
      typeof cookie?.["name"] !== "string" ||
      typeof cookie?.["value"] !== "string" ||
      (cookie["url"] !== undefined && typeof cookie["url"] !== "string") ||
      (cookie["domain"] !== undefined && typeof cookie["domain"] !== "string") ||
      (cookie["path"] !== undefined && typeof cookie["path"] !== "string") ||
      !(url !== undefined || (domain !== undefined && path !== undefined)) ||
      (url !== undefined && (domain !== undefined || path !== undefined)) ||
      (url !== undefined && !URL.canParse(url)) ||
      (expires !== undefined && (typeof expires !== "number" || (expires !== -1 && (expires < 0 || expires > 253402300799)))) ||
      (cookie["httpOnly"] !== undefined && typeof cookie["httpOnly"] !== "boolean") ||
      (cookie["secure"] !== undefined && typeof cookie["secure"] !== "boolean") ||
      (cookie["sameSite"] !== undefined && !["Strict", "Lax", "None"].includes(cookie["sameSite"] as string)) ||
      cookie["partitionKey"] !== undefined
    );
  });
  if (badCookie !== -1) return "cookies[" + badCookie + "] needs a string name/value plus a parseable url or a domain/path pair (not both); expires in epoch seconds; sameSite Strict|Lax|None";
  const httpOrigin = (text: unknown): boolean => {
    try {
      const url = new URL(String(text));
      return url.protocol === "http:" || url.protocol === "https:";
    } catch {
      return false;
    }
  };
  const badIndexed = (idb: unknown): boolean => idb !== undefined && (!Array.isArray(idb) || idb.some((db) => !db || typeof db.name !== "string" || typeof db.version !== "number" || !Array.isArray(db.stores)));
  const badOrigin = value.origins.findIndex((raw) => {
    const origin = raw as Record<string, unknown> | null;
    const storage = origin?.["localStorage"];
    return typeof origin?.["origin"] !== "string" || !httpOrigin(origin["origin"]) || !Array.isArray(storage) || storage.some((kv) => typeof kv?.name !== "string" || typeof kv?.value !== "string") || badIndexed(origin["indexedDB"]);
  });
  if (badOrigin !== -1) return "origins[" + badOrigin + "] is malformed (need an absolute http(s) origin, localStorage[{name,value}], and indexedDB entries {name, version, stores[]} when present)";
  return null;
}

function strictCookie(cookie: StorageCookie): StorageCookie {
  let { domain, path, secure } = cookie;
  if (typeof cookie.url === "string" && cookie.url !== "") {
    const url = new URL(cookie.url);
    domain = url.hostname;
    path = "/";
    if (secure === undefined) secure = url.protocol === "https:";
  }
  return { name: cookie.name, value: cookie.value, ...(domain !== undefined ? { domain } : {}), path: path || "/", expires: typeof cookie.expires === "number" ? cookie.expires : -1, httpOnly: cookie.httpOnly === true, secure: secure === true, sameSite: cookie.sameSite ?? "Lax" };
}

/** Wynik zawężenia stanu do tej maszyny. */
interface LoopbackFilter {
  readonly state: StorageState;
  readonly kept: { cookies: number; origins: number };
  readonly dropped: { cookies: number; origins: number };
  /** Porty innych aplikacji lokalnych, których wpisy odrzucono, gdy podano adres bazowy. */
  readonly otherLoopbackPorts: readonly string[];
}

/**
 * Zostawia w stanie wyłącznie wpisy hosta lokalnego (localhost, 127.0.0.1, ::1); przy podanym adresie bazowym także tylko
 * jego port. Ciasteczka z `url` są zapisywane jako `domain` i `path`. Stan już zawężony wraca bez zmian.
 */
function filterStateToLoopback(state: StorageState, baseUrl: string | null = null): LoopbackFilter {
  let basePort: string | null = null;
  try {
    if (baseUrl) {
      const base = new URL(baseUrl);
      basePort = base.port || (base.protocol === "https:" ? "443" : "80");
    }
  } catch {
    basePort = null;
  }
  const portOf = (url: URL): string => url.port || (url.protocol === "https:" ? "443" : "80");
  const otherPorts = new Set<string>();
  const cookies = state.cookies
    .filter((cookie) => {
      if (typeof cookie?.name !== "string" || typeof cookie.value !== "string") return false;
      if (typeof cookie.url === "string" && cookie.url !== "") {
        try {
          return isLoopbackHost(new URL(cookie.url).hostname);
        } catch {
          return false;
        }
      }
      return typeof cookie.domain === "string" && isLoopbackHost(cookie.domain.replace(/^\./, ""));
    })
    .map(strictCookie);
  const origins = state.origins
    .filter((origin) => {
      try {
        if (!origin || !Array.isArray(origin.localStorage)) return false;
        const url = new URL(origin.origin);
        if (!((url.protocol === "http:" || url.protocol === "https:") && isLoopbackHost(url.hostname))) return false;
        if (basePort !== null && portOf(url) !== basePort) {
          otherPorts.add(portOf(url));
          return false;
        }
        return true;
      } catch {
        return false;
      }
    })
    .map((origin) => ({ origin: origin.origin, localStorage: origin.localStorage.map((kv) => ({ name: kv.name, value: kv.value })), ...(Array.isArray(origin.indexedDB) ? { indexedDB: origin.indexedDB } : {}) }));
  for (const cookie of state.cookies) {
    try {
      if (cookie && typeof cookie.url === "string" && cookie.url !== "") {
        const url = new URL(cookie.url);
        if (isLoopbackHost(url.hostname) && basePort !== null && portOf(url) !== basePort) otherPorts.add(portOf(url));
      }
    } catch {
      // ciasteczko z nieczytelnym adresem zostało już odrzucone
    }
  }
  return { state: { cookies, origins }, kept: { cookies: cookies.length, origins: origins.length }, dropped: { cookies: state.cookies.length - cookies.length, origins: state.origins.length - origins.length }, otherLoopbackPorts: [...otherPorts] };
}

/** Tożsamość projektu: bezwzględna ścieżka katalogu. */
function projectIdentityPath(projectDir: string): string {
  return resolve(projectDir);
}

/** Nazwa katalogu stanu projektu: do 48 bezpiecznych znaków nazwy katalogu i skrót SHA-256 tożsamości. */
function projectSlug(projectDir: string): string {
  const identity = projectIdentityPath(projectDir);
  return basename(identity).replace(/[^A-Za-z0-9._-]/g, "_").slice(0, 48) + "-" + createHash("sha256").update(identity).digest("hex");
}

/** Opis rozbieżności projektu zapisanego w pliku stanu z bieżącym albo `null`, gdy to ten sam projekt. */
function wrongProject(parsed: unknown, projectDir: string): string | null {
  const got = parsed !== null && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as { project?: unknown }).project : undefined;
  if (got === projectIdentityPath(projectDir)) return null;
  return typeof got === "string" && got !== "" ? "was saved for another project folder (" + got.slice(0, 200) + ")" : "does not say which project folder it was saved for";
}

/**
 * Zapisuje plik z danymi logowania prywatnie (katalog 0700, plik 0600) przez plik tymczasowy i zmianę nazwy.
 *
 * @throws Error, gdy plik albo jeden z dwóch katalogów nad nim jest dowiązaniem symbolicznym.
 */
function writePrivateFile(path: string, data: string, options: { privateFolder?: boolean } = {}): void {
  for (const candidate of [path, dirname(path), dirname(dirname(path))]) {
    try {
      if (lstatSync(candidate).isSymbolicLink()) throw new Error(candidate + " is a symbolic link — refusing to write sign-in material through it (sign-in files live in a real private folder; remove the link)");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
  }
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  if (options.privateFolder !== false) {
    try {
      chmodSync(dirname(path), 0o700);
    } catch {
      // katalog należy do kogoś innego
    }
  }
  const temporary = path + "." + process.pid + "." + Date.now() + ".tmp";
  writeFileSync(temporary, data, { mode: 0o600, flag: "wx" });
  renameSync(temporary, path);
  try {
    chmodSync(path, 0o600);
  } catch {
    // system plików bez uprawnień
  }
}

/** Opcje zapisu i naprawy pliku stanu. */
interface AuthStateOptions {
  /** Katalog projektu, do którego należy sesja; wymagany. */
  readonly projectDir: string;
  /** Środowisko do kontroli praw katalogu. */
  readonly env: ToolsEnvironment;
  /** Fałsz dla pliku poza własnym katalogiem narzędzia: plik nie jest naprawiany ani nadpisywany. */
  readonly privateFolder?: boolean;
  readonly baseUrl?: string | null;
}

/**
 * Zapisuje stan wraz z tożsamością projektu.
 *
 * @throws Error, gdy nie podano projektu albo zapis przekracza 16 MiB.
 */
function writeAuthState(authPath: string, state: StorageState, options: AuthStateOptions): void {
  if (typeof options.projectDir !== "string" || options.projectDir === "") throw new Error("the project folder this session belongs to was not given — not saved");
  const data = JSON.stringify({ project: projectIdentityPath(options.projectDir), cookies: state.cookies, origins: state.origins }, null, 2) + "\n";
  if (Buffer.byteLength(data) > MAX_OWN_STATE_BYTES) throw new Error("the session to save is " + mib(Buffer.byteLength(data)) + ", over the " + mib(MAX_OWN_STATE_BYTES) + " this tool keeps — not saved (the app stores more in the browser than a test session should carry)");
  writePrivateFile(authPath, data, options.privateFolder === undefined ? {} : { privateFolder: options.privateFolder });
}

/** Wynik przygotowania pliku stanu. */
interface AuthFileResult {
  readonly usable: boolean;
  readonly reason?: string;
  readonly created?: boolean;
  readonly repaired?: string;
}

/**
 * Przygotowuje plik stanu do użycia przez przeglądarkę: tworzy pusty, gdy go brak, naprawia pusty, odrzuca plik obcego
 * projektu, zbyt duży albo nieregularny, zawęża stan do hosta lokalnego i podmienia nieczytelny stan na pusty. Poza własnym
 * katalogiem (`privateFolder: false`) plik nigdy nie jest zmieniany.
 */
function ensureAuthFile(authPath: string, options: AuthStateOptions): AuthFileResult {
  if (typeof options.projectDir !== "string" || options.projectDir === "") throw new Error("the project folder this session belongs to was not given");
  const own = options.privateFolder !== false;
  if (own && existsSync(dirname(authPath))) {
    const why = dirNotPrivateProblem(dirname(authPath), options.env);
    if (why !== null) return { usable: false, reason: why };
  }
  let info;
  try {
    info = statSync(authPath);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    writeAuthState(authPath, EMPTY_STATE, options);
    return { usable: true, created: true };
  }
  if (!info.isFile()) return { usable: false, reason: authPath + " is not a regular file" };
  if (info.size === 0) {
    writeAuthState(authPath, EMPTY_STATE, options);
    return { usable: true, repaired: "empty file initialised" };
  }
  if (info.size > MAX_OWN_STATE_BYTES) return { usable: false, reason: authPath + " is " + mib(info.size) + ", over the " + mib(MAX_OWN_STATE_BYTES) + " this tool loads — not given to the browser; sign out and sign in again" };
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(authPath, "utf8"));
  } catch {
    parsed = undefined;
  }
  const foreign = parsed === undefined ? null : wrongProject(parsed, options.projectDir);
  if (foreign !== null) return { usable: false, reason: authPath + " " + foreign + " — not given to the browser and left as it is; delete it and sign in again" };
  const problem = parsed === undefined ? "is not valid JSON" : storageStateShapeProblem(parsed);
  if (problem === null) {
    const filtered = filterStateToLoopback(parsed as StorageState, options.baseUrl ?? null);
    if (filtered.dropped.cookies === 0 && filtered.dropped.origins === 0) return { usable: true };
    if (own) {
      writeAuthState(authPath, filtered.state, options);
      return { usable: true, repaired: "dropped " + filtered.dropped.cookies + " cookie(s) and " + filtered.dropped.origins + " origin(s) that are not this machine's app (kept " + filtered.kept.cookies + "/" + filtered.kept.origins + ")" };
    }
    return { usable: false, reason: authPath + " holds " + filtered.dropped.cookies + " cookie(s) / " + filtered.dropped.origins + " origin(s) for hosts that are not this machine (left untouched)" };
  }
  if (own) {
    writeAuthState(authPath, EMPTY_STATE, options);
    return { usable: true, repaired: "unreadable state replaced by an empty one (" + problem + ")" };
  }
  return { usable: false, reason: authPath + " " + problem + " (left untouched)" };
}

/** Czy plik stanu zawiera jakiekolwiek ciasteczko albo origin. */
function stateHasContent(path: string): boolean {
  try {
    const parsed = JSON.parse(readFileSync(path, "utf8")) as { cookies?: unknown[]; origins?: unknown[] };
    return (Array.isArray(parsed.cookies) && parsed.cookies.length > 0) || (Array.isArray(parsed.origins) && parsed.origins.length > 0);
  } catch {
    return false;
  }
}

/** Opis pliku stanu bez ujawniania wartości. */
interface AuthFileInfo {
  readonly present: boolean;
  readonly problem?: string;
  readonly empty?: boolean;
  readonly cookies?: number;
  readonly origins?: number;
  readonly savedMinutesAgo?: number;
  readonly earliestCookieExpiry?: string | null;
  readonly expired?: boolean;
  readonly mode?: string;
}

function authFileInfo(authPath: string, now: () => number = Date.now): AuthFileInfo {
  let info;
  try {
    info = statSync(authPath);
  } catch {
    return { present: false };
  }
  if (!info.isFile()) return { present: true, problem: "not a regular file" };
  if (info.size > MAX_OWN_STATE_BYTES) return { present: true, problem: mib(info.size) + ", over the " + mib(MAX_OWN_STATE_BYTES) + " this tool loads (not given to the browser)" };
  let parsed: StorageState;
  try {
    parsed = JSON.parse(readFileSync(authPath, "utf8")) as StorageState;
  } catch {
    return { present: true, problem: "not valid JSON" };
  }
  const shape = storageStateShapeProblem(parsed);
  if (shape !== null) return { present: true, problem: shape };
  const expiries = parsed.cookies.map((cookie) => cookie.expires).filter((value): value is number => typeof value === "number" && value > 0);
  const earliest = expiries.length > 0 ? Math.min(...expiries) : null;
  return {
    present: true,
    empty: parsed.cookies.length === 0 && parsed.origins.length === 0,
    cookies: parsed.cookies.length,
    origins: parsed.origins.length,
    savedMinutesAgo: Math.round((now() - info.mtimeMs) / 60000),
    earliestCookieExpiry: earliest !== null ? new Date(earliest * 1000).toISOString() : null,
    expired: expiries.length > 0 && Math.max(...expiries) * 1000 < now() && !parsed.cookies.some((cookie) => !(typeof cookie.expires === "number" && cookie.expires > 0)) && parsed.origins.length === 0,
    mode: "0" + (info.mode & 0o777).toString(8),
  };
}

/** Czy zapisaną sesję da się sprawdzić: plik istnieje, nie jest pusty i nie ma problemu. */
function savedSessionCheckable(authPath: string): boolean {
  const info = authFileInfo(authPath);
  return info.present && info.empty !== true && info.problem === undefined;
}

export {
  EMPTY_STATE,
  MAX_OWN_STATE_BYTES,
  MAX_STATE_BYTES,
  STATE_FILE_NAME,
  authFileInfo,
  ensureAuthFile,
  filterStateToLoopback,
  projectIdentityPath,
  projectSlug,
  savedSessionCheckable,
  stateHasContent,
  storageStateShapeProblem,
  wrongProject,
  writeAuthState,
  writePrivateFile,
};
export type { AuthFileInfo, AuthFileResult, AuthStateOptions, LoopbackFilter, StorageCookie, StorageOrigin, StorageState };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
