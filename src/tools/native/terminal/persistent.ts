// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: persistent (program Danaco Terminal w sektorze narzędzi natywnych Danaco Code).
// Odpowiedzialność: moduł prowadzi trwały proces sesji PowerShell, przekazuje mu kolejne polecenia,
//   odbiera ich wyjście i dane sesji, zapisuje migawkę stanu oraz zarządza cyklem życia procesu,
//   w tym jego zakończeniem po bezczynności albo po unieważnieniu stanu.
// Zależności: stała WORK_DIRECTORY oraz typy ServiceProcess, ServiceProcessRecord, SpawnOutcome
//   i ToolContext z modułu wspólnego narzędzi natywnych, moduł session programu Danaco Terminal
//   oraz moduły systemu plików środowiska wykonawczego (node:fs).
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { closeSync, openSync, writeSync } from "node:fs";
import { WORK_DIRECTORY } from "../core/index.ts";
import type { ServiceProcess, ServiceProcessRecord, SpawnOutcome, ToolContext } from "../core/index.ts";
import { META_MARK, POWERSHELL_ERROR_TEXT, sessionPids } from "./session.ts";
import type { SessionMeta } from "./session.ts";

type Stream = "stdout" | "stderr";

const MARK_PREFIX = META_MARK + "danaco ";
/** Przedrostek nazwy procesu usługowego trwałej sesji PowerShell. */
const SERVICE_PREFIX = "terminal-pwsh-";
/** Numer plików wyjścia polecenia trwałej sesji; procesy `context.spawn` zadania numeruje rdzeń od 1. */
const OUTPUT_SEQUENCE = 0;
const FLUSH_BYTES = 65_536;

/** Wejście poleceń trafia do deskryptora 3, a standardowe wejście poleceń sesji jest zamknięte. */
const DESCRIPTOR_PRELUDE = 'exec 3<&0 </dev/null; exec "$@"';

const HOST_BODY = [
  "$ErrorActionPreference = $__danaco.Req.onError",
  "$global:LASTEXITCODE = 0",
  "try {",
  "  . ([scriptblock]::Create($__danaco.Command)) 2>&1 | ForEach-Object {",
  "    if ($_ -isnot [System.Management.Automation.ErrorRecord]) { $_ }",
  "    elseif ($_.Exception -is [System.Management.Automation.RemoteException]) { $__danaco.Err.WriteLine($_.Exception.Message) }",
  "    else { $__danaco.Errors++; $__danaco.Err.WriteLine(" + POWERSHELL_ERROR_TEXT + ") }",
  "  } | Out-Default",
  "} catch {",
  "  $__danaco.Errors++; $__danaco.Code = 1",
  "  $__danaco.Err.WriteLine(" + POWERSHELL_ERROR_TEXT + ")",
  "}",
  "if ($__danaco.Code -eq 0 -and $global:LASTEXITCODE) { $__danaco.Code = $global:LASTEXITCODE }",
].join("\n");

const HOST_ONCE = [
  "$ProgressPreference = 'SilentlyContinue'",
  "foreach ($__k in $__danaco.Vars.Keys) { Set-Variable -Name $__k -Value $__danaco.Vars[$__k] -Scope Global -ErrorAction Ignore }",
  "foreach ($__k in $__danaco.Fn.Keys) { Set-Item -LiteralPath \"function:global:$__k\" -Value ([scriptblock]::Create($__danaco.Fn[$__k])) }",
  "Set-Location -LiteralPath $__danaco.Cwd -ErrorAction Stop",
  HOST_BODY,
].join("\n");

/**
 * Kod prowadzący trwałą sesję PowerShell. Czyta z deskryptora 3 żądania JSON (polecenie w base64), wykonuje
 * polecenie w zasięgu globalnym albo, jednorazowe, w osobnej przestrzeni wykonania z kopią zmiennych i funkcji
 * sesji, kończy je wierszem znacznika na obu strumieniach i dopiero potem zapisuje migawkę stanu.
 */
