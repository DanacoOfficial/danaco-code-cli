// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: session (program Danaco Terminal w sektorze narzędzi natywnych Danaco Code).
// Odpowiedzialność: moduł dostarcza kod prowadzący polecenia powłok bash i PowerShell,
//   odczytuje dane sesji z wyjścia kodu prowadzącego, udostępnia wykaz sesji terminala oraz
//   porządkuje polecenia jednej sesji w kolejce, nadając prawo zapisu stanu najnowszemu poleceniu.
// Zależności: typy Clock i SessionAccess z modułu wspólnego narzędzi natywnych oraz moduły
//   systemu plików i ścieżek środowiska wykonawczego (node:fs, node:path).
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import type { Clock, SessionAccess } from "../core/index.ts";

/** Dialekt powłoki prowadzącej polecenie: bash albo PowerShell. */
type Dialect = "bash" | "powershell";

/** Nazwa obszaru sesji narzędzi, w którym program Danaco Terminal przechowuje stan sesji. */
const PROGRAM_AREA = "terminal";
const SESSIONS_DIRECTORY = "sessions";
/** Nazwa sesji terminala przyjmowana, gdy wywołanie nie wskazuje innej. */
const DEFAULT_SESSION = "main";
/** Wzorzec dopuszczalnej nazwy sesji terminala podawanej w parametrze wywołania. */
const SESSION_NAME_PATTERN = "^[A-Za-z0-9_-]{1,32}$";

/** Znak początku wiersza danych sesji dopisywanego przez kod prowadzący na końcu stderr. */
const META_MARK = "\u001e";
const META_PREFIX = META_MARK + "danaco ";

/**
 * Kod prowadzący polecenie bash. Pierwszy wiersz kończy się wykonaniem polecenia, więc numery wierszy
 * w komunikatach odpowiadają poleceniu agenta. Kod nie tworzy podprocesów; zrzut `state.new` przetwarza narzędzie.
 */
const BASH_DRIVER = [
  [
    "__danaco_c=$1 __danaco_d=$2 __danaco_i=$3 __danaco_k=$4 __danaco_w=$5 __danaco_m=$6 __danaco_t=$7 __danaco_e=$8",
    "builtin shift $#",
    "builtin shopt -s expand_aliases",
    '[ ! -s "$__danaco_d/state" ] || builtin source "$__danaco_d/state"',
    "__danaco_restore() { builtin local IFS=$' \\t\\n' __danaco_v; for __danaco_v in ${__danaco_unset:-}; do builtin unset -- \"$__danaco_v\"; done; builtin return 0; }",
    "__danaco_state() { builtin local __danaco_v='';" +
      ' IFS= builtin read -r __danaco_v < "$__danaco_d/turn"; [ "$__danaco_v" = "$__danaco_i" ] || builtin return 2;' +
      " { builtin declare -p; builtin printf '__danaco_unset=%q\\n' \"${__danaco_unset:-}\"; builtin shopt -p; builtin shopt -p -o;" +
      " builtin printf '%s\\n' 'set +o errexit' 'set +o history' 'set +o xtrace' 'set +o verbose'; builtin alias -p; builtin declare -f; }" +
      ' >| "$__danaco_d/state.new" 2>/dev/null; }',
    "__danaco_restore",
    '[ -z "$__danaco_w" ] || builtin cd -- "$__danaco_w" || builtin exit 125',
    '[ "$__danaco_m" -le 0 ] || builtin ulimit -S -v "$__danaco_m" || builtin exit 125',
    '[ "$__danaco_t" -le 0 ] || builtin ulimit -S -t "$__danaco_t" || builtin exit 125',
    'for __danaco_v in ${!__DANACO_ENV_*}; do builtin export "${__danaco_v#__DANACO_ENV_}=${!__danaco_v}"; builtin unset "$__danaco_v"; done',
    '[ "$__danaco_e" != 1 ] || exec 2>&1',
    'builtin eval "$__danaco_c"',
  ].join("; "),
  "{ __danaco_r=$?; builtin set +x +v; } 2>/dev/null",
  "__danaco_s=0",
  '[ "$__danaco_k" != 1 ] || { __danaco_state && __danaco_s=1 || __danaco_s=2; }',
  "builtin printf '\\036danaco %s 0 %s\\n' \"$__danaco_s\" \"$PWD\" >&2",
  "builtin exit $__danaco_r",
].join("\n");

