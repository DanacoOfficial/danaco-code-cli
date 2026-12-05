// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/tools/native/vm/local/windows.ts
// Responsibility:   Moduł windows.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

/**
 * Moduł: native/vm/local/windows — stos uruchomieniowy puli Windows.
 *
 * Odpowiedzialność: moduł realizuje operacje puli Windows: uruchamia maszynę na warstwie różnicowej nad wzorcem,
 * wykonuje polecenia powłoki oraz programy z oknem, przesyła projekt i pobiera wyniki przez katalog wymiany, wykonuje
 * zrzut ekranu i sterowanie przez klienta ekranu zdalnego oraz udostępnia definicję stosu puli.
 *
 * Zależności: moduł korzysta z funkcji losowych oraz operacji systemu plików i ścieżek, z typu wyniku, z modułu
 * archiwów, z typów operacji i akcji wskaźnika, z obsługi kontenerów, maszyny, uruchomienia, połączenia SSH, klienta
 * ekranu zdalnego i konfiguracji Windows oraz z typów kontekstu i stosu.
 *
 * Autor: Danaco Official — Danaco Agent.
 * Wersja: 1.1.0.
 * Licencja: oprogramowanie własnościowe Danaco; wszelkie prawa zastrzeżone.
 */

import { randomUUID } from "node:crypto";
import { chmodSync, copyFileSync, existsSync, mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { VmResult } from "../backend.ts";
import { copyTree } from "../archive.ts";
import type { OperationOf, PointerAction } from "../requests.ts";
import { containerRunning } from "./containers.ts";
import { activeSession, jsonResult, poolResult, purgeDirectory, runHelper, sessionPort, startMachine, stopMachine, waitUntil } from "./machine.ts";
import type { ActiveSession, SessionFile, SessionPlace } from "./machine.ts";
import { outcomeText, StackError } from "./runtime.ts";
import { argumentsOf, readLocalSettings, settingsOf, signalOf, transferLimits } from "./settings.ts";
import { windowsArguments } from "./acceleration.ts";
import { powershellQuote, sshAnswers, sshRun } from "./access.ts";
import type { SshTarget } from "./access.ts";
import { refreshSessionPorts, snapshotOperation, snapshotVmResult } from "./snapshot.ts";
import type { Qcow2Backend } from "./snapshot.ts";
import type { LocalContext, LocalStack } from "./stack.ts";
import { actionsProblem, readVncSettings, vncInput, vncScreenshot } from "./vnc.ts";
import type { VncCapture, VncReplay, VncTarget } from "./vnc.ts";
import { accountFile, encodedScript, environmentArguments, oemDir, readWindowsSettings, windowsAllocation, windowsTemplateDir } from "./windows-settings.ts";
import type { WindowsSettings } from "./windows-settings.ts";
import { ensureWindowsTemplate, windowsTemplateState } from "./windows-template.ts";

/**
 * Klient ekranu maszyny. Metody wykonują zrzut ekranu oraz odtwarzają serię akcji wejściowych; stos przyjmuje go
 * z zewnątrz, aby test mógł dostarczyć implementację zastępczą.
 */
interface VncClient {
  screenshot(target: VncTarget): Promise<VncCapture>;
  input(target: VncTarget, actions: readonly PointerAction[]): Promise<VncReplay>;
}

const READY_TEXT = "gotowe";
const HELPER_DIRECTORY = ".srodowisko";
const DOWNLOAD_PATTERN = /^[^<>:"|\\\x00-\x1f]+$/;
const DIRECTORY_MODE = 0o777;
const FILE_MODE = 0o666;
const STATE_FILE_MODE = 0o644;

/** Wyznacza katalog składowania maszyny w katalogu sesji. */
function storageOf(dir: string): string {
  return join(dir, "storage");
}

/** Wyznacza katalog współdzielony sesji w katalogu sesji. */
function sharedOf(dir: string): string {
  return join(dir, "shared");
}

/**
 * Składa adres maszyny osiąganej przez SSH na podstawie opisu sesji.
 *
 * @param local Kontekst puli lokalnej.
 * @param windows Konfiguracja stosu Windows.
 * @param dir Katalog sesji.
 * @param file Opis sesji zawierający opublikowane porty.
 * @returns Adres maszyny osiąganej przez SSH.
 * @throws StackError, gdy sesja nie publikuje portu SSH.
 */
function targetOf(local: LocalContext, windows: WindowsSettings, dir: string, file: SessionFile): SshTarget {
  const port = file.ports[String(windows.SSH_PORT)];
  if (port === undefined) throw new StackError("sesja nie publikuje portu SSH");
  return { host: settingsOf(local).BIND_ADDRESS, port, user: windows.USER, knownHosts: join(dir, "known_hosts"), shell: "raw" };
}

/**
 * Wyznacza aktywną sesję maszyny oraz adres jej połączenia SSH.
 *
 * @param local Kontekst puli lokalnej.
 * @param windows Konfiguracja stosu Windows.
 * @returns Aktywna sesja wraz z adresem połączenia SSH.
 */
function activeTarget(local: LocalContext, windows: WindowsSettings): { active: ActiveSession; target: SshTarget } {
  const active = activeSession(local);
  return { active, target: targetOf(local, windows, active.place.dir, active.file) };
}

/**
 * Wykonuje skrypt powłoki w maszynie przez SSH z kontrolą powodzenia i zwraca jego wyjście.
 *
 * @param local Kontekst puli lokalnej.
 * @param target Adres maszyny osiąganej przez SSH.
 * @param content Treść skryptu powłoki.
 * @param what Opis operacji używany w komunikacie błędu.
 * @param timeoutMs Opcjonalny limit czasu wyrażony w milisekundach.
 * @returns Wyjście skryptu.
 * @throws StackError, gdy skrypt nie zakończy się powodzeniem.
 */
async function script(local: LocalContext, target: SshTarget, content: string, what: string, timeoutMs?: number): Promise<string> {
  const outcome = await sshRun(local, target, encodedScript(content), timeoutMs === undefined ? {} : { timeoutMs });
  if (outcome.exitCode !== 0 || outcome.timedOut) throw new StackError(what + ": " + outcomeText(outcome, settingsOf(local)));
  return outcome.stdout;
}

/**
 * Przygotowuje katalog wymiany widoczny w maszynie jako udział sieciowy, nadając mu prawa otwarte, ponieważ czyta
 * go i zapisuje serwer plików kontenera.
 *
 * @param directory Katalog wymiany.
 */
function cleanExchange(directory: string): void {
  mkdirSync(directory, { recursive: true });
  chmodSync(directory, DIRECTORY_MODE);
}

/**
 * Nadaje otwarte prawa katalogom i plikom w drzewie katalogu wymiany.
 *
 * @param directory Katalog początkowy drzewa.
 */
function openTree(directory: string): void {
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) {
      chmodSync(path, DIRECTORY_MODE);
      openTree(path);
    } else if (entry.isFile()) chmodSync(path, FILE_MODE);
  }
}

