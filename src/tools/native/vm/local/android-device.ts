// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0

import { statSync } from "node:fs";
import { join } from "node:path";
import type { SpawnOutcome } from "../../core/index.ts";
import type { AndroidSettings } from "./android-settings.ts";
import { labelArguments, labelMap, removeContainer, shortHash, STATE_HASH_CHARS } from "./containers.ts";
import type { LabelKey } from "./containers.ts";
import { pause as machinePause } from "./machine.ts";
import { hostIdentity, kvmArguments, tail } from "./runtime.ts";
import { filled, settingsOf, signalOf } from "./settings.ts";
import type { LocalSettings } from "./settings.ts";
import type { LocalContext, RuntimeOptions } from "./stack.ts";

/** Błąd operacji opisany dla agenta; stos zwraca go jako wynik z kodem `DANACO_VM_LOCAL_ERROR_CODE`. */
class AndroidError extends Error {}

/** Upływ limitu całej operacji (`timeoutS` żądania). */
class AndroidTimeout extends Error {}

/** Podpolecenie adb wykonujące polecenie powłoki urządzenia z jego kodem wyjścia. */
const DEVICE_COMMAND = "shell";
const AVD_NAME = "danaco";

/** Jedno wykonanie operacji stosu: kontekst formy lokalnej, ustawienia i termin całej operacji na zegarze monotonicznym. */
interface AndroidRun {
  local: LocalContext;
  settings: AndroidSettings;
  deadline: number;
}

interface StepResult {
  code: number;
  text: string;
}

/** Koniec komunikatu procesu w opisie błędu, długości `ERROR_TAIL_CHARS` rdzenia formy lokalnej. */
function errorText(run: AndroidRun, text: string): string {
  return tail(text, settingsOf(run.local).ERROR_TAIL_CHARS);
}

function now(run: AndroidRun): number {
  return run.local.call.context.clock.monotonicNow();
}

function remainingMs(run: AndroidRun): number {
  const left = run.deadline - now(run);
  if (left <= 0) throw new AndroidTimeout("przekroczony limit czasu operacji (" + run.local.call.request.timeoutS + " s)");
  return left;
}

/** Proces środowiska kontenerów z limitem kroku przyciętym do terminu operacji. */
async function containerRun(run: AndroidRun, args: readonly string[], stepS: number, options: RuntimeOptions = {}): Promise<SpawnOutcome> {
  const timeoutMs = Math.min(stepS * 1000, remainingMs(run));
  const outcome = await run.local.runtime.run(args, { ...options, timeoutMs, signal: signalOf(run.local) });
  if (outcome.timedOut && run.deadline <= now(run)) throw new AndroidTimeout("przekroczony limit czasu operacji (" + run.local.call.request.timeoutS + " s)");
  return outcome;
}

function stepOf(outcome: SpawnOutcome): StepResult {
  return { code: outcome.timedOut ? -1 : (outcome.exitCode ?? -1), text: [outcome.stdout, outcome.stderr].filter((part) => part !== "").join("\n") };
}

/** Pauza rdzenia (`pause` z `machine.ts`) przycięta do terminu operacji; przerwanie operacji kończy ją błędem. */
function pause(run: AndroidRun, ms: number): Promise<void> {
  return machinePause(run.local, Math.min(ms, remainingMs(run)));
}

function sessionHome(settings: AndroidSettings): string {
  return settings.MOUNT_SESSION + "/dom";
}

function serialOf(settings: AndroidSettings): string {
  return "emulator-" + settings.CONSOLE_PORT;
}

function adbProgram(settings: AndroidSettings): string {
  return settings.CONTAINER_SDK_DIR + "/platform-tools/adb";
}

function adbArgs(settings: AndroidSettings, name: string, args: readonly string[]): string[] {
  return ["exec", "-e", "HOME=" + sessionHome(settings), name, adbProgram(settings), "-P", String(settings.ADB_SERVER_PORT), "-s", serialOf(settings), ...args];
}

async function adb(run: AndroidRun, name: string, args: readonly string[], stepS = run.settings.STEP_TIMEOUT_S): Promise<StepResult> {
  return stepOf(await containerRun(run, adbArgs(run.settings, name, args), stepS));
}

/** Polecenie powłoki urządzenia wykonane przez adb w kontenerze emulatora. */
async function onDevice(run: AndroidRun, name: string, command: string, stepS = run.settings.STEP_TIMEOUT_S): Promise<StepResult> {
  return adb(run, name, [DEVICE_COMMAND, command], stepS);
}

/** Program uruchamiany w kontenerze emulatora (bundletool, keytool, apkanalyzer) z katalogiem domowym sesji. */
async function inContainer(run: AndroidRun, name: string, argv: readonly string[], stepS = run.settings.STEP_TIMEOUT_S): Promise<StepResult> {
  const home = sessionHome(run.settings);
  const tmp = run.settings.MOUNT_SESSION + "/tmp";
  return stepOf(await containerRun(run, ["exec", "-e", "HOME=" + home, "-e", "JAVA_TOOL_OPTIONS=-Djava.io.tmpdir=" + tmp, name, ...argv], stepS));
}

