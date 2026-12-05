// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/tools/native/vm/local/linux.ts
// Responsibility:   Moduł linux.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

/**
 * Moduł: native/vm/local/linux — stos uruchomieniowy puli Linux.
 *
 * Odpowiedzialność: moduł realizuje operacje puli Linux: uruchamia maszynę na warstwie różnicowej nad wzorcem,
 * wykonuje polecenia powłoki z limitem czasu, przesyła projekt do katalogu pracy oraz pobiera wyniki, a ponadto
 * udostępnia definicję stosu puli.
 *
 * Zależności: moduł korzysta z funkcji losowych oraz operacji systemu plików i ścieżek, z typu wyniku i modułu
 * archiwów, z typu operacji żądania, z obsługi kontenerów, wzorca, konfiguracji, maszyny, uruchomienia, konfiguracji
 * lokalnej i połączenia SSH puli lokalnej oraz z typów kontekstu i stosu.
 *
 * Autor: Danaco Official — Danaco Agent.
 * Wersja: 1.1.0.
 * Licencja: oprogramowanie własnościowe Danaco; wszelkie prawa zastrzeżone.
 */

import { randomUUID } from "node:crypto";
import { rmSync, statSync } from "node:fs";
import { join } from "node:path";
import type { VmResult } from "../backend.ts";
import { packToFile, unpackFile } from "../archive.ts";
import type { OperationOf } from "../requests.ts";
import { containerRunning } from "./containers.ts";
import { ensureLinuxTemplate, templateState } from "./linux-template.ts";
import { linuxAllocation, qemuArguments, qemuImg, readLinuxSettings, templateDir } from "./linux-settings.ts";
import type { LinuxSettings } from "./linux-settings.ts";
import { activeSession, jsonResult, poolResult, startMachine, stopMachine, waitUntil } from "./machine.ts";
import type { ActiveSession, SessionFile, SessionPlace } from "./machine.ts";
import { containerArguments } from "./acceleration.ts";
import { hostIdentity, outcomeText, StackError } from "./runtime.ts";
import { argumentsOf, filled, MEGABYTE, readLocalSettings, settingsOf, transferLimits } from "./settings.ts";
import { copyFile, sshAnswers, sshRun, unixQuote } from "./access.ts";
import type { SshTarget } from "./access.ts";
import { refreshSessionPorts, snapshotOperation, snapshotVmResult } from "./snapshot.ts";
import type { Qcow2Backend } from "./snapshot.ts";
import type { LocalContext, LocalStack } from "./stack.ts";

/**
 * Wzorzec znaków niedozwolonych w ścieżce pobrania; ścieżka jest przekazywana do polecenia powłoki maszyny bez
 * cudzysłowu, aby zachować działanie wzorców nazw.
 */
