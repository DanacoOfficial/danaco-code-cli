// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Wspólne narzędzia hooka sesji. Odczyt i zapis plików naśladują oryginał w Pythonie: uszkodzony
// JSON liczy się jak pusty słownik, zapis idzie przez plik tymczasowy, katalogi zakłada się jak
// os.makedirs (tryb tylko dla ostatniego członu), a wzorce ścieżek rozwija się regułami modułu
// glob.

import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { readGroup } from "../../../../config/index.ts";
import type { EnvSource } from "../../../../config/index.ts";
import { isServerProfile } from "../../../../config/profile.ts";
import { serverRootOf, sessionsRoot } from "../../host-slots.ts";
import { writeFileAtomicSync } from "../../../../shared/atomic-write.ts";
import type { Clock } from "../../../../shared/index.ts";
import { compareCodePoints } from "../../../../shared/python-json.ts";
import type { HookMessages } from "../../messages.ts";
import type { MessageValues } from "../../python-format.ts";
import type { HookState } from "../../state.ts";
import { realPath } from "../../state.ts";
import { SESSIONS } from "./keys.ts";
import type { SessionSystem } from "./system.ts";

/**
 * Typ dotyczy: zależności hooka sesji. Pola o podagencie, rodzicu, roli, katalogu projektu konta i tytule
 * startowym odpowiadają zmiennym środowiska, które w oryginale ustawiał launcher; Code CLI podaje
 * je ze swoich danych. `clientPid` i `forkFlagParent` zastępują odczyt drzewa procesów klienta.
 */
interface SessionHookDeps {
  messages: HookMessages;
  env: EnvSource;
  clock: Clock;
  nodeName: string;
  system: SessionSystem;
  state: HookState;
  cwd: string;
  subagent?: boolean;
  parentSession?: string;
  role?: string;
  projectHome?: string;
  home?: string;
  startupTitle?: string;
  skip?: boolean;
  clientPid?: number;
  forkFlagParent?: string;
  parentPid?: number;
  configurationDirectory?: string;
  codeCliLabel?: string;
  timeZone?: string;
}

interface SessionContext {
  deps: SessionHookDeps;
  root: string;
  users: string;
  serverRoot: string;
  serverProject: string;
  accounts: readonly string[];
  identityGroup: string;
  created: string[];
}

/** Nazwa projektu sesji poza profilem `server`, w którym nie ma serwera Danaco. */
const LOCAL_PROJECT = "local";

const SESSION_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

function buildContext(deps: SessionHookDeps): SessionContext {
  const values = readGroup(SESSIONS, deps.env);
  const server = deps.nodeName.split(".")[0] ?? "";
  const root = values.ROOT || sessionsRoot(deps.nodeName, deps.env);
  return {
    deps,
    root,
    users: values.USERS || dirname(root.replace(/\/+$/, "")),
    serverRoot: values.SERVER_ROOT || serverRootOf(server, deps.env),
    serverProject: isServerProfile({ env: deps.env }) ? `${server}-server` : LOCAL_PROJECT,
    accounts: values.ACCOUNTS,
    identityGroup: values.IDENTITY_GROUP,
    created: [],
  };
}

function msg(ctx: SessionContext, key: string, values: MessageValues = {}): string {
  return ctx.deps.messages.notice(key, values, false);
}

function log(ctx: SessionContext, message: string): void {
  try {
    ctx.deps.system.run(["logger", "-t", "danaco-sesja", message], 3000);
  } catch {
    return;
  }
}

// Python zapisuje czas lokalny z nazwą strefy (%Z), na przykład CET; angielski brytyjski format
// Intl podaje te same skróty, czego nie robi format amerykański (GMT+1).
function localStamp(milliseconds: number, timeZone?: string): string {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-GB", {
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hourCycle: "h23",
      timeZoneName: "short",
      ...(timeZone ? { timeZone } : {}),
    })
      .formatToParts(new Date(milliseconds))
      .map((part) => [part.type, part.value]),
  );
  return `${parts["year"]}-${parts["month"]}-${parts["day"]} ${parts["hour"]}:${parts["minute"]}:${parts["second"]} ${parts["timeZoneName"]}`;
}

function teraz(ctx: SessionContext): string {
  return localStamp(ctx.deps.clock.now(), ctx.deps.timeZone);
}

function today(ctx: SessionContext): string {
  return localStamp(ctx.deps.clock.now(), ctx.deps.timeZone).slice(0, 10);
}