/**
 * Kod prowadzący polecenie bash na celu zdalnym. Cel zdalny nie widzi katalogu stanu sesji hosta lokalnego,
 * więc kod nie odtwarza ani nie zapisuje migawki zmiennych; przenosi wyłącznie katalog roboczy, który
 * zwraca w wierszu danych sesji. Limity zasobów i środowisko ustawia po stronie celu.
 */
const REMOTE_BASH_DRIVER = [
  [
    "__danaco_c=$1 __danaco_w=$2 __danaco_m=$3 __danaco_t=$4 __danaco_e=$5",
    "builtin shift $#",
    "builtin shopt -s expand_aliases",
    '[ -z "$__danaco_w" ] || builtin cd -- "$__danaco_w" || builtin exit 125',
    '[ "$__danaco_m" -le 0 ] || builtin ulimit -S -v "$__danaco_m" || builtin exit 125',
    '[ "$__danaco_t" -le 0 ] || builtin ulimit -S -t "$__danaco_t" || builtin exit 125',
    'for __danaco_v in ${!__DANACO_ENV_*}; do builtin export "${__danaco_v#__DANACO_ENV_}=${!__danaco_v}"; builtin unset "$__danaco_v"; done',
    '[ "$__danaco_e" != 1 ] || exec 2>&1',
    'builtin eval "$__danaco_c"',
  ].join("; "),
  "{ __danaco_r=$?; builtin set +x +v; } 2>/dev/null",
  "builtin printf '\\036danaco 1 0 %s\\n' \"$PWD\" >&2",
  "builtin exit $__danaco_r",
].join("\n");

/**
 * Wyrażenie PowerShell z treścią błędu `$_`. Błąd, którego położenie wskazuje kod prowadzący (błąd składni
 * polecenia, `Write-Error` na poziomie polecenia), jest podawany jako nazwa i komunikat, bez wiersza kodu
 * prowadzącego i nazw jego zmiennych.
 */
const POWERSHELL_ERROR_TEXT =
  "$(if (($__t = (Out-String -InputObject $_).TrimEnd()) -notmatch '__danaco') { $__t } else { $__x = $_.Exception; while ($__x.InnerException) { $__x = $__x.InnerException }; " +
  "$(if ($__x -is [System.Management.Automation.ParseException]) { 'Syntax error' } elseif ($__x -is [Microsoft.PowerShell.Commands.WriteErrorException]) { 'Write-Error' } elseif ($_.InvocationInfo.MyCommand.Name) { $_.InvocationInfo.MyCommand.Name } else { $__x.GetType().Name }) + ': ' + $__x.Message })";

/**
 * Kod prowadzący polecenie PowerShell: odtwarza zmienne, funkcje, środowisko i katalog z migawki, wykonuje
 * polecenie w zasięgu globalnym, zlicza błędy niekończące i zapisuje migawkę. Dane wywołania są w zmiennych
 * środowiska `__DANACO_*`, usuwanych przed poleceniem.
 */