/** Stan kontenera z limitem kroku przyciętym do terminu operacji (`containerRunning` rdzenia nie zna terminu stosu). */
async function isRunning(run: AndroidRun, name: string): Promise<boolean> {
  const outcome = await containerRun(run, ["inspect", "-f", "{{.State.Running}}", name], run.settings.STEP_TIMEOUT_S);
  return outcome.exitCode === 0 && outcome.stdout.trim() === "true";
}

/**
 * Nazwa kontenera gniazda: `<CONTAINER_PREFIX>-android-<skrót katalogu stanu>-<gniazdo|template>`. Skrót rozdziela
 * kontenery różnych katalogów stanu (kont, hostów) na wspólnym środowisku kontenerów.
 */
function slotContainerName(settings: LocalSettings, stateDir: string, suffix: string): string {
  return [settings.CONTAINER_PREFIX, "android", shortHash(stateDir, STATE_HASH_CHARS), suffix].join("-");
}

/** Usunięcie kontenera rdzeniem formy lokalnej także po przerwaniu operacji; niepowodzenie nie przerywa sprzątania. */
async function removeContainers(run: AndroidRun, names: readonly string[]): Promise<void> {
  for (const name of names) await removeContainer(run.local, name, new AbortController().signal).catch(() => undefined);
}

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

/** Konto procesów kontenera, pod którym pliki w katalogach hosta należą do konta Code CLI (`DOCKER_HOST_ID`, `PODMAN_HOST_ID`). */
function identityArgs(local: LocalContext): string[] {
  return ["--user", hostIdentity(local.runtime, settingsOf(local))];
}

/** Argumenty startu emulatora bez okna z KVM, według kontenera maszyn Danaco. */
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
    ...identityArgs(local), ...kvmArguments(local.runtime, settingsOf(local)),
    "--cap-drop", "ALL", "--security-opt", "no-new-privileges", "--pids-limit", String(settings.PIDS_LIMIT),
    ...(spec.publishPort > 0 ? ["-p", settingsOf(local).BIND_ADDRESS + ":" + spec.publishPort + ":" + settings.ADB_SERVER_PORT] : []),
    ...Object.entries(variables).flatMap(([key, value]) => ["-e", key + "=" + value]),
    ...mounts,
    settings.IMAGE,
    sdk + "/emulator/emulator", "-avd", AVD_NAME, "-no-window", "-no-audio", "-no-boot-anim", "-gpu", settings.GPU_MODE, "-no-metrics",
    "-ports", settings.CONSOLE_PORT + "," + (settings.CONSOLE_PORT + 1), "-no-snapshot",
  ];
}

async function startEmulator(run: AndroidRun, spec: ContainerSpec): Promise<void> {
  await removeContainers(run, [spec.name]);
  const outcome = await containerRun(run, emulatorRunArgs(run.local, run.settings, spec), run.settings.RUN_TIMEOUT_S);
  if (outcome.exitCode !== 0) throw new AndroidError("start emulatora nie powiódł się: " + errorText(run, outcome.stdout + "\n" + outcome.stderr));
}

/** Czeka na pełny start systemu: `sys.boot_completed`, menedżer pakietów i ekran; koniec kontenera przerywa oczekiwanie. */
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

/** Po `sys.boot_completed` ekran pokazuje jeszcze komunikat startu; pulpit oznacza aktywność launchera. */
async function waitForLauncher(run: AndroidRun, name: string): Promise<void> {
  const until = now(run) + run.settings.LAUNCHER_WAIT_S * 1000;
  while (now(run) < until) {
    const focus = await onDevice(run, name, "dumpsys window | grep mCurrentFocus", run.settings.PROBE_TIMEOUT_S);
    if (focus.text.includes("Launcher")) return;
    await pause(run, run.settings.POLL_MS);
  }
}

/** adbd z uid 0: stan nie przetrwa restartu, więc ustawia go każdy start sesji, a nie wzorzec. */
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


type NetworkState = Record<string, string | boolean>;

/** Wi-Fi (`NETWORK_WIFI_COMMAND`) i próba sieci (`NETWORK_PROBE_COMMAND`); brak sieci nie przerywa startu, wynik podaje przyczynę. */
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

/** Narzędzia urządzenia z podkatalogu `bin` katalogu `DEVICE_TOOLS_DIR` hosta; brak podkatalogu daje pustą listę. */
async function uploadDeviceTools(run: AndroidRun, name: string): Promise<string[]> {
  const settings = run.settings;
  if (settings.DEVICE_TOOLS_DIR === "" || statSync(join(settings.DEVICE_TOOLS_DIR, "bin"), { throwIfNoEntry: false })?.isDirectory() !== true) return [];
  const pushed = await adb(run, name, ["push", settings.MOUNT_DEVICE_TOOLS + "/bin", settings.DEVICE_BIN_DIR]);
  if (pushed.code !== 0) return [];
  await onDevice(run, name, "chmod 755 " + settings.DEVICE_BIN_DIR + "/*");
  const listed = await onDevice(run, name, "ls " + settings.DEVICE_BIN_DIR);
  return listed.text.split("\n").map((line) => line.trim()).filter((line) => line !== "").sort();
}

/** Czeka na koniec pracy kontenera po wyłączeniu systemu. */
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