const POWERSHELL_HOST = [
  "$ProgressPreference = 'SilentlyContinue'",
  "if ($PSStyle) { $PSStyle.OutputRendering = 'PlainText' }",
  "$__danaco = @{ In = [System.IO.StreamReader]::new([System.IO.FileStream]::new([Microsoft.Win32.SafeHandles.SafeFileHandle]::new([IntPtr]3, $true), [System.IO.FileAccess]::Read)); Dir = $env:__DANACO_STATE; Mark = [char]0x1e + 'danaco '; Variables = @{}; Functions = @{} }",
  "foreach ($__k in @((Get-Variable).Name) + @('LASTEXITCODE', 'Matches', 'PSItem', '_', 'input', 'args', 'foreach', 'switch', 'this', 'StackTrace', 'Error')) { $__danaco.Variables[$__k] = 1 }",
  "foreach ($__k in (Get-ChildItem function:).Name) { $__danaco.Functions[$__k] = 1 }",
  "Remove-Item env:__DANACO_STATE -ErrorAction Ignore",
  "$__danaco.BaseEnv = @((Get-ChildItem env:).Name); $__danaco.Removed = @()",
  "$__danaco.File = Join-Path $__danaco.Dir 'state.clixml'",
  "$__danaco.Body = @'\n" + HOST_BODY + "\n'@",
  "$__danaco.Once = @'\n" + HOST_ONCE + "\n'@",
  "$__danaco.Collect = {",
  "  $__danaco.Vars = @{}; $__danaco.Fn = @{}",
  "  foreach ($__v in Get-Variable -Scope Global) { if (-not $__danaco.Variables.ContainsKey($__v.Name) -and $__v.Name -notlike '__*' -and -not ($__v.Options -band 'Constant')) { $__danaco.Vars[$__v.Name] = $__v.Value } }",
  "  foreach ($__f in Get-ChildItem function:) { if (-not $__danaco.Functions.ContainsKey($__f.Name)) { $__danaco.Fn[$__f.Name] = $__f.Definition } }",
  "}",
  "try {",
  "  if ((Test-Path -LiteralPath $__danaco.File) -and (Get-Item -LiteralPath $__danaco.File).Length -gt 0) {",
  "    $__danaco.State = Import-Clixml -LiteralPath $__danaco.File",
  "    foreach ($__k in $__danaco.State.Env.Keys) { Set-Item -LiteralPath \"env:$__k\" -Value $__danaco.State.Env[$__k] }",
  "    if ($__danaco.State.Removed) { $__danaco.Removed = @($__danaco.State.Removed); foreach ($__k in $__danaco.Removed) { Remove-Item -LiteralPath \"env:$__k\" -ErrorAction Ignore } }",
  "    foreach ($__k in $__danaco.State.Variables.Keys) { Set-Variable -Name $__k -Value $__danaco.State.Variables[$__k] -Scope Global -ErrorAction Ignore }",
  "    foreach ($__k in $__danaco.State.Functions.Keys) { Set-Item -LiteralPath \"function:global:$__k\" -Value ([scriptblock]::Create($__danaco.State.Functions[$__k])) }",
  "    if ($__danaco.State.Cwd -and (Test-Path -LiteralPath $__danaco.State.Cwd)) { Set-Location -LiteralPath $__danaco.State.Cwd }",
  "    $__danaco.State = $null",
  "  }",
  "} catch { $__danaco.State = $null }",
  "while ($null -ne ($__danaco.Line = $__danaco.In.ReadLine())) {",
  "  $__danaco.Req = ConvertFrom-Json $__danaco.Line",
  "  $__danaco.Command = [System.Text.Encoding]::UTF8.GetString([System.Convert]::FromBase64String($__danaco.Req.command))",
  "  $__danaco.Errors = 0; $__danaco.Code = 0; $__danaco.Saved = 0",
  "  $__danaco.Err = if ($__danaco.Req.merge) { [Console]::Out } else { [Console]::Error }",
  "  if ($__danaco.Req.once) {",
  "    $__danaco.Environment = [System.Environment]::GetEnvironmentVariables()",
  "    $__danaco.Cwd = if ($__danaco.Req.cwd) { $__danaco.Req.cwd } else { (Get-Location).Path }",
  "    try {",
  "      . $__danaco.Collect",
  "      $__danaco.Rs = [runspacefactory]::CreateRunspace($Host); $__danaco.Rs.Open()",
  "      foreach ($__p in $__danaco.Req.env.PSObject.Properties) { Set-Item -LiteralPath \"env:$($__p.Name)\" -Value $__p.Value }",
  "      $__danaco.Rs.SessionStateProxy.SetVariable('__danaco', $__danaco)",
  "      $__danaco.Ps = [powershell]::Create(); $__danaco.Ps.Runspace = $__danaco.Rs",
  "      $null = $__danaco.Ps.AddScript($__danaco.Once)",
  "      $null = $__danaco.Ps.Invoke()",
  "    } catch {",
  "      $__danaco.Errors++; $__danaco.Code = 1",
  "      $__danaco.Err.WriteLine(" + POWERSHELL_ERROR_TEXT + ")",
  "    } finally {",
  "      if ($__danaco.Ps) { $__danaco.Ps.Dispose(); $__danaco.Ps = $null }",
  "      if ($__danaco.Rs) { $__danaco.Rs.Dispose(); $__danaco.Rs = $null }",
  "      foreach ($__e in @(Get-ChildItem env:)) { if (-not $__danaco.Environment.Contains($__e.Name)) { Remove-Item -LiteralPath \"env:$($__e.Name)\" -ErrorAction Ignore } }",
  "      foreach ($__k in $__danaco.Environment.Keys) { if ([System.Environment]::GetEnvironmentVariable($__k) -cne $__danaco.Environment[$__k]) { Set-Item -LiteralPath \"env:$__k\" -Value $__danaco.Environment[$__k] } }",
  "      $__danaco.Vars = $null; $__danaco.Fn = $null",
  "    }",
  "  } else {",
  "    . ([scriptblock]::Create($__danaco.Body))",
  "  }",
  "  if ($__danaco.Req.keep) { $__danaco.Saved = if ((Get-Content -LiteralPath (Join-Path $__danaco.Dir 'turn') -Raw -ErrorAction Ignore) -eq $__danaco.Req.id) { 1 } else { 2 } }",
  "  $__danaco.Tail = $__danaco.Mark + $__danaco.Req.mark + ' end ' + $__danaco.Saved + ' ' + $__danaco.Errors + ' ' + $__danaco.Code + ' ' + (Get-Location).Path",
  "  [Console]::Out.WriteLine($__danaco.Tail); [Console]::Error.WriteLine($__danaco.Tail)",
  "  if ($__danaco.Saved -eq 1) {",
  "    try {",
  "      . $__danaco.Collect",
  "      $__danaco.Env = [System.Environment]::GetEnvironmentVariables(); $__danaco.Gone = @{}",
  "      foreach ($__k in @($__danaco.BaseEnv) + @($__danaco.Removed)) { if (-not $__danaco.Env.Contains($__k)) { $__danaco.Gone[$__k] = 1 } }",
  "      $__danaco.Removed = @($__danaco.Gone.Keys)",
  "      [System.IO.File]::WriteAllText($__danaco.File + '.new', [System.Management.Automation.PSSerializer]::Serialize(@{ Variables = $__danaco.Vars; Functions = $__danaco.Fn; Env = $__danaco.Env; Removed = $__danaco.Removed; Cwd = (Get-Location).Path }, 4))",
  "      [System.IO.File]::Move($__danaco.File + '.new', $__danaco.File, $true)",
  "      [System.IO.File]::WriteAllText((Join-Path $__danaco.Dir 'cwd'), (Get-Location).Path)",
  "    } catch { $__danaco.Saved = 2 }",
  "    $__danaco.Vars = $null; $__danaco.Fn = $null; $__danaco.Env = $null",
  "  }",
  "  [Console]::Error.WriteLine($__danaco.Mark + $__danaco.Req.mark + ' saved')",
  "}",
].join("\n");

