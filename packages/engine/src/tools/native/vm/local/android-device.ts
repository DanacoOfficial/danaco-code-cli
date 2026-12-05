// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/tools/native/vm/local/android-device.ts
// Responsibility:   Moduł android-device.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0
// License:          see the LICENSE file or https://www.danaco-group.pl

/**
 * Moduł: native/vm/local/android-device — obsługa kontenera emulatora oraz poleceń urządzenia Android.
 *
 * Odpowiedzialność: moduł obsługuje kontener emulatora puli Android: składa argumenty uruchomienia, startuje emulator,
 * oczekuje na gotowość systemu i ekranu głównego, nadaje uprawnienia administratora, konfiguruje sieć i narzędzia
 * urządzenia oraz wykonuje polecenia urządzenia i programy w kontenerze z limitem czasu przyciętym do terminu operacji.
 *
 * Zależności: moduł korzysta z operacji systemu plików i ścieżek, z typu wyniku procesu, z konfiguracji Android, z
 * obsługi kontenerów, oczekiwania i uruchomienia, z funkcji konfiguracji lokalnej oraz z typów kontekstu i opcji uruchomienia.
 *
 * Autor: Danaco Official — Danaco Agent.
 * Wersja: 1.1.0.
 * Licencja: oprogramowanie własnościowe Danaco; wszelkie prawa zastrzeżone.
 */

import { statSync } from "node:fs";
import { join } from "node:path";
import type { SpawnOutcome } from "../../core/index.ts";
import type { AndroidSettings } from "./android-settings.ts";
import { labelArguments, labelMap, removeContainer, shortHash, STATE_HASH_CHARS } from "./containers.ts";
import type { LabelKey } from "./containers.ts";
import { pause as machinePause } from "./machine.ts";
import { containerArguments, emulatorArguments } from "./acceleration.ts";
import { hostIdentity, tail } from "./runtime.ts";
import { filled, settingsOf, signalOf } from "./settings.ts";
import type { LocalSettings } from "./settings.ts";
import type { LocalContext, RuntimeOptions } from "./stack.ts";

/** Błąd operacji puli Android opisany na potrzeby wywołującego; stos zwraca go jako wynik z kodem błędu. */
class AndroidError extends Error {}

/** To przekroczenie limitu czasu całej operacji wyznaczonego czasem żądania. */
class AndroidTimeout extends Error {}

/** To podpolecenie wykonujące polecenie powłoki urządzenia wraz z jego kodem zakończenia. */
const DEVICE_COMMAND = "shell";
const AVD_NAME = "danaco";

/**
 * To kontekst pojedynczego wykonania operacji stosu Android: kontekst puli lokalnej, ustawienia oraz termin całej operacji
 * na zegarze monotonicznym.
 */
interface AndroidRun {
  local: LocalContext;
  settings: AndroidSettings;
  deadline: number;
}

/** To wynik pojedynczego kroku: kod zakończenia oraz połączone wyjście procesu. */
interface StepResult {
  code: number;
  text: string;
}

/**
 * Wyprowadza końcowy fragment komunikatu procesu na potrzeby opisu błędu.
 *
 * @param run Kontekst wykonania operacji Android.
 * @param text Komunikat procesu.
 * @returns Końcowy fragment komunikatu procesu.
 */
function errorText(run: AndroidRun, text: string): string {
  return tail(text, settingsOf(run.local).ERROR_TAIL_CHARS);
}

/** Zwraca bieżący monotoniczny znacznik czasu. */
function now(run: AndroidRun): number {
  return run.local.call.context.clock.monotonicNow();
}

/**
 * Wyznacza czas pozostały do terminu operacji wyrażony w milisekundach.
 *
 * @param run Kontekst wykonania operacji Android.
 * @returns Czas pozostały do terminu operacji w milisekundach.
 * @throws AndroidTimeout, gdy termin operacji został przekroczony.
 */