// Samotne połówki par zastępcze nie dają się zapisać w UTF-8; Python zamienia je na znak
// zapytania.
function cleanText(value: unknown): unknown {
  return typeof value === "string" ? value.replace(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g, "?") : value;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readJson(path: string): Record<string, unknown> {
  try {
    const data: unknown = JSON.parse(new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(readFileSync(path)));
    return isRecord(data) ? data : {};
  } catch {
    return {};
  }
}

function saveAtomically(path: string, text: string): void {
  writeFileAtomicSync(path, text, { mode: 0o660, temporary: `${path}.${process.pid}.tmp` });
}

function makedirs(path: string, mode: number): void {
  if (existsSync(path)) return;
  const parent = dirname(path);
  if (parent !== path && !existsSync(parent)) makedirs(parent, 0o777);
  try {
    mkdirSync(path, { mode });
  } catch (error) {
    if (!(typeof error === "object" && error !== null && (error as { code?: string }).code === "EEXIST")) throw error;
  }
}

function isDirectory(path: string): boolean {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}

function lexists(path: string): boolean {
  try {
    lstatSync(path);
    return true;
  } catch {
    return false;
  }
}

/**
 * Nadaje kontom Danaco Official i grupie tożsamości prawo odczytu i zapisu przez ACL. Jak w
 * oryginale zmienia tylko własne pliki procesu, a pierwszy przecinek przy braku kont zostaje, bo
 * setfacl i tak przyjmuje wpis grupy.
 */
function share(ctx: SessionContext, path: string, defaults = false): void {
  try {
    const uid = ctx.deps.system.uid();
    const status = statSync(path);
    if (uid !== 0 && status.uid !== uid) return;
    const rights = status.isDirectory() ? "rwx" : "rw";
    const users = existingAccounts(ctx).map((account) => `u:${account}:${rights}`).join(",");
    const entries = `${users},g:${ctx.identityGroup}:${rights},m::${rights}`;
    ctx.deps.system.run(["setfacl", "-m", entries, path], 5000);
    if (defaults && status.isDirectory()) ctx.deps.system.run(["setfacl", "-d", "-m", entries, path], 5000);
  } catch {
    return;
  }
}

function existingAccounts(ctx: SessionContext): string[] {
  return ctx.accounts.filter((account) => ctx.deps.system.homeOf(account) !== undefined);
}

// Odpowiednik glob.escape: znaki wzorca w ścieżce domowej są zamykane w nawiasach, aby były
// traktowane dosłownie.
function globEscape(path: string): string {
  return path.replace(/[*?[]/g, (character) => `[${character}]`);
}

function segmentPattern(segment: string): RegExp {
  let pattern = "";
  for (let index = 0; index < segment.length; index++) {
    const character = segment[index] ?? "";
    if (character === "*") pattern += ".*";
    else if (character === "?") pattern += ".";
    else if (character === "[") {
      let end = index + 1;
      if (segment[end] === "!") end++;
      if (segment[end] === "]") end++;
      while (end < segment.length && segment[end] !== "]") end++;
      if (end >= segment.length) pattern += "\\[";
      else {
        let body = segment.slice(index + 1, end).replace(/\\/g, "\\\\");
        if (body.startsWith("!")) body = "^" + body.slice(1);
        else if (body.startsWith("^")) body = "\\" + body;
        pattern += "[" + body + "]";
        index = end;
      }
    } else pattern += character.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");
  }
  return new RegExp("^(?:" + pattern + ")$", "su");
}

/**
 * Rozwija wzorzec ścieżki bezwzględnej regułami modułu glob Pythona: gwiazdka nie dopasowuje nazw
 * z kropką.
 */
function pythonGlob(pattern: string): string[] {
  const segments = pattern.split("/").filter((segment, index) => index === 0 || segment !== "");
  let candidates = [segments[0] === "" ? "/" : segments[0] ?? ""];
  segments.slice(1).forEach((segment, position, all) => {
    const last = position === all.length - 1;
    const next: string[] = [];
    for (const base of candidates) {
      if (!/[*?[]/.test(segment)) {
        const path = join(base, segment);
        if (lexists(path)) next.push(path);
        continue;
      }
      const matcher = segmentPattern(segment);
      let names: string[];
      try {
        names = readdirSync(base);
      } catch {
        continue;
      }
      for (const name of names) {
        if (name.startsWith(".") && !segment.startsWith(".")) continue;
        if (!matcher.test(name)) continue;
        const path = join(base, name);
        if (!last && !isDirectory(path)) continue;
        next.push(path);
      }
    }
    candidates = next;
  });
  return candidates;
}

function sortCodePoints(list: string[]): string[] {
  return [...list].sort(compareCodePoints);
}

export {
  SESSION_PATTERN,
  buildContext,
  cleanText,
  existingAccounts,
  globEscape,
  isDirectory,
  isRecord,
  lexists,
  localStamp,
  log,
  makedirs,
  msg,
  pythonGlob,
  readJson,
  realPath,
  saveAtomically,
  share,
  sortCodePoints,
  teraz,
  today,
};
export type { SessionContext, SessionHookDeps };