/** Polecenie przekazywane trwałej sesji. */
interface PersistentCommand {
  /** Ścieżka bezwzględna katalogu stanu sesji terminala; klucz procesu sesji. */
  stateDir: string;
  sessionName: string;
  command: string;
  /** Czy stan sesji ma zostać zapisany po poleceniu; `false` oznacza wykonanie jednorazowe w osobnej przestrzeni. */
  keep: boolean;
  cwd: string;
  env: Record<string, string>;
  onError: string;
  merge: boolean;
  timeoutMs: number | undefined;
  /** Katalog startu procesu sesji. */
  baseCwd: string;
  /** Wiersz poleceń programu pwsh z kodem prowadzącym jako ostatnim argumentem dodawanym przez moduł. */
  program: string[];
  processEnv: Record<string, string>;
  idleMs: number;
  /** Uruchomienie procesu sesji w izolacji od katalogów stanu Operatora. */
  isolate?: boolean;
  onLine(stream: Stream, line: string): void;
}

/** Wynik uruchomienia polecenia w sesji trwałej: wynik uruchomienia procesu oraz metadane sesji albo ich brak. */
interface PersistentResult {
  outcome: SpawnOutcome;
  meta: SessionMeta | null;
  /** Katalog sesji przed poleceniem znany procesowi sesji; `null` dla procesu świeżo uruchomionego. */
  cwdBefore: string | null;
}