/**
 * Przygotowuje katalog sesji: udostępnia wzorzec, czyści katalogi wymiany oraz tworzy warstwę różnicową nad wzorcem.
 *
 * @param local Kontekst puli lokalnej.
 * @param windows Konfiguracja stosu Windows.
 * @param place Umiejscowienie sesji.
 */
async function prepareSession(local: LocalContext, windows: WindowsSettings, place: SessionPlace): Promise<void> {
  const template = await ensureWindowsTemplate(local, windows);
  local.call.progress("Przygotowanie warstwy różnicowej nad wzorcem");
  const storage = storageOf(place.dir);
  mkdirSync(storage, { recursive: true });
  for (const name of ["wejscie", "wyjscie"]) cleanExchange(join(sharedOf(place.dir), name));
  chmodSync(sharedOf(place.dir), DIRECTORY_MODE);
  for (const name of argumentsOf(windows.STATE_FILES)) {
    if (!existsSync(join(template, name))) continue;
    copyFileSync(join(template, name), join(storage, name));
    chmodSync(join(storage, name), STATE_FILE_MODE);
  }
  const create = ["create", "-q", "-f", "qcow2", "-b", windows.TEMPLATE_MOUNT + "/" + windows.DISK_FILE, "-F", "qcow2", windows.STORAGE_MOUNT + "/" + windows.DISK_FILE];
  await runHelper(local, { image: windows.IMAGE, entrypoint: windows.QEMU_IMG_PROGRAM, args: create, mounts: [[template, windows.TEMPLATE_MOUNT, true], [storage, windows.STORAGE_MOUNT, false]], what: "warstwa różnicowa" });
}