function remainingMs(run: AndroidRun): number {
  const left = run.deadline - now(run);
  if (left <= 0) throw new AndroidTimeout("przekroczony limit czasu operacji (" + run.local.call.request.timeoutS + " s)");
  return left;
}

/**
 * Uruchamia proces środowiska kontenerów z limitem kroku przyciętym do terminu operacji.
 *
 * @param run Kontekst wykonania operacji Android.
 * @param args Argumenty polecenia.
 * @param stepS Limit kroku w sekundach.
 * @param options Opcje uruchomienia; domyślnie brak.
 * @returns Wynik uruchomienia polecenia.
 * @throws AndroidTimeout, gdy termin operacji zostanie przekroczony.
 */
async function containerRun(run: AndroidRun, args: readonly string[], stepS: number, options: RuntimeOptions = {}): Promise<SpawnOutcome> {
  const timeoutMs = Math.min(stepS * 1000, remainingMs(run));
  const outcome = await run.local.runtime.run(args, { ...options, timeoutMs, signal: signalOf(run.local) });
  if (outcome.timedOut && run.deadline <= now(run)) throw new AndroidTimeout("przekroczony limit czasu operacji (" + run.local.call.request.timeoutS + " s)");
  return outcome;
}

/** Składa wynik kroku z wyniku procesu. */
function stepOf(outcome: SpawnOutcome): StepResult {
  return { code: outcome.timedOut ? -1 : (outcome.exitCode ?? -1), text: [outcome.stdout, outcome.stderr].filter((part) => part !== "").join("\n") };
}

/**
 * Oczekuje zadaną liczbę milisekund, przycinając czas do terminu operacji; przerwanie operacji kończy oczekiwanie błędem.
 *
 * @param run Kontekst wykonania operacji Android.
 * @param ms Czas oczekiwania w milisekundach.
 */
function pause(run: AndroidRun, ms: number): Promise<void> {
  return machinePause(run.local, Math.min(ms, remainingMs(run)));
}

/** Wyznacza katalog domowy sesji w przestrzeni kontenera. */
function sessionHome(settings: AndroidSettings): string {
  return settings.MOUNT_SESSION + "/dom";
}

/** Wyznacza identyfikator urządzenia emulatora. */
function serialOf(settings: AndroidSettings): string {
  return "emulator-" + settings.CONSOLE_PORT;
}

/** Wyznacza ścieżkę programu sterującego urządzeniem w kontenerze. */
function adbProgram(settings: AndroidSettings): string {
  return settings.CONTAINER_SDK_DIR + "/platform-tools/adb";
}

/**
 * Składa argumenty polecenia programu sterującego urządzeniem dla kontenera.
 *
 * @param settings Konfiguracja stosu Android.
 * @param name Nazwa kontenera.
 * @param args Argumenty polecenia programu sterującego.
 * @returns Lista argumentów polecenia kontenera.
 */
function adbArgs(settings: AndroidSettings, name: string, args: readonly string[]): string[] {
  return ["exec", "-e", "HOME=" + sessionHome(settings), name, adbProgram(settings), "-P", String(settings.ADB_SERVER_PORT), "-s", serialOf(settings), ...args];
}

/**
 * Wykonuje polecenie programu sterującego urządzeniem w kontenerze emulatora.
 *
 * @param run Kontekst wykonania operacji Android.
 * @param name Nazwa kontenera.
 * @param args Argumenty polecenia programu sterującego.
 * @param stepS Limit kroku w sekundach; domyślnie limit kroku z konfiguracji.
 * @returns Wynik kroku.
 */
async function adb(run: AndroidRun, name: string, args: readonly string[], stepS = run.settings.STEP_TIMEOUT_S): Promise<StepResult> {
  return stepOf(await containerRun(run, adbArgs(run.settings, name, args), stepS));
}