const POWERSHELL_DRIVER = [
  "$ProgressPreference = 'SilentlyContinue'",
  "$ErrorActionPreference = $env:__DANACO_ON_ERROR",
  "if ($PSStyle) { $PSStyle.OutputRendering = 'PlainText' }",
  "$__danaco = @{ Command = $env:__DANACO_COMMAND; Dir = $env:__DANACO_STATE; Id = $env:__DANACO_ID; Keep = $env:__DANACO_KEEP; Cwd = $env:__DANACO_CWD; Errors = 0; Code = 0; Saved = 0; Variables = @((Get-Variable).Name) + @('LASTEXITCODE', 'Matches', 'PSItem', '_', 'input', 'args', 'foreach', 'switch', 'this', 'StackTrace', 'Error'); Functions = @((Get-ChildItem function:).Name) }",
  "'COMMAND','STATE','ID','KEEP','CWD','ON_ERROR' | ForEach-Object { Remove-Item \"env:__DANACO_$_\" -ErrorAction Ignore }",
  "$__danaco.BaseEnv = @((Get-ChildItem env:).Name); $__danaco.Removed = @()",
  "$__danaco.File = Join-Path $__danaco.Dir 'state.clixml'",
  "if ((Test-Path -LiteralPath $__danaco.File) -and (Get-Item -LiteralPath $__danaco.File).Length -gt 0) {",
  "  $__danaco.State = Import-Clixml -LiteralPath $__danaco.File",
  "  foreach ($__k in $__danaco.State.Env.Keys) { Set-Item -LiteralPath \"env:$__k\" -Value $__danaco.State.Env[$__k] }",
  "  if ($__danaco.State.Removed) { $__danaco.Removed = @($__danaco.State.Removed); foreach ($__k in $__danaco.Removed) { Remove-Item -LiteralPath \"env:$__k\" -ErrorAction Ignore } }",
  "  foreach ($__k in $__danaco.State.Variables.Keys) { Set-Variable -Name $__k -Value $__danaco.State.Variables[$__k] -Scope Global -ErrorAction Ignore }",
  "  foreach ($__k in $__danaco.State.Functions.Keys) { Set-Item -LiteralPath \"function:global:$__k\" -Value ([scriptblock]::Create($__danaco.State.Functions[$__k])) }",
  "  if ($__danaco.State.Cwd -and (Test-Path -LiteralPath $__danaco.State.Cwd)) { Set-Location -LiteralPath $__danaco.State.Cwd }",
  "}",
  "if ($__danaco.Cwd) { Set-Location -LiteralPath $__danaco.Cwd -ErrorAction Stop }",
  "$global:LASTEXITCODE = 0",
  "try {",
  "  . ([scriptblock]::Create($__danaco.Command)) 2>&1 | ForEach-Object {",
  "    if ($_ -isnot [System.Management.Automation.ErrorRecord]) { $_ }",
  "    elseif ($_.Exception -is [System.Management.Automation.RemoteException]) { [Console]::Error.WriteLine($_.Exception.Message) }",
  "    else { $__danaco.Errors++; [Console]::Error.WriteLine(" + POWERSHELL_ERROR_TEXT + ") }",
  "  } | Out-Default",
  "} catch {",
  "  $__danaco.Errors++; $__danaco.Code = 1",
  "  [Console]::Error.WriteLine(" + POWERSHELL_ERROR_TEXT + ")",
  "}",
  "if ($__danaco.Code -eq 0 -and $global:LASTEXITCODE) { $__danaco.Code = $global:LASTEXITCODE }",
  "if ($__danaco.Keep -eq '1') {",
  "  $__danaco.Saved = 2",
  "  if ((Get-Content -LiteralPath (Join-Path $__danaco.Dir 'turn') -Raw -ErrorAction Ignore) -eq $__danaco.Id) {",
  "    $__s = @{ Variables = @{}; Functions = @{}; Env = @{}; Cwd = (Get-Location).Path }",
  "    foreach ($__v in Get-Variable) { if ($__danaco.Variables -notcontains $__v.Name -and $__v.Name -notlike '__*' -and -not ($__v.Options -band 'Constant')) { $__s.Variables[$__v.Name] = $__v.Value } }",
  "    foreach ($__f in Get-ChildItem function:) { if ($__danaco.Functions -notcontains $__f.Name) { $__s.Functions[$__f.Name] = $__f.Definition } }",
  "    foreach ($__e in Get-ChildItem env:) { $__s.Env[$__e.Name] = $__e.Value }",
  "    $__s.Removed = @(@($__danaco.BaseEnv) + @($__danaco.Removed) | Select-Object -Unique | Where-Object { -not $__s.Env.ContainsKey($_) })",
  "    $__s | Export-Clixml -LiteralPath $__danaco.File -Depth 4",
  "    [System.IO.File]::WriteAllText((Join-Path $__danaco.Dir 'cwd'), $__s.Cwd)",
  "    $__danaco.Saved = 1",
  "  }",
  "}",
  "[Console]::Error.WriteLine([char]0x1e + 'danaco ' + $__danaco.Saved + ' ' + $__danaco.Errors + ' ' + (Get-Location).Path)",
  "exit $__danaco.Code",
].join("\n");