/**
 * Potwierdza gotowość maszyny po starcie: oczekuje na odpowiedź SSH, a następnie na zalogowanie pulpitu, ponieważ
 * program z oknem uruchomiony wcześniej nie wystartowałby; tworzy także katalog pracy.
 *
 * @param local Kontekst puli lokalnej.
 * @param windows Konfiguracja stosu Windows.
 * @param place Umiejscowienie sesji.
 * @param file Opis sesji.
 * @returns Pola odpowiedzi startu maszyny.
 * @throws StackError, gdy maszyna nie odpowie w wyznaczonym czasie.
 */
async function windowsReady(local: LocalContext, windows: WindowsSettings, place: SessionPlace, file: SessionFile): Promise<Record<string, unknown>> {
  const target = targetOf(local, windows, place.dir, file);
  local.call.progress("Czekam na system (SSH)");
  const ready = await waitUntil(local, {
    timeoutMs: windows.START_S * 1000,
    intervalMs: settingsOf(local).READY_INTERVAL_S * 1000,
    check: () => sshAnswers(local, target, encodedScript("echo " + READY_TEXT), READY_TEXT),
    alive: () => containerRunning(local, place.name),
    stoppedText: "maszyna Windows zakończyła pracę przy starcie",
  });
  if (!ready) throw new StackError("Windows nie odpowiedział w wyznaczonym czasie (" + windows.START_S + " s)");
  local.call.progress("Czekam na pulpit Windows");
  await script(local, target, "for ($i = 0; $i -lt " + windows.DESKTOP_WAIT_S + "; $i++) { if (Get-Process explorer -ErrorAction SilentlyContinue) { 'pulpit'; break }; Start-Sleep 1 }", "oczekiwanie na pulpit", (windows.DESKTOP_WAIT_S + settingsOf(local).COMMAND_TIMEOUT_S) * 1000);
  await script(local, target, "New-Item -ItemType Directory -Force " + powershellQuote(windows.WORK_DIR) + ", " + powershellQuote(windows.WORK_DIR + "\\" + HELPER_DIRECTORY) + " | Out-Null; 'ok'", "katalog pracy");
  const allocation = windowsAllocation(local, windows);
  const port = (name: number): number | null => file.ports[String(name)] ?? null;
  return {
    start_s: Math.round((local.call.context.clock.now() - file.startedAt) / 100) / 10, katalog_pracy: windows.WORK_DIR, tryb: "praca", gniazdo: file.slot,
    podglad: "http://" + settingsOf(local).BIND_ADDRESS + ":" + port(windows.WEB_PORT), vnc: settingsOf(local).BIND_ADDRESS + ":" + port(windows.VNC_PORT),
    przydzial: { vcpu: allocation.cpus, ram_mb: allocation.memoryMb },
  };
}

/**
 * Uruchamia maszynę Windows na warstwie różnicowej nad wzorcem oraz potwierdza jej gotowość.
 *
 * @param local Kontekst puli lokalnej.
 * @param windows Konfiguracja stosu Windows.
 * @returns Wynik operacji startu maszyny.
 */
function windowsStart(local: LocalContext, windows: WindowsSettings): Promise<VmResult> {
  const rdp = String(windows.RDP_PORT);
  const visible = [String(windows.SSH_PORT), String(windows.VNC_PORT), String(windows.WEB_PORT)];
  return startMachine(local, {
    image: windows.IMAGE,
    ports: [...visible, rdp + "/tcp", rdp + "/udp"],
    resolve: visible,
    prepare: (place) => prepareSession(local, windows, place),
    runArguments: (place) => [
      ...environmentArguments(local, windows), "--env-file", accountFile(local), ...windowsArguments(settingsOf(local), local.host.acceleration), ...argumentsOf(windows.RUN_ARGS),
      "-v", storageOf(place.dir) + ":" + windows.STORAGE_MOUNT, "-v", windowsTemplateDir(local) + ":" + windows.TEMPLATE_MOUNT + ":ro",
      "-v", oemDir(local) + ":" + windows.OEM_MOUNT + ":ro", "-v", sharedOf(place.dir) + ":" + windows.SHARED_MOUNT, windows.IMAGE,
    ],
    ready: (place, file) => windowsReady(local, windows, place, file),
  });
}