const UNSAFE_PATH = /[\x00-\x1f'"`$\\;&|<>]/;
const READY_TEXT = "gotowe";

/**
 * Wyznacza ścieżkę pliku znanych kluczy hosta w katalogu sesji.
 *
 * @param dir Katalog sesji.
 * @returns Ścieżka pliku znanych kluczy hosta.
 */
function knownHosts(dir: string): string {
  return join(dir, "known_hosts");
}

/**
 * Składa adres maszyny osiąganej przez SSH na podstawie opisu sesji.
 *
 * @param local Kontekst puli lokalnej.
 * @param linux Konfiguracja stosu Linux.
 * @param dir Katalog sesji.
 * @param file Opis sesji zawierający opublikowane porty.
 * @returns Adres maszyny osiąganej przez SSH.
 * @throws StackError, gdy sesja nie publikuje portu SSH.
 */
function targetOf(local: LocalContext, linux: LinuxSettings, dir: string, file: SessionFile): SshTarget {
  const port = file.ports[String(linux.FORWARD_PORT)];
  if (port === undefined) throw new StackError("sesja nie publikuje portu SSH");
  return { host: settingsOf(local).BIND_ADDRESS, port, user: linux.USER, knownHosts: knownHosts(dir) };
}

/**
 * Wyznacza aktywną sesję maszyny oraz adres jej połączenia SSH.
 *
 * @param local Kontekst puli lokalnej.
 * @param linux Konfiguracja stosu Linux.
 * @returns Aktywna sesja wraz z adresem połączenia SSH.
 */
function activeTarget(local: LocalContext, linux: LinuxSettings): { active: ActiveSession; target: SshTarget } {
  const active = activeSession(local);
  return { active, target: targetOf(local, linux, active.place.dir, active.file) };
}

/**
 * Wykonuje polecenie w maszynie przez SSH z kontrolą powodzenia i zwraca jego wyjście.
 *
 * @param local Kontekst puli lokalnej.
 * @param target Adres maszyny osiąganej przez SSH.
 * @param remote Polecenie wykonywane w maszynie.
 * @param what Opis polecenia używany w komunikacie błędu.
 * @param timeoutMs Opcjonalny limit czasu wyrażony w milisekundach.
 * @returns Wyjście polecenia.
 * @throws StackError, gdy polecenie nie zakończy się powodzeniem.
 */
async function checkedSsh(local: LocalContext, target: SshTarget, remote: string, what: string, timeoutMs?: number): Promise<string> {
  const outcome = await sshRun(local, target, remote, timeoutMs === undefined ? {} : { timeoutMs });
  if (outcome.exitCode !== 0 || outcome.timedOut) throw new StackError(what + ": " + outcomeText(outcome, settingsOf(local)));
  return outcome.stdout;
}

/**
 * Potwierdza gotowość maszyny po starcie: oczekuje na odpowiedź SSH, tworzy katalogi pracy oraz odczytuje opis
 * systemu, składając pola odpowiedzi startu.
 *
 * @param local Kontekst puli lokalnej.
 * @param linux Konfiguracja stosu Linux.
 * @param place Miejsce sesji maszyny.
 * @param file Opis sesji maszyny.
 * @returns Pola odpowiedzi startu maszyny.
 * @throws StackError, gdy maszyna nie odpowie w wyznaczonym czasie.
 */
async function linuxReady(local: LocalContext, linux: LinuxSettings, place: SessionPlace, file: SessionFile): Promise<Record<string, unknown>> {
  const target = targetOf(local, linux, place.dir, file);
  local.call.progress("Start maszyny Linux");
  const ready = await waitUntil(local, {
    timeoutMs: linux.START_S * 1000,
    intervalMs: settingsOf(local).READY_INTERVAL_S * 1000,
    check: () => sshAnswers(local, target, "echo " + READY_TEXT, READY_TEXT),
    alive: () => containerRunning(local, place.name),
    stoppedText: "maszyna zakończyła pracę przy starcie",
  });
  if (!ready) throw new StackError("Linux nie odpowiedział w wyznaczonym czasie (" + linux.START_S + " s)");
  await checkedSsh(local, target, "mkdir -p " + unixQuote(linux.WORK_DIR) + " " + unixQuote(linux.PROGRAMS_DIR), "katalogi pracy");
  const described = (await sshRun(local, target, linux.DESCRIBE_COMMAND)).stdout;
  const [system = null, vcpu = null, ram = null] = described.split("\n").map((line) => line.trim()).filter((line) => line !== "");
  const allocation = linuxAllocation(local, linux);
  return {
    start_s: Math.round((local.call.context.clock.now() - file.startedAt) / 100) / 10, tryb: "praca", gniazdo: file.slot, system, vcpu, ram_gb: ram,
    katalog_pracy: linux.WORK_DIR, programy: linux.PROGRAMS_DIR, przydzial: { vcpu: allocation.cpus, ram_mb: allocation.memoryMb },
  };
}

/**
 * Uruchamia maszynę Linux na warstwie różnicowej nad wzorcem oraz potwierdza jej gotowość.
 *
 * @param local Kontekst puli lokalnej.
 * @param linux Konfiguracja stosu Linux.
 * @returns Wynik operacji startu maszyny.
 */
function linuxStart(local: LocalContext, linux: LinuxSettings): Promise<VmResult> {
  const template = templateDir(local);
  const forward = String(linux.FORWARD_PORT);
  return startMachine(local, {
    image: linux.IMAGE,
    ports: [forward],
    resolve: [forward],
    async prepare(place) {
      await ensureLinuxTemplate(local, linux);
      local.call.progress("Warstwa różnicowa nad wzorcem Debiana");
      const create = ["create", "-q", "-f", "qcow2", "-b", linux.TEMPLATE_MOUNT + "/" + linux.DISK_FILE, "-F", "qcow2", linux.SESSION_MOUNT + "/" + linux.DISK_FILE];
      await qemuImg(local, linux, [[template, linux.TEMPLATE_MOUNT, true], [place.dir, linux.SESSION_MOUNT, false]], create);
    },
    runArguments(place) {
      const network = ",hostfwd=tcp::" + linux.FORWARD_PORT + "-:" + linux.GUEST_SSH_PORT;
      return [
        "--user", hostIdentity(local.runtime, settingsOf(local)), ...containerArguments(local.runtime, settingsOf(local), local.host.acceleration), ...argumentsOf(linux.RUN_ARGS),
        "-v", template + ":" + linux.TEMPLATE_MOUNT + ":ro", "-v", place.dir + ":" + linux.SESSION_MOUNT, "--entrypoint", linux.QEMU_PROGRAM, linux.IMAGE,
        ...qemuArguments(linux, linuxAllocation(local, linux), linux.SESSION_MOUNT + "/" + linux.DISK_FILE, network, local.host.acceleration),
      ];
    },
    ready: (place, file) => linuxReady(local, linux, place, file),
  });
}

/**
 * Wykonuje polecenie powłoki w katalogu pracy maszyny z limitem czasu; po jego przekroczeniu cała grupa procesów
 * polecenia w maszynie zostaje zatrzymana.
 *
 * @param local Kontekst puli lokalnej.
 * @param linux Konfiguracja stosu Linux wskazująca katalog pracy oraz granice polecenia.
 * @param operation Operacja wykonania polecenia wraz z poleceniem i limitem czasu.
 * @returns Wynik wykonania polecenia.
 * @throws StackError, gdy polecenie jest puste albo przekracza dopuszczalną długość.
 */
async function linuxExec(local: LocalContext, linux: LinuxSettings, operation: OperationOf<"exec">): Promise<VmResult> {
  if (operation.command.trim() === "" || operation.command.length > linux.COMMAND_MAX_CHARS) throw new StackError("polecenie musi mieć od 1 do " + linux.COMMAND_MAX_CHARS + " znaków");
  const { target } = activeTarget(local, linux);
  const pid = filled(linux.PID_FILE, { id: randomUUID() });
  const limit = Math.max(Math.floor(operation.commandTimeoutS), 1);
  const remote = "cd " + unixQuote(linux.WORK_DIR) + " && exec setsid bash -c 'echo $$ > " + pid + "; exec timeout -s KILL " + (limit + linux.KILL_MARGIN_S) + " bash -lc \"$0\"' " + unixQuote(operation.command) + " 2>&1";
  const outcome = await sshRun(local, target, remote, {
    timeoutMs: limit * 1000,
    onLine: (stream, line) => {
      if (stream === "stdout") local.call.output?.(line);
    },
  });
  if (!outcome.timedOut) return { code: outcome.exitCode ?? settingsOf(local).ERROR_CODE, stdout: outcome.stdout, stderr: outcome.stderr, timedOut: false, durationMs: 0 };
  await sshRun(local, target, "kill -KILL -\"$(cat " + pid + ")\" 2>/dev/null; rm -f " + pid + "; true", { signal: new AbortController().signal }).catch(() => undefined);
  return { code: local.call.settings.numbers.TIMEOUT_CODE, stdout: outcome.stdout, stderr: "przekroczony czas polecenia (" + limit + " s)", timedOut: true, durationMs: 0 };
}

/**
 * Wyznacza ścieżkę pliku archiwum przesyłu w katalogu sesji maszyny.
 *
 * @param active Aktywna sesja maszyny.
 * @returns Ścieżka pliku archiwum przesyłu.
 */
function transferArchive(active: ActiveSession): string {
  return join(active.place.dir, "transfer-" + randomUUID() + ".tar.gz");
}

/**
 * Usuwa plik w maszynie, pomijając błędy usunięcia.
 *
 * @param local Kontekst puli lokalnej.
 * @param target Adres maszyny osiąganej przez SSH.
 * @param path Ścieżka pliku w maszynie.
 */
async function removeMachineFile(local: LocalContext, target: SshTarget, path: string): Promise<void> {
  await sshRun(local, target, "rm -f " + unixQuote(path), { signal: new AbortController().signal }).catch(() => undefined);
}

/**
 * Przesyła projekt do katalogu pracy maszyny: pakuje źródło w pliku hosta, kopiuje je do pliku tymczasowego maszyny
 * i rozpakowuje w katalogu pracy.
 *
 * @param local Kontekst puli lokalnej.
 * @param linux Konfiguracja stosu Linux wskazująca katalog pracy oraz plik przesyłu.
 * @param operation Operacja przesłania projektu wraz z katalogiem źródłowym i znacznikiem zastąpienia.
 * @returns Wynik operacji przesłania projektu.
 * @throws StackError, gdy kopiowanie albo rozpakowanie projektu nie powiedzie się.
 */
async function linuxUpload(local: LocalContext, linux: LinuxSettings, operation: OperationOf<"upload">): Promise<VmResult> {
  const { active, target } = activeTarget(local, linux);
  const archive = transferArchive(active);
  const remote = filled(linux.TRANSFER_FILE, { id: randomUUID() });
  const timeoutMs = local.call.request.timeoutS * 1000;
  try {
    const packed = await packToFile(operation.sourceDir, archive, transferLimits(settingsOf(local), "upload"));
    const work = unixQuote(linux.WORK_DIR);
    if (operation.replace) await checkedSsh(local, target, "find " + work + " -mindepth 1 -delete", "wyczyszczenie katalogu pracy");
    local.call.progress("Kopiowanie " + packed.files + " plików do " + linux.WORK_DIR);
    try {
      await copyFile(local, target, "to", archive, remote, timeoutMs);
    } catch (error) {
      await removeMachineFile(local, target, remote);
      throw error;
    }
    const unpack = "mkdir -p " + work + " && tar -xzf " + unixQuote(remote) + " --no-same-owner -C " + work + "; kod=$?; rm -f " + unixQuote(remote) + "; exit $kod";
    const outcome = await sshRun(local, target, unpack, { timeoutMs });
    if (outcome.exitCode !== 0) throw new StackError("kopiowanie projektu do maszyny nie powiodło się: " + outcomeText(outcome, settingsOf(local)));
    return jsonResult({ plikow: packed.files, bajtow: packed.size, katalog_pracy: linux.WORK_DIR, zastapiono: operation.replace, pominiete: packed.skipped });
  } finally {
    rmSync(archive, { force: true });
  }
}

/**
 * Weryfikuje ścieżki wyników do pobrania pod kątem liczby oraz dopuszczalnych znaków i położenia względem katalogu pracy.
 *
 * @param local Kontekst puli lokalnej.
 * @param linux Konfiguracja stosu Linux wskazująca katalog pracy.
 * @param paths Lista ścieżek wyników względem katalogu pracy.
 * @throws StackError, gdy liczba ścieżek jest niepoprawna albo ścieżka jest niedozwolona.
 */
function checkDownloadPaths(local: LocalContext, linux: LinuxSettings, paths: readonly string[]): void {
  if (paths.length === 0 || paths.length > settingsOf(local).DOWNLOAD_MAX_PATHS) throw new StackError("podaj od 1 do " + settingsOf(local).DOWNLOAD_MAX_PATHS + " ścieżek wyników względem " + linux.WORK_DIR);
  for (const path of paths) {
    if (path.trim() === "" || path.startsWith("/") || path.split("/").includes("..") || UNSAFE_PATH.test(path)) throw new StackError("niedozwolona ścieżka wyników: " + JSON.stringify(path));
  }
}

/**
 * Pobiera wyniki z katalogu pracy maszyny: pakuje wskazane pliki w pliku tymczasowym maszyny z rozwinięciem dowiązań,
 * sprawdza rozmiar archiwum przed kopiowaniem oraz rozpakowuje je strumieniowo do katalogu docelowego z kontrolą archiwów.
 *
 * @param local Kontekst puli lokalnej.
 * @param linux Konfiguracja stosu Linux wskazująca katalog pracy oraz plik przesyłu.
 * @param operation Operacja pobrania wyników wraz ze ścieżkami oraz katalogiem docelowym.
 * @returns Wynik operacji pobrania wyników.
 * @throws StackError, gdy ścieżki nie zostaną znalezione, kopiowanie zawiedzie albo archiwum przekroczy limit.
 */
async function linuxDownload(local: LocalContext, linux: LinuxSettings, operation: OperationOf<"download">): Promise<VmResult> {
  checkDownloadPaths(local, linux, operation.paths);
  const { active, target } = activeTarget(local, linux);
  const limits = transferLimits(settingsOf(local), "results");
  const remote = filled(linux.TRANSFER_FILE, { id: randomUUID() });
  const found = operation.paths.map((path) => "$(ls -d " + path + " 2>/dev/null)").join(" ");
  const pack = "cd " + unixQuote(linux.WORK_DIR) + " && set -- " + found + "; [ $# -gt 0 ] || exit 3; tar --hard-dereference -chzf " + unixQuote(remote) + ' "$@"; kod=$?; [ $kod -le 1 ] || exit $kod; stat -c %s ' + unixQuote(remote);
  const timeoutMs = local.call.request.timeoutS * 1000;
  local.call.progress("Kopiowanie wyników z maszyny");
  const archive = transferArchive(active);
  try {
    const outcome = await sshRun(local, target, pack, { timeoutMs });
    if (outcome.exitCode === 3) throw new StackError("nie znaleziono żadnej ze wskazanych ścieżek w " + linux.WORK_DIR);
    if (outcome.exitCode !== 0) throw new StackError("kopiowanie wyników nie powiodło się: " + outcomeText(outcome, settingsOf(local)));
    const size = Number(outcome.stdout.trim().split("\n").pop());
    if (!Number.isInteger(size) || size < 0) throw new StackError("rozmiar archiwum wyników nieczytelny");
    if (size > limits.maxBytes) throw new StackError("archiwum wyników ma " + Math.ceil(size / MEGABYTE) + " MB, limit " + Math.floor(limits.maxBytes / MEGABYTE) + " MB");
    await copyFile(local, target, "from", archive, remote, timeoutMs);
    if (statSync(archive).size > limits.maxBytes) throw new StackError("archiwum wyników przekracza limit " + Math.floor(limits.maxBytes / MEGABYTE) + " MB");
    const unpacked = await unpackFile(archive, operation.targetDir, limits, true);
    return jsonResult({ plikow: unpacked.files, bajtow: unpacked.size, pominiete: [] });
  } finally {
    rmSync(archive, { force: true });
    await removeMachineFile(local, target, remote);
  }
}

/**
 * Wykonuje działanie na migawkach dysku qcow2 maszyny Linux: tworzenie, listę, przywrócenie albo usunięcie. Po
 * zmianie maszyna jest uruchamiana ponownie, a jej porty hosta i gotowość są ustalane na nowo.
 *
 * @param local Kontekst puli lokalnej.
 * @param linux Konfiguracja stosu Linux.
 * @param operation Operacja migawki.
 * @returns Wynik działania na migawkach.
 */
async function linuxSnapshot(local: LocalContext, linux: LinuxSettings, operation: OperationOf<"snapshot">): Promise<VmResult> {
  const active = activeSession(local);
  const template = templateDir(local);
  const backend: Qcow2Backend = {
    strategy: "qcow2",
    container: active.place.name,
    disk: linux.SESSION_MOUNT + "/" + linux.DISK_FILE,
    img: (args) => qemuImg(local, linux, [[template, linux.TEMPLATE_MOUNT, true], [active.place.dir, linux.SESSION_MOUNT, false]], args),
    ready: async () => void (await linuxReady(local, linux, active.place, await refreshSessionPorts(local, active))),
  };
  return snapshotVmResult(await snapshotOperation(local, backend, operation.action, operation.name));
}

/**
 * Kieruje żądaną operację puli Linux do właściwej procedury: stanu, startu, zatrzymania, polecenia, przesłania albo pobrania.
 *
 * @param local Kontekst puli lokalnej.
 * @param linux Konfiguracja stosu Linux.
 * @returns Wynik żądanej operacji.
 * @throws StackError, gdy żądana operacja nie jest obsługiwana przez pulę Linux.
 */
async function linuxOperation(local: LocalContext, linux: LinuxSettings): Promise<VmResult> {
  const operation = local.call.request.operation;
  switch (operation.op) {
    case "pools":
    case "status":
      return poolResult(local, { wzorzec: templateState(local, linux) });
    case "start":
      return linuxStart(local, linux);
    case "stop":
      return stopMachine(local, linux.IMAGE);
    case "exec":
      return linuxExec(local, linux, operation);
    case "upload":
      return linuxUpload(local, linux, operation);
    case "download":
      return linuxDownload(local, linux, operation);
    case "snapshot":
      return linuxSnapshot(local, linux, operation);
    default:
      throw new StackError("pula linux to maszyna bez ekranu i bez operacji " + operation.op + " — wyniki sprawdzaj poleceniem albo pobierz");
  }
}

/** Definicja stosu uruchomieniowego puli Linux: pula, wymagania wobec hosta oraz wykonanie operacji. */
const LINUX_STACK: LocalStack = {
  environment: "linux",
  requirements(env) {
    const linux = readLinuxSettings(env);
    const local = readLocalSettings(env);
    return { accelerated: true, cpus: linux.MIN_CPUS, memoryMb: linux.MIN_MEMORY_MB, diskGb: linux.MIN_DISK_GB, programs: [local.SSH_PROGRAM, local.SSH_KEYGEN_PROGRAM, local.SCP_PROGRAM] };
  },
  execute: (local) => linuxOperation(local, readLinuxSettings(local.call.context.env)),
};

export { LINUX_STACK, linuxExec, linuxUpload, linuxDownload, checkDownloadPaths };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
