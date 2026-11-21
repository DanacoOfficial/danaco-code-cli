// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// -----------------------------------------------------------------------------
// Moduł: session-marker (warstwa hooków Danaco Code).
// Odpowiedzialność: moduł odczytuje znaczniki zakresu sesji, ustala tryb oceny (zakres ze znacznikiem,
//   zakres bez znacznika albo proces poza zakresem sesji), rozpoznaje zakres procesu z hierarchii
//   cgroup oraz udostępnia znacznik zakończonego procesu nadzorcy.
// Zależności: moduł konfiguracji zmiennych środowiskowych, operacje systemu plików środowiska
//   uruchomieniowego oraz moduły formatowania i wartości zgodnych z Pythonem.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { closeSync, constants, fstatSync, openSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { defineGroup, readGroup } from "../../config/index.ts";
import type { EnvSource } from "../../config/index.ts";
import { pythonSplit, pythonStrip } from "./python-format.ts";
import { pythonRegex } from "./python-regex.ts";
import { isPyDict, pyStr, pyTruthy } from "./work-mode/python-value.ts";
import type { PyDict } from "./work-mode/python-value.ts";
import { isPyInt, loadsJson, pyNumeric } from "./python-os.ts";

/** Stała dotyczy: grupa zmiennych SESSION_MARKER: katalog znaczników i katalog `/proc`. */
const SESSION_MARKER = defineGroup("SESSION_MARKER", {
  DIRECTORY: { kind: "string", fallback: "/run/danaco-sessions" },
  PROC_ROOT: { kind: "string", fallback: "/proc" },
});

/** Stała dotyczy: nazwa zakresu sesji `danaco-agent-<projekt>-<profil>-<id>`. */
const SCOPE_NAME = pythonRegex("^danaco-agent-[a-z0-9][a-z0-9-]*-[0-9a-f]{8}$");

/** Stała dotyczy: nazwa zakresu procesu nadzorcy. */
const SUPERVISOR_SCOPE = pythonRegex("^danaco-agent-supervisor-[0-9a-f]{8}$");

/** Stała dotyczy: profil procesu nadzorcy (podprofil weryfikatora). */
const SUPERVISOR_PROFILE = pythonRegex("^danaco-official/subagent-verifier-[a-z0-9][a-z0-9-]*$");

/** Stała dotyczy: skrót SHA-256 wyniku w zapisie szesnastkowym. */
const HASH = pythonRegex("^[0-9a-f]{64}$");

/** Stała dotyczy: zakres `danaco-agent-*` w wierszu pliku cgroup. */
const SCOPE_IN_CGROUP = pythonRegex(String.raw`/(danaco-agent-[A-Za-z0-9_.:-]+)\.scope$`);

/** Stała dotyczy: tryb decyzji: zakres z ważnym znacznikiem. */
const MODE_MARKER = "znacznik";

/** Stała dotyczy: tryb decyzji: zakres `danaco-agent-*` bez ważnego znacznika. */
const MODE_NONE = "brak-znacznika";

/** Stała oznacza tryb decyzji dla procesu poza zakresem sesji. */
const MODE_ACCOUNT = "konto";

interface SessionMarkerContext {
  directory: string;
  procRoot: string;
  cgroupFile: string | null;
  requireRoot: boolean;
  now: () => number;
}

/** Typ dotyczy: rozstrzygnięcie trybu: tryb, nazwa zakresu i odczytany znacznik. */
interface MarkerDecision {
  mode: string;
  scope: string | null;
  marker: PyDict | null;
}

function sessionMarkerContext(env: EnvSource): SessionMarkerContext {
  const values = readGroup(SESSION_MARKER, env);
  return {
    directory: values.DIRECTORY,
    procRoot: values.PROC_ROOT,
    cgroupFile: null,
    requireRoot: true,
    now: () => Date.now() / 1000,
  };
}

/** Zwraca część wiersza cgroup po drugim dwukropku, jak `split(":", 2)[-1]`. */
function cgroupPath(line: string): string {
  const parts = line.split(":");
  return parts.length <= 3 ? (parts[parts.length - 1] ?? "") : parts.slice(2).join(":");
}

function readStrictText(path: string): string {
  const bytes = readFileSync(path);
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    const error = new Error("'utf-8' codec can't decode bytes in " + path);
    error.name = "UnicodeDecodeError";
    throw error;
  }
}