/** Dane sesji odczytane z ostatniego wiersza kodu prowadzącego. */
interface SessionMeta {
  /** 0 — zapis stanu nie był zlecony, 1 — stan zapisany, 2 — stan odrzucony (sesję przejęło nowsze polecenie albo zapis się nie powiódł). */
  saved: number;
  errors: number;
  cwd: string;
}

/** Rozdziela wiersz wyjścia na treść polecenia i dane sesji; wiersz bez znacznika wraca bez zmian. */
function parseMeta(line: string): { text: string | null; meta: SessionMeta | null } {
  const at = line.indexOf(META_PREFIX);
  if (at === -1) return { text: line, meta: null };
  const match = /^(\d) (\d+) (.*)$/.exec(line.slice(at + META_PREFIX.length));
  if (match === null) return { text: line, meta: null };
  return { text: at === 0 ? null : line.slice(0, at), meta: { saved: Number(match[1]), errors: Number(match[2]), cwd: match[3] ?? "" } };
}

/** Ścieżka względna katalogu stanu sesji w katalogu sesji narzędzi. */
function stateDirectory(dialect: Dialect, name: string): string {
  return [PROGRAM_AREA, SESSIONS_DIRECTORY, dialect + "-" + name].join("/");
}

function readText(path: string): string {
  return existsSync(path) ? readFileSync(path, "utf8").trim() : "";
}

/** Bieżący katalog sesji terminala z migawki; pusty napis, gdy sesja nie ma stanu albo katalog nie istnieje. */
function sessionCwd(session: SessionAccess, dialect: Dialect, name: string, remote = false): string {
  const cwd = readText(session.path(stateDirectory(dialect, name), "cwd"));
  // Katalog celu zdalnego nie istnieje na hoście lokalnym, więc jego obecność sprawdza dopiero polecenie na celu.
  return cwd !== "" && (remote || existsSync(cwd)) ? cwd : "";
}

/** Opis pojedynczej sesji terminala udostępniany poleceniu `sessions` narzędzia Work oraz Operatorowi. */
interface SessionInfo {
  dialect: Dialect;
  name: string;
  cwd: string;
  /** Identyfikator zadania, które ostatnio przejęło sesję. */
  turn: string;
  /** Czas ostatniego zapisu stanu w milisekundach epoki albo `null`, gdy stan nie został zapisany. */
  savedAt: number | null;
  /** Czy polecenie sesji trwa albo czeka w kolejce w tym procesie. */
  busy: boolean;
  /** PID trwałego procesu sesji albo `null`, gdy sesję prowadzi migawka stanu. */
  pid: number | null;
}

/** PID trwałych procesów sesji według katalogu stanu; wpisy prowadzi moduł trwałej sesji. */
const sessionPids = new Map<string, number>();