/**
 * Uruchamia program z oknem w sesji pulpitu przez zadanie harmonogramu z logowaniem interaktywnym; wyjście programu
 * trafia do dziennika w katalogu pracy.
 *
 * @param local Kontekst puli lokalnej.
 * @param windows Konfiguracja stosu Windows.
 * @param target Adres maszyny osiąganej przez SSH.
 * @param command Polecenie programu z oknem.
 * @returns Wynik uruchomienia programu z oknem.
 */
async function onDesktop(local: LocalContext, windows: WindowsSettings, target: SshTarget, command: string): Promise<VmResult> {
  const name = "okno-" + randomUUID().slice(0, 8);
  const directory = windows.WORK_DIR + "\\" + HELPER_DIRECTORY;
  const file = directory + "\\" + name + ".ps1";
  const log = directory + "\\" + name + ".log";
  const body = "Set-Location -LiteralPath " + powershellQuote(windows.WORK_DIR) + "\n& { " + command + "\n} *> " + powershellQuote(log) + "\n";
  const task = powershellQuote("srodowisko-" + name);
  await script(local, target, [
    "$t = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('" + Buffer.from(body).toString("base64") + "'))",
    "Set-Content -LiteralPath " + powershellQuote(file) + " -Value $t -Encoding UTF8",
    "$a = New-ScheduledTaskAction -Execute 'conhost.exe' -Argument ('--headless powershell.exe -NoProfile -ExecutionPolicy Bypass -File \"' + " + powershellQuote(file) + " + '\"')",
    "$p = New-ScheduledTaskPrincipal -UserId $env:USERNAME -LogonType Interactive -RunLevel Highest",
    "Register-ScheduledTask -TaskName " + task + " -Action $a -Principal $p -Force | Out-Null",
    "Start-ScheduledTask -TaskName " + task + "; 'uruchomione'",
  ].join("; "), "uruchomienie programu na pulpicie");
  return { code: 0, stdout: "uruchomiono na pulpicie; dziennik " + HELPER_DIRECTORY + "\\" + name + ".log", stderr: "", timedOut: false, durationMs: 0 };
}

/**
 * Wykonuje polecenie powłoki w katalogu pracy maszyny; po przekroczeniu czasu kończy procesy uruchomione z katalogu
 * pracy, ponieważ zerwanie połączenia ich nie zatrzymuje.
 *
 * @param local Kontekst puli lokalnej.
 * @param windows Konfiguracja stosu Windows wskazująca katalog pracy oraz granice polecenia.
 * @param operation Operacja wykonania polecenia.
 * @returns Wynik wykonania polecenia.
 * @throws StackError, gdy polecenie jest puste albo przekracza dopuszczalną długość.
 */
async function windowsExec(local: LocalContext, windows: WindowsSettings, operation: OperationOf<"exec">): Promise<VmResult> {
  if (operation.command.trim() === "" || operation.command.length > windows.COMMAND_MAX_CHARS) throw new StackError("polecenie musi mieć od 1 do " + windows.COMMAND_MAX_CHARS + " znaków");
  const { target } = activeTarget(local, windows);
  if (operation.desktop) return onDesktop(local, windows, target, operation.command);
  const content =
    "Set-Location -LiteralPath " + powershellQuote(windows.WORK_DIR) + "; $global:LASTEXITCODE = 0; " +
    "try { & { " + operation.command + " \n} *>&1 | ForEach-Object { if ($_ -is [Management.Automation.ErrorRecord]) { $_.ToString() } else { $_ } } | Out-String -Stream -Width " + windows.OUTPUT_WIDTH + " } " +
    "catch { Write-Output ('BŁĄD: ' + $_); exit 1 }; if ($LASTEXITCODE) { exit $LASTEXITCODE } elseif (-not $?) { exit 1 } else { exit 0 }";
  const limit = Math.max(Math.floor(operation.commandTimeoutS), 1);
  const outcome = await sshRun(local, target, encodedScript(content), {
    timeoutMs: limit * 1000,
    onLine: (stream, line) => {
      if (stream === "stdout") local.call.output?.(line);
    },
  });
  if (!outcome.timedOut) return { code: outcome.exitCode ?? settingsOf(local).ERROR_CODE, stdout: outcome.stdout, stderr: outcome.stderr, timedOut: false, durationMs: 0 };
  const work = windows.WORK_DIR.replaceAll("'", "''");
  const stop = "Get-CimInstance Win32_Process | Where-Object { $_.ExecutablePath -like '" + work + "\\*' -or $_.CommandLine -like '*" + work + "*' } | Where-Object { $_.ProcessId -ne $PID } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }; " + windows.TIMEOUT_CLEANUP_COMMAND;
  await sshRun(local, target, encodedScript(stop), { signal: new AbortController().signal }).catch(() => undefined);
  return { code: local.call.settings.numbers.TIMEOUT_CODE, stdout: outcome.stdout, stderr: "przekroczony czas polecenia (" + limit + " s)", timedOut: true, durationMs: 0 };
}