function processScope(context: SessionMarkerContext, pid: number | string = "self", file: string | null = null): string | null {
  let text: string;
  try {
    text = readStrictText(file || context.cgroupFile || join(context.procRoot, String(pid), "cgroup"));
  } catch (error) {
    if (error instanceof Error && error.name === "UnicodeDecodeError") throw error;
    return null;
  }
  for (const line of text.split(/(?<=\r\n|\r(?!\n)|\n)/)) {
    const match = SCOPE_IN_CGROUP.exec(cgroupPath(pythonStrip(line)));
    if (match) return match[1] ?? null;
  }
  return null;
}

/** Zwraca czas startu procesu w taktach (pole 22 `stat`) albo `null`, gdy procesu nie ma. */
function processStart(context: SessionMarkerContext, pid: unknown): number | null {
  let text: string;
  try {
    text = new TextDecoder("utf-8").decode(readFileSync(join(context.procRoot, pyStr(pid), "stat")));
  } catch {
    return null;
  }
  const field = pythonSplit(text.slice(text.lastIndexOf(")") + 2))[19];
  if (field === undefined) return null;
  const compact = pythonStrip(field);
  if (!/^[+-]?[0-9]+(?:_[0-9]+)*$/.test(compact)) return null;
  return Number(compact.replaceAll("_", ""));
}

function markerPath(scope: string, directory: string): string {
  return join(directory, scope);
}

/**
 * Otwiera znacznik bez podążania za dowiązaniem i zwraca stan pliku oraz odczytaną wartość JSON.
 */
function readMarkerFile(path: string): { mode: number; uid: number; data: unknown } | null {
  let descriptor: number;
  try {
    descriptor = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW);
  } catch {
    return null;
  }
  try {
    const info = fstatSync(descriptor);
    if (!info.isFile()) return { mode: info.mode, uid: info.uid, data: undefined };
    const text = new TextDecoder("utf-8", { fatal: true }).decode(readFileSync(descriptor));
    return { mode: info.mode, uid: info.uid, data: loadsJson(text) };
  } catch {
    return null;
  } finally {
    closeSync(descriptor);
  }
}

function load(context: SessionMarkerContext, scope: string, directory = context.directory, requireRoot = context.requireRoot): PyDict | null {
  if (!SCOPE_NAME.test(scope || "")) return null;
  const file = readMarkerFile(markerPath(scope, directory));
  if (file === null || file.data === undefined || (requireRoot && file.uid !== 0)) return null;
  const data = file.data;
  if (!isPyDict(data) || data["scope"] !== scope) return null;
  const pid = data["pid"];
  const start = data["start"];
  if (!isPyInt(pid) || !isPyInt(start)) return null;
  const started = processStart(context, pid);
  if (started === null || started !== pyNumeric(start)) return null;
  return data;
}

/**
 * Zwraca znacznik procesu nadzorcy ze skrótem wyniku (bez warunku żywego procesu) albo `null`.
 */
function supervisorResult(context: SessionMarkerContext, scope: string, directory = context.directory, requireRoot = context.requireRoot): PyDict | null {
  if (!SUPERVISOR_SCOPE.test(scope || "")) return null;
  const file = readMarkerFile(markerPath(scope, directory));
  if (file === null || file.data === undefined) return null;
  if (requireRoot && (file.uid !== 0 || (file.mode & 0o022) !== 0)) return null;
  const data = file.data;
  if (!isPyDict(data) || data["scope"] !== scope) return null;
  const profile = pyTruthy(data["profile"]) ? pyStr(data["profile"]) : "";
  const hash = pyTruthy(data["result_sha256"]) ? pyStr(data["result_sha256"]) : "";
  if (!SUPERVISOR_PROFILE.test(profile) || data["pipe"] !== true || !HASH.test(hash)) return null;
  return data;
}

function decision(context: SessionMarkerContext, pid: number | string = "self", directory = context.directory, cgroupFile: string | null = null, requireRoot = context.requireRoot): MarkerDecision {
  const scope = processScope(context, pid, cgroupFile);
  if (scope === null) return { mode: MODE_ACCOUNT, scope: null, marker: null };
  const marker = load(context, scope, directory, requireRoot);
  return { mode: marker ? MODE_MARKER : MODE_NONE, scope, marker };
}

export {
  HASH,
  MODE_ACCOUNT,
  MODE_MARKER,
  MODE_NONE,
  SCOPE_NAME,
  SESSION_MARKER,
  SUPERVISOR_PROFILE,
  SUPERVISOR_SCOPE,
  decision,
  load,
  markerPath,
  processScope,
  processStart,
  sessionMarkerContext,
  supervisorResult,
};
export type { MarkerDecision, SessionMarkerContext };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