/**
 * Wykonuje polecenie powłoki urządzenia przez program sterujący w kontenerze emulatora.
 *
 * @param run Kontekst wykonania operacji Android.
 * @param name Nazwa kontenera.
 * @param command Polecenie powłoki urządzenia.
 * @param stepS Limit kroku w sekundach; domyślnie limit kroku z konfiguracji.
 * @returns Wynik kroku.
 */
async function onDevice(run: AndroidRun, name: string, command: string, stepS = run.settings.STEP_TIMEOUT_S): Promise<StepResult> {
  return adb(run, name, [DEVICE_COMMAND, command], stepS);
}

/**
 * Uruchamia program w kontenerze emulatora z katalogiem domowym sesji.
 *
 * @param run Kontekst wykonania operacji Android.
 * @param name Nazwa kontenera.
 * @param argv Program wraz z argumentami.
 * @param stepS Limit kroku w sekundach; domyślnie limit kroku z konfiguracji.
 * @returns Wynik kroku.
 */
async function inContainer(run: AndroidRun, name: string, argv: readonly string[], stepS = run.settings.STEP_TIMEOUT_S): Promise<StepResult> {
  const home = sessionHome(run.settings);
  const tmp = run.settings.MOUNT_SESSION + "/tmp";
  return stepOf(await containerRun(run, ["exec", "-e", "HOME=" + home, "-e", "JAVA_TOOL_OPTIONS=-Djava.io.tmpdir=" + tmp, name, ...argv], stepS));
}

/**
 * Sprawdza, czy kontener działa, z limitem kroku przyciętym do terminu operacji.
 *
 * @param run Kontekst wykonania operacji Android.
 * @param name Nazwa kontenera.
 * @returns Wartość prawda, gdy kontener działa.
 */
async function isRunning(run: AndroidRun, name: string): Promise<boolean> {
  const outcome = await containerRun(run, ["inspect", "-f", "{{.State.Running}}", name], run.settings.STEP_TIMEOUT_S);
  return outcome.exitCode === 0 && outcome.stdout.trim() === "true";
}

/**
 * Składa nazwę kontenera gniazda z przedrostka, identyfikatora puli, skrótu katalogu stanu oraz przyrostka; skrót
 * rozdziela kontenery różnych katalogów stanu we wspólnym środowisku kontenerów.
 *
 * @param settings Ustawienia rdzenia puli lokalnej wskazujące przedrostek.
 * @param stateDir Katalog stanu uwzględniany w skrócie nazwy.
 * @param suffix Przyrostek nazwy, na przykład numer gniazda albo oznaczenie wzorca.
 * @returns Nazwa kontenera gniazda.
 */
function slotContainerName(settings: LocalSettings, stateDir: string, suffix: string): string {
  return [settings.CONTAINER_PREFIX, "android", shortHash(stateDir, STATE_HASH_CHARS), suffix].join("-");
}

/**
 * Usuwa wskazane kontenery, również po przerwaniu operacji; niepowodzenie usunięcia nie przerywa sprzątania.
 *
 * @param run Kontekst wykonania operacji Android.
 * @param names Nazwy kontenerów do usunięcia.
 */
async function removeContainers(run: AndroidRun, names: readonly string[]): Promise<void> {
  for (const name of names) await removeContainer(run.local, name, new AbortController().signal).catch(() => undefined);
}

/**
 * To opis uruchomienia kontenera emulatora. Pola wskazują nazwę, etykiety, katalog wzorca i jego dostępność do zapisu,
 * katalog sesji, opcjonalny katalog wymiany, katalog danych emulatora oraz publikowany port.
 */
interface ContainerSpec {
  name: string;
  labels: Partial<Record<LabelKey, string>>;
  template: string;
  templateWritable: boolean;
  session: string;
  exchange: string | null;
  avdHome: string;
  publishPort: number;
}

/**
 * Składa argumenty konta procesów kontenera, pod którym pliki tworzone w katalogach hosta należą do konta bieżącego.
 *
 * @param local Kontekst puli lokalnej.
 * @returns Argumenty konta procesów kontenera.
 */