/**
 * Przesyła projekt do katalogu pracy maszyny przez katalog wymiany; tryb zastąpienia wykonuje kopię lustrzaną.
 *
 * @param local Kontekst puli lokalnej.
 * @param windows Konfiguracja stosu Windows.
 * @param operation Operacja przesłania projektu.
 * @returns Wynik operacji przesłania projektu.
 * @throws StackError, gdy kopiowanie projektu nie powiedzie się.
 */
async function windowsUpload(local: LocalContext, windows: WindowsSettings, operation: OperationOf<"upload">): Promise<VmResult> {
  const { active, target } = activeTarget(local, windows);
  const input = join(sharedOf(active.place.dir), "wejscie");
  await purgeDirectory(local, input, windows.IMAGE);
  cleanExchange(input);
  const copied = copyTree(operation.sourceDir, input, transferLimits(settingsOf(local), "upload"), true);
  openTree(input);
  local.call.progress("Kopiowanie " + copied.files + " plików do " + windows.WORK_DIR);
  const mode = operation.replace ? "/MIR" : "/E";
  try {
    await script(local, target,
      "robocopy " + powershellQuote(windows.SHARE + "\\wejscie") + " " + powershellQuote(windows.WORK_DIR) + " " + mode + " /XD " + HELPER_DIRECTORY + " /XJ /NFL /NDL /NJH /NJS /NP /R:1 /W:1 | Out-Null; " +
      "if ($LASTEXITCODE -ge 8) { Write-Output \"robocopy $LASTEXITCODE\"; exit 1 } else { exit 0 }",
      "kopiowanie projektu do Windows nie powiodło się", local.call.request.timeoutS * 1000);
  } finally {
    await purgeDirectory(local, input, windows.IMAGE);
    cleanExchange(input);
  }
  return jsonResult({ plikow: copied.files, bajtow: copied.size, katalog_pracy: windows.WORK_DIR, zastapiono: operation.replace, pominiete: copied.skipped });
}

/**
 * Weryfikuje ścieżki wyników do pobrania pod kątem liczby oraz dopuszczalnych znaków i położenia względem katalogu pracy.
 *
 * @param local Kontekst puli lokalnej.
 * @param paths Lista ścieżek wyników względem katalogu pracy.
 * @throws StackError, gdy liczba ścieżek jest niepoprawna albo ścieżka jest niedozwolona.
 */
function checkDownloadPaths(local: LocalContext, paths: readonly string[]): void {
  if (paths.length === 0 || paths.length > settingsOf(local).DOWNLOAD_MAX_PATHS) throw new StackError("podaj od 1 do " + settingsOf(local).DOWNLOAD_MAX_PATHS + " ścieżek wyników (względnych wobec katalogu pracy)");
  for (const path of paths) {
    const normalized = path.replaceAll("\\", "/").trim();
    if (normalized === "" || normalized.startsWith("/") || /^[A-Za-z]:/.test(normalized) || normalized.split("/").includes("..") || !DOWNLOAD_PATTERN.test(normalized.replaceAll("/", "_"))) {
      throw new StackError("niedozwolona ścieżka wyników: " + JSON.stringify(path));
    }
  }
}