/** Wykaz sesji terminala w katalogu sesji narzędzi (dla polecenia `sessions` narzędzia Work i dla Operatora). */
function listSessions(session: SessionAccess): SessionInfo[] {
  const root = session.path(PROGRAM_AREA, SESSIONS_DIRECTORY);
  if (!existsSync(root)) return [];
  const found: SessionInfo[] = [];
  for (const entry of readdirSync(root).sort()) {
    const match = /^(bash|powershell)-(.+)$/.exec(entry);
    if (match === null) continue;
    const directory = join(root, entry);
    const dialect = match[1] as Dialect;
    const state = join(directory, dialect === "bash" ? "state" : "state.clixml");
    found.push({ dialect, name: match[2] ?? "", cwd: readText(join(directory, "cwd")), turn: readText(join(directory, "turn")), savedAt: existsSync(state) ? statSync(state).mtimeMs : null, busy: queues.has(directory), pid: sessionPids.get(directory) ?? null });
  }
  return found;
}

/** Wpis wykazu sesji w układzie interfejsu `terminal` oczekiwanego przez narzędzie Work. */
interface SessionEntry {
  name: string;
  pid: number | null;
  cwd: string;
  busy: boolean;
  work_id: string | null;
}

/** Interfejs `terminal` dla `context.service`: wykaz sesji; sesja PowerShell ma nazwę z przedrostkiem `powershell:`. */
function sessionsService(session: SessionAccess): { sessions(): SessionEntry[] } {
  const entry = (item: SessionInfo): SessionEntry => ({ name: item.dialect === "bash" ? item.name : "powershell:" + item.name, pid: item.pid, cwd: item.cwd, busy: item.busy, work_id: item.turn === "" ? null : item.turn });
  return { sessions: () => listSessions(session).map(entry) };
}

/** Miejsce polecenia w kolejce jednej sesji terminala wraz z informacją o prawie zapisu stanu. */
interface Turn {
  /** Identyfikator zadania tej samej sesji, którego nie doczekano; jego stan nie wróci do sesji. */
  overtook: string | null;
  /** Czy żadne późniejsze polecenie nie przejęło sesji. */
  latest(): boolean;
  release(): void;
}

const queues = new Map<string, { id: string; done: Promise<void> }>();
const holders = new Map<string, string>();

/**
 * Ustawia polecenia jednej sesji terminala w kolejce. Polecenie czeka na poprzednie najwyżej `patienceMs`;
 * po tym czasie rusza od ostatniej migawki, a wyprzedzone polecenie traci prawo zapisu stanu.
 */
async function takeTurn(key: string, id: string, clock: Clock, signal: AbortSignal, patienceMs: number): Promise<Turn> {
  const previous = queues.get(key);
  let finish: () => void = () => undefined;
  const done = new Promise<void>((resolveDone) => {
    finish = resolveDone;
  });
  queues.set(key, { id, done });
  const latest = (): boolean => holders.get(key) === id;
  const release = (): void => {
    finish();
    if (queues.get(key)?.done === done) queues.delete(key);
  };
  if (previous === undefined) {
    holders.set(key, id);
    return { overtook: null, latest, release };
  }
  const outcome = await new Promise<"done" | "late" | "stopped">((settle) => {
    const cancel = clock.setTimeout(() => settle("late"), patienceMs, { unref: true });
    void previous.done.then(() => {
      cancel();
      settle("done");
    });
    signal.addEventListener("abort", () => settle("stopped"), { once: true });
  });
  if (outcome !== "stopped") holders.set(key, id);
  return { overtook: outcome === "late" ? previous.id : null, latest, release };
}

export { BASH_DRIVER, REMOTE_BASH_DRIVER, POWERSHELL_DRIVER, POWERSHELL_ERROR_TEXT, META_MARK, sessionPids, DEFAULT_SESSION, SESSION_NAME_PATTERN, PROGRAM_AREA, parseMeta, stateDirectory, sessionCwd, listSessions, sessionsService, takeTurn };
export type { Dialect, SessionMeta, SessionInfo, SessionEntry, Turn };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