function identityArgs(local: LocalContext): string[] {
  return ["--user", hostIdentity(local.runtime, settingsOf(local))];
}

/**
 * Składa argumenty uruchomienia kontenera emulatora bez okna z akceleracją sprzętową, montowaniami, zmiennymi
 * środowiskowymi oraz poleceniem emulatora.
 *
 * @param local Kontekst puli lokalnej.
 * @param settings Konfiguracja stosu Android.
 * @param spec Opis uruchomienia kontenera emulatora.
 * @returns Lista argumentów uruchomienia kontenera.
 */
function emulatorRunArgs(local: LocalContext, settings: AndroidSettings, spec: ContainerSpec): string[] {
  const sdk = settings.CONTAINER_SDK_DIR;
  const labels = labelArguments(labelMap(settingsOf(local), spec.labels));
  const mounts = [
    ...(settings.SDK_DIR === "" ? [] : ["-v", settings.SDK_DIR + ":" + sdk + ":ro"]),
    "-v", spec.template + ":" + settings.MOUNT_TEMPLATE + (spec.templateWritable ? "" : ":ro"),
    "-v", spec.session + ":" + settings.MOUNT_SESSION,
    ...(spec.exchange === null ? [] : ["-v", spec.exchange + ":" + settings.MOUNT_EXCHANGE]),
    ...(settings.DEVICE_TOOLS_DIR !== "" && statSync(join(settings.DEVICE_TOOLS_DIR, "bin"), { throwIfNoEntry: false })?.isDirectory() === true ? ["-v", settings.DEVICE_TOOLS_DIR + ":" + settings.MOUNT_DEVICE_TOOLS + ":ro"] : []),
  ];
  const home = sessionHome(settings);
  const variables = {
    HOME: home,
    TMPDIR: settings.MOUNT_SESSION + "/tmp",
    ANDROID_TMP: settings.MOUNT_SESSION + "/tmp",
    ANDROID_USER_HOME: home + "/.android",
    ANDROID_EMULATOR_HOME: home + "/.android",
    ANDROID_AVD_HOME: spec.avdHome,
    ANDROID_SDK_ROOT: sdk,
    ANDROID_HOME: sdk,
  };
  return [
    "run", "-d", "--name", spec.name, "--hostname", "android", ...labels,
    ...identityArgs(local), ...containerArguments(local.runtime, settingsOf(local), local.host.acceleration),
    "--cap-drop", "ALL", "--security-opt", "no-new-privileges", "--pids-limit", String(settings.PIDS_LIMIT),
    ...(spec.publishPort > 0 ? ["-p", settingsOf(local).BIND_ADDRESS + ":" + spec.publishPort + ":" + settings.ADB_SERVER_PORT] : []),
    ...Object.entries(variables).flatMap(([key, value]) => ["-e", key + "=" + value]),
    ...mounts,
    settings.IMAGE,
    sdk + "/emulator/emulator", "-avd", AVD_NAME, "-no-window", "-no-audio", "-no-boot-anim", "-gpu", settings.GPU_MODE, "-no-metrics",
    "-ports", settings.CONSOLE_PORT + "," + (settings.CONSOLE_PORT + 1), "-no-snapshot", ...emulatorArguments(local.host.acceleration),
  ];
}

/**
 * Uruchamia kontener emulatora na podstawie jego opisu, usuwając wcześniej kontener o tej samej nazwie.
 *
 * @param run Kontekst wykonania operacji Android.
 * @param spec Opis uruchomienia kontenera emulatora.
 * @throws AndroidError, gdy start emulatora nie powiedzie się.
 */
async function startEmulator(run: AndroidRun, spec: ContainerSpec): Promise<void> {
  await removeContainers(run, [spec.name]);
  const outcome = await containerRun(run, emulatorRunArgs(run.local, run.settings, spec), run.settings.RUN_TIMEOUT_S);
  if (outcome.exitCode !== 0) throw new AndroidError("start emulatora nie powiódł się: " + errorText(run, outcome.stdout + "\n" + outcome.stderr));
}