/**
 * Pobiera wyniki z katalogu pracy maszyny: maszyna kopiuje wskazane pliki do katalogu wymiany, a host rozpakowuje je
 * do katalogu docelowego z kontrolą archiwów.
 *
 * @param local Kontekst puli lokalnej.
 * @param windows Konfiguracja stosu Windows.
 * @param operation Operacja pobrania wyników.
 * @returns Wynik operacji pobrania wyników.
 * @throws StackError, gdy ścieżki nie zostaną znalezione albo kopiowanie nie powiedzie się.
 */
async function windowsDownload(local: LocalContext, windows: WindowsSettings, operation: OperationOf<"download">): Promise<VmResult> {
  checkDownloadPaths(local, operation.paths);
  const { active, target } = activeTarget(local, windows);
  const output = join(sharedOf(active.place.dir), "wyjscie");
  await purgeDirectory(local, output, windows.IMAGE);
  cleanExchange(output);
  const list = JSON.stringify(operation.paths.map((path) => path.replaceAll("/", "\\").trim()));
  const content =
    "$baza = (Resolve-Path -LiteralPath " + powershellQuote(windows.WORK_DIR) + ").Path.TrimEnd('\\') + '\\'; $cel = " + powershellQuote(windows.SHARE + "\\wyjscie") + "; $n = 0; " +
    "foreach ($p in (ConvertFrom-Json " + powershellQuote(list) + ")) { foreach ($i in @(Get-ChildItem -Path (Join-Path $baza $p) -Force -ErrorAction SilentlyContinue)) { " +
    "if (-not $i.FullName.StartsWith($baza, [StringComparison]::OrdinalIgnoreCase)) { continue }; if ($i.Attributes -band [IO.FileAttributes]::ReparsePoint) { continue }; " +
    "$rel = $i.FullName.Substring($baza.Length); $d = Join-Path $cel $rel; " +
    "if ($i.PSIsContainer) { robocopy $i.FullName $d /E /XJ /NFL /NDL /NJH /NJS /NP /R:1 /W:1 | Out-Null } else { New-Item -ItemType Directory -Force (Split-Path $d) | Out-Null; Copy-Item -LiteralPath $i.FullName -Destination $d -Force }; " +
    "$n++; Write-Output $rel } }; if ($n -eq 0) { Write-Output 'BRAK'; exit 3 } else { exit 0 }";
  local.call.progress("Kopiowanie wyników z Windows");
  try {
    const outcome = await sshRun(local, target, encodedScript(content), { timeoutMs: local.call.request.timeoutS * 1000 });
    if (outcome.exitCode === 3) throw new StackError("nie znaleziono żadnej ze wskazanych ścieżek w katalogu pracy (" + windows.WORK_DIR + ")");
    if (outcome.exitCode !== 0) throw new StackError("kopiowanie wyników nie powiodło się: " + outcomeText(outcome, settingsOf(local)));
    const copied = copyTree(output, operation.targetDir, transferLimits(settingsOf(local), "results"), true);
    return jsonResult({ plikow: copied.files, bajtow: copied.size, pominiete: copied.skipped });
  } finally {
    await purgeDirectory(local, output, windows.IMAGE);
    cleanExchange(output);
  }
}

/**
 * Składa cel połączenia klienta ekranu zdalnego dla aktywnej sesji.
 *
 * @param local Kontekst puli lokalnej.
 * @param windows Konfiguracja stosu Windows.
 * @param active Aktywna sesja maszyny.
 * @returns Cel połączenia klienta ekranu zdalnego.
 */
function vncTarget(local: LocalContext, windows: WindowsSettings, active: ActiveSession): VncTarget {
  return {
    host: settingsOf(local).BIND_ADDRESS,
    port: sessionPort(active, String(windows.VNC_PORT)),
    password: "",
    timeoutMs: windows.VNC_TIMEOUT_S * 1000,
    clock: local.call.context.clock,
    signal: signalOf(local),
    settings: readVncSettings(local.call.context.env),
  };
}

/**
 * Wykonuje zrzut ekranu sesji i zapisuje obraz po stronie hosta.
 *
 * @param local Kontekst puli lokalnej.
 * @param windows Konfiguracja stosu Windows.
 * @param vnc Klient ekranu maszyny.
 * @param operation Operacja zrzutu ekranu.
 * @returns Wynik operacji zrzutu ekranu.
 * @throws StackError, gdy zrzut ekranu nie powiedzie się.
 */