/** Plik wyjścia polecenia z zapisem zbiorczym. */
class OutputFile {
  readonly path: string;
  chars = 0;
  #descriptor: number | null;
  #pending: string[] = [];
  #size = 0;

  constructor(path: string) {
    this.path = path;
    this.#descriptor = openSync(path, "w", 0o600);
  }

  line(text: string): void {
    this.chars += text.length + 1;
    this.#pending.push(text);
    this.#size += text.length + 1;
    if (this.#size >= FLUSH_BYTES) this.flush();
  }

  flush(): void {
    if (this.#descriptor === null || this.#pending.length === 0) return;
    writeSync(this.#descriptor, this.#pending.join("\n") + "\n");
    this.#pending = [];
    this.#size = 0;
  }

  close(): void {
    this.flush();
    if (this.#descriptor !== null) closeSync(this.#descriptor);
    this.#descriptor = null;
  }
}

interface Run {
  mark: string;
  files: Record<Stream, OutputFile>;
  ended: Record<Stream, boolean>;
  meta: SessionMeta | null;
  code: number;
  onLine(stream: Stream, line: string): void;
  finish(exit: ServiceProcessRecord | null): void;
}

interface Host {
  key: string;
  service: ServiceProcess;
  current: Run | null;
  /** Proces ma zostać zakończony po bieżącym poleceniu: jego stan w pamięci jest nieaktualny. */
  retired: boolean;
  /** Spełnia się po zapisie migawki ostatniego polecenia albo po końcu procesu. */
  settled: Promise<void>;
  settle(): void;
  /** Zakłada nowe oczekiwanie na zapis migawki przed kolejnym poleceniem. */
  renew(): void;
  cancelIdle(): void;
  flushQueued: boolean;
  /** Katalog sesji po ostatnim poleceniu tego procesu. */
  cwd: string | null;
}

const hosts = new Map<string, Host>();
const NOTHING = (): void => undefined;

function forget(host: Host): void {
  if (hosts.get(host.key) !== host) return;
  hosts.delete(host.key);
  sessionPids.delete(host.key);
}

function retire(host: Host, reason: string): void {
  forget(host);
  host.cancelIdle();
  host.service.stop(reason);
}

function endOfCommand(run: Run, stream: Stream, fields: string[]): void {
  run.ended[stream] = true;
  run.code = Number(fields[2] ?? "0");
  run.meta = { saved: Number(fields[0] ?? "0"), errors: Number(fields[1] ?? "0"), cwd: fields.slice(3).join(" ") };
  if (run.ended.stdout && run.ended.stderr) run.finish(null);
}

function onHostLine(host: Host, stream: Stream, line: string): void {
  const run = host.current;
  const at = line.indexOf(MARK_PREFIX);
  const fields = at === -1 ? [] : line.slice(at + MARK_PREFIX.length).split(" ");
  if (fields[1] === "saved") {
    host.settle();
    return;
  }
  if (run === null) return;
  if (fields[0] !== run.mark || fields[1] !== "end") {
    run.files[stream].line(line);
    run.onLine(stream, line);
    return;
  }
  if (at > 0) {
    run.files[stream].line(line.slice(0, at));
    run.onLine(stream, line.slice(0, at));
  }
  endOfCommand(run, stream, fields.slice(2));
}

/** Zapisuje zebrane wiersze po obsłużeniu całej porcji danych, aby plik wyjścia nadążał za procesem. */
function queueFlush(host: Host): void {
  if (host.flushQueued || host.current === null) return;
  host.flushQueued = true;
  queueMicrotask(() => {
    host.flushQueued = false;
    host.current?.files.stdout.flush();
    host.current?.files.stderr.flush();
  });
}

function startHost(command: PersistentCommand, context: ToolContext): Host | null {
  let service: ServiceProcess;
  try {
    service = context.processes.start({
      name: SERVICE_PREFIX + command.sessionName + "-" + context.call.id,
      argv: [...command.program, POWERSHELL_HOST],
      cwd: command.baseCwd,
      env: { ...command.processEnv, __DANACO_STATE: command.stateDir },
      capture: "none",
      isolate: command.isolate === true,
    });
  } catch {
    return null;
  }
  let settle = NOTHING;
  const host: Host = {
    key: command.stateDir,
    service,
    current: null,
    retired: false,
    settled: Promise.resolve(),
    settle: () => settle(),
    renew: () => {
      host.settled = new Promise<void>((resolve) => {
        settle = resolve;
      });
    },
    cancelIdle: NOTHING,
    flushQueued: false,
    cwd: null,
  };
  service.subscribe({
    data: () => queueFlush(host),
    line: (stream, line) => onHostLine(host, stream, line),
    exit: (record) => {
      forget(host);
      host.cancelIdle();
      host.settle();
      host.current?.finish(record);
    },
  });
  hosts.set(host.key, host);
  sessionPids.set(host.key, service.pid);
  return host;
}

/** Proces sesji gotowy na polecenie; `null`, gdy sesja jest zajęta albo procesu nie da się uruchomić. */
function acquireHost(command: PersistentCommand, restart: boolean, context: ToolContext): Host | null {
  const known = hosts.get(command.stateDir);
  if (known === undefined) return startHost(command, context);
  if (known.current !== null) {
    if (restart) known.retired = true;
    return null;
  }
  if (!restart && !known.retired && known.service.info().state === "running") return known;
  retire(known, restart ? "restart sesji terminala" : "stan sesji nieaktualny");
  return startHost(command, context);
}

function outcomeOf(host: Host, run: Run, exit: ServiceProcessRecord | null, flags: { timedOut: boolean; stopped: boolean }, durationMs: number): SpawnOutcome {
  return {
    pid: host.service.pid,
    exitCode: exit === null ? run.code : exit.exitCode,
    signal: exit === null ? null : exit.signal,
    timedOut: flags.timedOut,
    stopped: flags.stopped && !flags.timedOut,
    stdout: "",
    stderr: "",
    stdoutPath: run.files.stdout.path,
    stderrPath: run.files.stderr.path,
    stdoutChars: run.files.stdout.chars,
    stderrChars: run.files.stderr.chars,
    durationMs,
  };
}

/** Po poleceniu zakończonym znacznikiem: proces z nieaktualnym stanem jest kończony, pozostały dostaje odliczanie bezczynności. */
function afterCommand(host: Host, command: PersistentCommand, meta: SessionMeta, context: ToolContext): void {
  host.cwd = meta.cwd;
  if (host.retired || (command.keep && meta.saved !== 1)) {
    retire(host, "stan sesji nieaktualny");
    return;
  }
  if (command.idleMs <= 0) return;
  host.cancelIdle = context.clock.setTimeout(
    () => {
      if (host.current === null) retire(host, "bezczynność sesji terminala");
    },
    command.idleMs,
    { unref: true },
  );
}

/**
 * Wykonuje polecenie w trwałym procesie sesji PowerShell. Zwraca `null`, gdy sesja jest zajęta dłuższym
 * poleceniem albo procesu nie da się uruchomić; wywołujący uruchamia wtedy osobny proces z migawki stanu.
 */
function runPersistent(command: PersistentCommand, restart: boolean, context: ToolContext): Promise<PersistentResult> | null {
  const host = acquireHost(command, restart, context);
  if (host === null) return null;
  host.cancelIdle();
  host.renew();
  const started = context.clock.monotonicNow();
  const base = context.session.path(WORK_DIRECTORY, context.call.id + "." + OUTPUT_SEQUENCE);
  const flags = { timedOut: false, stopped: false };
  const cwdBefore = host.cwd;
  return new Promise<PersistentResult>((resolve) => {
    const abort = (): void => {
      flags.stopped = true;
      retire(host, "zatrzymanie zadania " + context.call.id);
    };
    const cancelTimeout =
      command.timeoutMs === undefined
        ? NOTHING
        : context.clock.setTimeout(() => {
            flags.timedOut = true;
            retire(host, "limit czasu polecenia " + context.call.id);
          }, command.timeoutMs);
    const run: Run = {
      mark: context.call.id + "-" + Math.round(started * 1000).toString(36),
      files: { stdout: new OutputFile(base + ".stdout"), stderr: new OutputFile(base + ".stderr") },
      ended: { stdout: false, stderr: false },
      meta: null,
      code: 0,
      onLine: command.onLine,
      finish: (exit) => {
        if (host.current !== run) return;
        host.current = null;
        cancelTimeout();
        context.signal.removeEventListener("abort", abort);
        run.files.stdout.close();
        run.files.stderr.close();
        const meta = exit === null ? run.meta : null;
        if (meta !== null) afterCommand(host, command, meta, context);
        resolve({ outcome: outcomeOf(host, run, exit, flags, context.clock.monotonicNow() - started), meta, cwdBefore });
      },
    };
    host.current = run;
    context.signal.addEventListener("abort", abort, { once: true });
    const request = { id: context.call.id, mark: run.mark, command: Buffer.from(command.command, "utf8").toString("base64"), keep: command.keep, once: !command.keep, cwd: command.cwd, env: command.env, onError: command.onError, merge: command.merge };
    if (context.signal.aborted) abort();
    else if (!host.service.write(JSON.stringify(request) + "\n")) retire(host, "wejście procesu sesji zamknięte");
  });
}

/** Czeka na zapis migawki ostatniego polecenia bezczynnego procesu sesji; sesja zajęta nie wstrzymuje wywołującego. */
async function settlePersistent(stateDir: string): Promise<void> {
  const host = hosts.get(stateDir);
  if (host !== undefined && host.current === null) await host.settled;
}

/** Porzuca proces sesji, którego stan w pamięci zastąpiła migawka zapisana przez inne polecenie. */
function invalidatePersistent(stateDir: string, reason: string): void {
  const host = hosts.get(stateDir);
  if (host === undefined) return;
  if (host.current === null) retire(host, reason);
  else host.retired = true;
}

export { POWERSHELL_HOST, DESCRIPTOR_PRELUDE, SERVICE_PREFIX, OUTPUT_SEQUENCE, runPersistent, settlePersistent, invalidatePersistent };
export type { PersistentCommand, PersistentResult };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