/**
 * Oczekuje na pełny start systemu urządzenia: zakończenie rozruchu, dostępność menedżera pakietów oraz ekranu;
 * zakończenie pracy kontenera przerywa oczekiwanie.
 *
 * @param run Kontekst wykonania operacji Android.
 * @param name Nazwa kontenera.
 * @param limitS Maksymalny czas oczekiwania w sekundach.
 * @throws AndroidError, gdy emulator zakończy pracę albo system nie wystartuje w wyznaczonym czasie.
 */
async function waitForSystem(run: AndroidRun, name: string, limitS: number): Promise<void> {
  const settings = run.settings;
  const until = now(run) + limitS * 1000;
  await containerRun(run, ["exec", "-d", "-e", "HOME=" + sessionHome(settings), name, adbProgram(settings), "-a", "-P", String(settings.ADB_SERVER_PORT), "server", "nodaemon"], settings.STEP_TIMEOUT_S);
  while (now(run) < until) {
    if (!(await isRunning(run, name))) {
      const log = await containerRun(run, ["logs", "--tail", String(settings.LOG_LINES), name], settings.STEP_TIMEOUT_S);
      throw new AndroidError("emulator zakończył pracę przy starcie: " + errorText(run, log.stdout + "\n" + log.stderr));
    }
    const probe = await onDevice(run, name, "getprop sys.boot_completed; pm path android >/dev/null && wm size >/dev/null && echo GOTOWE", settings.PROBE_TIMEOUT_S);
    if (probe.code === 0 && probe.text.includes("GOTOWE")) return;
    await pause(run, settings.POLL_MS);
  }
  throw new AndroidError("Android nie wystartował w wyznaczonym czasie (" + limitS + " s)");
}

/**
 * Oczekuje na aktywność ekranu głównego urządzenia po zakończeniu rozruchu.
 *
 * @param run Kontekst wykonania operacji Android.
 * @param name Nazwa kontenera.
 */
async function waitForLauncher(run: AndroidRun, name: string): Promise<void> {
  const until = now(run) + run.settings.LAUNCHER_WAIT_S * 1000;
  while (now(run) < until) {
    const focus = await onDevice(run, name, "dumpsys window | grep mCurrentFocus", run.settings.PROBE_TIMEOUT_S);
    if (focus.text.includes("Launcher")) return;
    await pause(run, run.settings.POLL_MS);
  }
}

/**
 * Nadaje usłudze sterującej urządzeniem uprawnienia administratora; ponieważ stan nie przetrwa restartu, ustawia go
 * każdy start sesji, a nie wzorzec.
 *
 * @param run Kontekst wykonania operacji Android.
 * @param name Nazwa kontenera.
 * @throws AndroidError, gdy usługa nie przejdzie w tryb administratora.
 */
async function adbdAsRoot(run: AndroidRun, name: string): Promise<void> {
  for (let attempt = 0; attempt < run.settings.ROOT_ATTEMPTS; attempt += 1) {
    await adb(run, name, ["root"]);
    await adb(run, name, ["wait-for-device"]);
    const until = now(run) + run.settings.ROOT_WAIT_S * 1000;
    while (now(run) < until) {
      const uid = await onDevice(run, name, "id -u", run.settings.PROBE_TIMEOUT_S);
      if (uid.code === 0 && uid.text.trim() === "0") return;
      await pause(run, run.settings.POLL_MS);
    }
  }
  throw new AndroidError("adbd nie przeszedł w tryb root (adb root) — sesja bez uprawnień administratora w urządzeniu");
}


/** To opis stanu sieci urządzenia: pola tekstowe i logiczne opisujące dostępność internetu oraz interfejs. */
type NetworkState = Record<string, string | boolean>;