async function windowsScreenshot(local: LocalContext, windows: WindowsSettings, vnc: VncClient, operation: OperationOf<"screenshot">): Promise<VmResult> {
  const capture = await vnc.screenshot(vncTarget(local, windows, activeSession(local)));
  if (!capture.ok) throw new StackError(capture.reason);
  mkdirSync(dirname(operation.targetFile), { recursive: true });
  writeFileSync(operation.targetFile, capture.png);
  return jsonResult({ bajtow: capture.png.byteLength, szerokosc: capture.width, wysokosc: capture.height });
}

/**
 * Umieszcza tekst w schowku pulpitu przez zadanie harmonogramu w sesji interaktywnej, ponieważ wpisywanie przez ekran
 * zdalny gubi znaki.
 *
 * @param local Kontekst puli lokalnej.
 * @param windows Konfiguracja stosu Windows.
 * @param target Adres maszyny osiąganej przez SSH.
 * @param text Tekst umieszczany w schowku.
 */
async function toClipboard(local: LocalContext, windows: WindowsSettings, target: SshTarget, text: string): Promise<void> {
  const directory = windows.WORK_DIR + "\\" + HELPER_DIRECTORY;
  const file = directory + "\\schowek.txt";
  const helper = directory + "\\schowek.ps1";
  const body = "Get-Content -Raw -Encoding UTF8 -LiteralPath " + powershellQuote(file) + " | Set-Clipboard; Remove-Item -LiteralPath " + powershellQuote(file) + " -Force\n";
  const waits = Math.max(Math.round(windows.CLIPBOARD_WAIT_S * 4), 1);
  await script(local, target, [
    "[IO.File]::WriteAllText(" + powershellQuote(file) + ", [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('" + Buffer.from(text).toString("base64") + "')))",
    "Set-Content -LiteralPath " + powershellQuote(helper) + " -Value " + powershellQuote(body) + " -Encoding UTF8",
    "$a = New-ScheduledTaskAction -Execute 'powershell.exe' -Argument ('-NoProfile -STA -ExecutionPolicy Bypass -WindowStyle Hidden -File \"' + " + powershellQuote(helper) + " + '\"')",
    "$p = New-ScheduledTaskPrincipal -UserId $env:USERNAME -LogonType Interactive",
    "Register-ScheduledTask -TaskName 'srodowisko-schowek' -Action $a -Principal $p -Force | Out-Null",
    "Start-ScheduledTask -TaskName 'srodowisko-schowek'",
    "for ($i = 0; $i -lt " + waits + " -and (Test-Path -LiteralPath " + powershellQuote(file) + "); $i++) { Start-Sleep -Milliseconds 250 }; 'ok'",
  ].join("; "), "nie udało się przygotować schowka");
}

/**
 * Odtwarza serię akcji wskaźnika przez klienta ekranu zdalnego; tekst wklejenia, dopuszczalny raz na wywołanie, trafia
 * przez schowek pulpitu oraz skrót wklejenia. Serię sprawdza klient ekranu zdalnego przed przygotowaniem schowka, aby
 * niepoprawna seria nie zmieniła maszyny.
 *
 * @param local Kontekst puli lokalnej.
 * @param windows Konfiguracja stosu Windows.
 * @param vnc Klient ekranu maszyny.
 * @param operation Operacja sterowania wskaźnikiem.
 * @returns Wynik operacji sterowania wskaźnikiem.
 * @throws StackError, gdy seria akcji jest niepoprawna albo jej odtworzenie nie powiedzie się.
 */
async function windowsPointer(local: LocalContext, windows: WindowsSettings, vnc: VncClient, operation: OperationOf<"pointer">): Promise<VmResult> {
  const actions = operation.actions;
  const problem = actionsProblem(actions, readVncSettings(local.call.context.env));
  if (problem !== null) throw new StackError(problem);
  const pasted = actions.filter((action): action is Extract<PointerAction, { action: "paste" }> => action.action === "paste");
  const { active, target } = activeTarget(local, windows);
  if (pasted[0] !== undefined) await toClipboard(local, windows, target, pasted[0].text);
  const replayed = actions.map((action): PointerAction => (action.action === "paste" ? { action: "key", key: "ctrl-v" } : action));
  try {
    const replay = await vnc.input(vncTarget(local, windows, active), replayed);
    if (!replay.ok) throw new StackError(replay.reason + " (wykonano " + replay.done + " z " + actions.length + " akcji)");
  } finally {
    if (pasted[0] !== undefined) await toClipboard(local, windows, target, " ").catch(() => undefined);
  }
  return jsonResult({ akcji: actions.length });
}

/**
 * Wykonuje działanie na migawkach dysku qcow2 maszyny Windows: tworzenie, listę, przywrócenie albo usunięcie. Po
 * zmianie maszyna jest uruchamiana ponownie, a jej porty hosta i gotowość (SSH oraz pulpit) są ustalane na nowo.
 *
 * @param local Kontekst puli lokalnej.
 * @param windows Konfiguracja stosu Windows.
 * @param operation Operacja migawki.
 * @returns Wynik działania na migawkach.
 */
async function windowsSnapshot(local: LocalContext, windows: WindowsSettings, operation: OperationOf<"snapshot">): Promise<VmResult> {
  const active = activeSession(local);
  const storage = storageOf(active.place.dir);
  const backend: Qcow2Backend = {
    strategy: "qcow2",
    container: active.place.name,
    disk: windows.STORAGE_MOUNT + "/" + windows.DISK_FILE,
    img: (args) =>
      runHelper(local, { image: windows.IMAGE, entrypoint: windows.QEMU_IMG_PROGRAM, args, mounts: [[windowsTemplateDir(local), windows.TEMPLATE_MOUNT, true], [storage, windows.STORAGE_MOUNT, false]], what: "qemu-img " + (args[0] ?? "") }),
    ready: async () => void (await windowsReady(local, windows, active.place, await refreshSessionPorts(local, active))),
  };
  return snapshotVmResult(await snapshotOperation(local, backend, operation.action, operation.name));
}

/**
 * Kieruje żądaną operację puli Windows do właściwej procedury obsługi.
 *
 * @param local Kontekst puli lokalnej.
 * @param windows Konfiguracja stosu Windows.
 * @param vnc Klient ekranu maszyny.
 * @returns Wynik żądanej operacji.
 * @throws StackError, gdy żądana operacja nie należy do puli Windows.
 */
async function windowsOperation(local: LocalContext, windows: WindowsSettings, vnc: VncClient): Promise<VmResult> {
  const operation = local.call.request.operation;
  switch (operation.op) {
    case "pools":
    case "status":
      return poolResult(local, { wzorzec: windowsTemplateState(local, windows) });
    case "start":
      return windowsStart(local, windows);
    case "stop":
      return stopMachine(local, windows.IMAGE);
    case "exec":
      return windowsExec(local, windows, operation);
    case "upload":
      return windowsUpload(local, windows, operation);
    case "download":
      return windowsDownload(local, windows, operation);
    case "screenshot":
      return windowsScreenshot(local, windows, vnc, operation);
    case "pointer":
      return windowsPointer(local, windows, vnc, operation);
    case "snapshot":
      return windowsSnapshot(local, windows, operation);
    default:
      throw new StackError("pula windows nie ma operacji " + operation.op);
  }
}

/**
 * Tworzy stos uruchomieniowy puli Windows z podanym klientem ekranu.
 *
 * @param vnc Klient ekranu maszyny; domyślnie klient ekranu zdalnego puli lokalnej.
 * @returns Stos uruchomieniowy puli Windows.
 */
function createWindowsStack(vnc: VncClient = { screenshot: vncScreenshot, input: vncInput }): LocalStack {
  return {
    environment: "windows",
    requirements(env) {
      const windows = readWindowsSettings(env);
      const local = readLocalSettings(env);
      return { accelerated: true, cpus: windows.MIN_CPUS, memoryMb: windows.MIN_MEMORY_MB, diskGb: windows.MIN_DISK_GB, programs: [local.SSH_PROGRAM, local.SSH_KEYGEN_PROGRAM] };
    },
    execute: (local) => windowsOperation(local, readWindowsSettings(local.call.context.env), vnc),
  };
}

/** Definicja stosu uruchomieniowego puli Windows z domyślnym klientem ekranu. */
const WINDOWS_STACK = createWindowsStack();

export { WINDOWS_STACK, createWindowsStack, checkDownloadPaths };
export type { VncClient };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