/**
 * Konfiguruje sieć bezprzewodową urządzenia oraz sprawdza dostęp do sieci; brak sieci nie przerywa startu, a wynik
 * podaje przyczynę.
 *
 * @param run Kontekst wykonania operacji Android.
 * @param name Nazwa kontenera.
 * @returns Opis stanu sieci urządzenia.
 */
async function connectNetwork(run: AndroidRun, name: string): Promise<NetworkState> {
  const settings = run.settings;
  const probe = filled(settings.NETWORK_PROBE_COMMAND, { host: settings.NETWORK_PROBE_HOST }) + " >/dev/null 2>&1 && echo SIEC_OK";
  const started = now(run);
  const until = started + settings.NETWORK_WAIT_S * 1000;
  await onDevice(run, name, settings.NETWORK_WIFI_COMMAND);
  let retried = false;
  while (now(run) < until) {
    const result = await onDevice(run, name, probe, settings.PROBE_TIMEOUT_S);
    if (result.code === 0 && result.text.includes("SIEC_OK")) {
      const address = await onDevice(run, name, "getprop net.dns1; ip -4 addr show wlan0 | grep -o 'inet [0-9.]*'", settings.PROBE_TIMEOUT_S);
      return { internet: true, interfejs: "wlan0", szczegoly: address.text.split(/\s+/).filter((word) => word !== "").join(" ") };
    }
    if (!retried && now(run) > until - (until - started) / 2) {
      await onDevice(run, name, settings.NETWORK_WIFI_COMMAND);
      retried = true;
    }
    await pause(run, settings.POLL_MS);
  }
  const wifi = await onDevice(run, name, "cmd wifi status | head -4", settings.PROBE_TIMEOUT_S);
  return { internet: false, interfejs: "wlan0", przyczyna: errorText(run, wifi.text.split(/\s+/).join(" ")) };
}

/**
 * Przesyła narzędzia urządzenia z podkatalogu katalogu narzędzi hosta; brak podkatalogu daje listę pustą.
 *
 * @param run Kontekst wykonania operacji Android.
 * @param name Nazwa kontenera.
 * @returns Lista nazw przesłanych narzędzi urządzenia.
 */
async function uploadDeviceTools(run: AndroidRun, name: string): Promise<string[]> {
  const settings = run.settings;
  if (settings.DEVICE_TOOLS_DIR === "" || statSync(join(settings.DEVICE_TOOLS_DIR, "bin"), { throwIfNoEntry: false })?.isDirectory() !== true) return [];
  const pushed = await adb(run, name, ["push", settings.MOUNT_DEVICE_TOOLS + "/bin", settings.DEVICE_BIN_DIR]);
  if (pushed.code !== 0) return [];
  await onDevice(run, name, "chmod 755 " + settings.DEVICE_BIN_DIR + "/*");
  const listed = await onDevice(run, name, "ls " + settings.DEVICE_BIN_DIR);
  return listed.text.split("\n").map((line) => line.trim()).filter((line) => line !== "").sort();
}

/**
 * Oczekuje na zakończenie pracy kontenera po wyłączeniu systemu urządzenia.
 *
 * @param run Kontekst wykonania operacji Android.
 * @param name Nazwa kontenera.
 */
async function waitForExit(run: AndroidRun, name: string): Promise<void> {
  const until = now(run) + run.settings.SHUTDOWN_WAIT_S * 1000;
  while (now(run) < until && (await isRunning(run, name))) await pause(run, run.settings.POLL_MS);
}

export {
  AndroidError,
  AndroidTimeout,
  AVD_NAME,
  DEVICE_COMMAND,
  errorText,
  identityArgs,
  now,
  remainingMs,
  containerRun,
  pause,
  sessionHome,
  serialOf,
  adbProgram,
  adb,
  onDevice,
  inContainer,
  isRunning,
  slotContainerName,
  removeContainers,
  startEmulator,
  waitForSystem,
  waitForLauncher,
  adbdAsRoot,
  connectNetwork,
  uploadDeviceTools,
  waitForExit,
};
export type { AndroidRun };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
