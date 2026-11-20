// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0

import { randomUUID } from "node:crypto";
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { basename, dirname, extname, join } from "node:path";
import { ArchiveError, copyTree, relativeParts } from "../archive.ts";
import type { VmResult } from "../backend.ts";
import type { OperationOf } from "../requests.ts";
import { adb, adbProgram, AndroidError, containerRun, DEVICE_COMMAND, errorText, inContainer, onDevice, remainingMs, serialOf, sessionHome } from "./android-device.ts";
import type { AndroidRun } from "./android-device.ts";
import { touchCommand } from "./android-input.ts";
import { screenOf } from "./android-settings.ts";
import { systemImageParts } from "./android-template.ts";
import type { Slot } from "./android-slots.ts";
import { uiElements } from "./android-ui.ts";
import { argumentsOf, settingsOf, signalOf, transferLimits } from "./settings.ts";
import { unixQuote } from "./ssh.ts";

type Outcome = Omit<VmResult, "durationMs">;

const PACKAGE = /^[A-Za-z][A-Za-z0-9_]*(\.[A-Za-z0-9_]+)+$/;
const ACTIVITY = /^[A-Za-z0-9_.$]+$/;
const LOG_FILTER = /^[A-Za-z0-9_.*:\s]{1,200}$/;
const UNSAFE_PATH = /[\x00-\x1f'"`$\\;&|<>]/;
const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47];
const CRASH_SEPARATOR = "\n--- bufor awarii ---\n";

function json(value: unknown): Outcome {
  return { code: 0, stdout: JSON.stringify(value), stderr: "", timedOut: false };
}

function lastLine(text: string): string {
  return text.trim().split("\n").map((line) => line.trim()).filter((line) => line !== "").pop() ?? "";
}

function exchangeDir(slot: Slot): string {
  return join(slot.dir, "wymiana");
}

function sessionDir(slot: Slot): string {
  return join(slot.dir, "sesja");
}

function containerOfSlot(slot: Slot): string {
  return slot.record?.kontener ?? "";
}

/** Polecenie powłoki urządzenia z limitem i zabiciem grupy procesów w kontenerze po limicie albo zatrzymaniu zadania. */
async function execCommand(run: AndroidRun, slot: Slot, operation: OperationOf<"exec">): Promise<Outcome> {
  const settings = run.settings;
  const call = run.local.call;
  if (operation.command.trim() === "" || operation.command.length > settings.COMMAND_MAX_CHARS) throw new AndroidError("polecenie musi mieć od 1 do " + settings.COMMAND_MAX_CHARS + " znaków");
  const name = containerOfSlot(slot);
  const pidName = "polecenie-" + randomUUID().slice(0, 8) + ".pid";
  const pidFile = settings.MOUNT_SESSION + "/tmp/" + pidName;
  const killAfter = operation.commandTimeoutS + settings.EXEC_KILL_MARGIN_S;
  const script = "echo $$ > " + pidFile + "; exec timeout -s KILL " + killAfter + " " + adbProgram(settings) + " -P " + settings.ADB_SERVER_PORT + " -s " + serialOf(settings) + " " + DEVICE_COMMAND + ' "$1"';
  const text = 'export PATH="$PATH:' + settings.DEVICE_BIN_DIR + '"; ' + operation.command;
  const onLine = (stream: "stdout" | "stderr", line: string): void => {
    if (stream === "stdout") call.output?.(line);
  };
  const timeoutMs = Math.min(operation.commandTimeoutS * 1000, remainingMs(run));
  try {
    const outcome = await run.local.runtime.run(["exec", "-e", "HOME=" + sessionHome(settings), name, "setsid", "sh", "-c", script, "sh", text], { timeoutMs, signal: signalOf(run.local), onLine });
    if (outcome.timedOut || outcome.stopped) await run.local.runtime.run(["exec", name, "sh", "-c", 'kill -KILL -"$(cat ' + pidFile + ')" 2>/dev/null; true'], { timeoutMs: settings.STEP_TIMEOUT_S * 1000 });
    const code = outcome.timedOut ? call.settings.numbers.TIMEOUT_CODE : (outcome.exitCode ?? 1);
    return { code, stdout: outcome.stdout, stderr: outcome.stderr, timedOut: outcome.timedOut };
  } finally {
    rmSync(join(sessionDir(slot), "tmp", pidName), { force: true });
  }
}

function packagesIn(directory: string, prefix = ""): string[] {
  const found: string[] = [];
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const relative = prefix === "" ? entry.name : prefix + "/" + entry.name;
    if (entry.isDirectory()) found.push(...packagesIn(join(directory, entry.name), relative));
    else if (entry.isFile() && [".apk", ".aab"].includes(extname(entry.name))) found.push(relative);
  }
  return found.sort();
}

/** Wysyłka do katalogu `wejscie` sesji (w kontenerze katalog wymiany) z kontrolą archiwum maszyn Danaco. */
async function upload(run: AndroidRun, slot: Slot, operation: OperationOf<"upload">): Promise<Outcome> {
  const input = join(exchangeDir(slot), "wejscie");
  if (operation.replace) rmSync(input, { recursive: true, force: true });
  mkdirSync(input, { recursive: true });
  try {
    const limits = transferLimits(settingsOf(run.local), "upload");
    const copied = copyTree(operation.sourceDir, input, limits, true);
    return json({ plikow: copied.files, bajtow: copied.size, pakiety_do_instalacji: packagesIn(input).slice(0, run.settings.LISTED_MAX), katalog: "wejscie", pominiete: copied.skipped.slice(0, run.settings.LISTED_MAX) });
  } catch (error) {
    if (error instanceof ArchiveError) throw new AndroidError("archiwum odrzucone: " + error.message);
    throw error;
  }
}

/** Ścieżka urządzenia do pobrania: względna liczy się od `/sdcard/`, dozwolone wyłącznie katalogi z ustawień. */
function devicePath(run: AndroidRun, raw: string): string {
  const prefixes = argumentsOf(run.settings.DOWNLOAD_PREFIXES);
  const path = raw.trim().startsWith("/") ? raw.trim() : run.settings.DOWNLOAD_BASE + raw.trim();
  if (path.split("/").includes("..") || !prefixes.some((prefix) => path.startsWith(prefix)) || UNSAFE_PATH.test(path)) {
    throw new AndroidError("niedozwolona ścieżka: " + JSON.stringify(path) + " (dozwolone: " + prefixes.join(", ") + ")");
  }
  return path;
}

async function download(run: AndroidRun, slot: Slot, operation: OperationOf<"download">): Promise<Outcome> {
  const settings = run.settings;
  const maxPaths = settingsOf(run.local).DOWNLOAD_MAX_PATHS;
  if (operation.paths.length === 0 || operation.paths.length > maxPaths) throw new AndroidError("podaj od 1 do " + maxPaths + " ścieżek w urządzeniu (np. /sdcard/Download/raport.txt)");
  const paths = operation.paths.map((raw) => devicePath(run, raw));
  const name = containerOfSlot(slot);
  const output = join(exchangeDir(slot), "wyjscie");
  rmSync(output, { recursive: true, force: true });
  mkdirSync(output, { recursive: true });
  const downloaded: string[] = [];
  try {
    for (const path of paths) {
      const listed = await onDevice(run, name, "ls -d " + path + " 2>/dev/null");
      const found = listed.text.split("\n").map((line) => line.trim()).filter((line) => line.startsWith("/")).slice(0, settings.DOWNLOAD_MAX_MATCHES);
      for (const item of found) {
        let parent: string[];
        try {
          parent = relativeParts(item.slice(1)).slice(0, -1);
        } catch {
          continue;
        }
        mkdirSync(join(output, ...parent), { recursive: true });
        const pulled = await adb(run, name, ["pull", item, [settings.MOUNT_EXCHANGE, "wyjscie", ...parent].join("/") + "/"], run.local.call.request.timeoutS);
        if (pulled.code === 0) downloaded.push(item);
      }
    }
    if (downloaded.length === 0) throw new AndroidError("nie znaleziono żadnej ze wskazanych ścieżek w urządzeniu");
    const limits = transferLimits(settingsOf(run.local), "results");
    const copied = copyTree(output, operation.targetDir, limits, true);
    return json({ plikow: copied.files, bajtow: copied.size, sciezki: downloaded.slice(0, run.settings.LISTED_MAX), pominiete: copied.skipped.slice(0, run.settings.LISTED_MAX) });
  } catch (error) {
    if (error instanceof ArchiveError) throw new AndroidError(error.message);
    throw error;
  } finally {
    rmSync(output, { recursive: true, force: true });
  }
}

/** Zrzut `screencap -p` zapisany w katalogu sesji (wspólnym z kontenerem), a potem w pliku docelowym hosta. */
async function screenshot(run: AndroidRun, slot: Slot, operation: OperationOf<"screenshot">): Promise<Outcome> {
  const settings = run.settings;
  const file = "ekran-" + randomUUID().slice(0, 8) + ".png";
  const local = join(sessionDir(slot), "tmp", file);
  const command = adbProgram(settings) + " -P " + settings.ADB_SERVER_PORT + " -s " + serialOf(settings) + " exec-out screencap -p > " + settings.MOUNT_SESSION + "/tmp/" + file;
  try {
    const outcome = await containerRun(run, ["exec", "-e", "HOME=" + sessionHome(settings), containerOfSlot(slot), "sh", "-c", command], settings.STEP_TIMEOUT_S);
    const png = existsSync(local) ? readFileSync(local) : new Uint8Array();
    if (outcome.exitCode !== 0 || !PNG_SIGNATURE.every((byte, index) => png[index] === byte)) throw new AndroidError("zrzut ekranu nie powiódł się: " + errorText(run, outcome.stderr));
    mkdirSync(dirname(operation.targetFile), { recursive: true });
    writeFileSync(operation.targetFile, png);
    return json({ bajtow: png.byteLength });
  } finally {
    rmSync(local, { force: true });
  }
}

async function touch(run: AndroidRun, slot: Slot, operation: OperationOf<"touch">): Promise<Outcome> {
  const result = await onDevice(run, containerOfSlot(slot), touchCommand(run.settings, operation.action));
  if (result.code !== 0) throw new AndroidError("sterowanie nie powiodło się: " + errorText(run, result.text));
  return json({ akcji: 1 });
}

/** Plik spośród przesłanych (katalog `wejscie`), bez dowiązań na ścieżce. */
function inputFile(slot: Slot, name: string): { host: string; parts: string[] } {
  let parts: string[];
  try {
    parts = relativeParts(name);
  } catch (error) {
    throw new AndroidError(error instanceof Error ? error.message : String(error));
  }
  let current = join(exchangeDir(slot), "wejscie");
  for (const part of parts) {
    current = join(current, part);
    if (lstatSync(current, { throwIfNoEntry: false })?.isSymbolicLink() === true) throw new AndroidError("dowiązanie w ścieżce: " + name);
  }
  if (lstatSync(current, { throwIfNoEntry: false })?.isFile() !== true) throw new AndroidError("nie ma pliku " + name + " w przesłanych (najpierw operacja przeslij)");
  return { host: current, parts };
}

async function installApk(run: AndroidRun, slot: Slot, file: { host: string; parts: string[] }): Promise<Outcome> {
  const settings = run.settings;
  const name = containerOfSlot(slot);
  const inside = [settings.MOUNT_EXCHANGE, "wejscie", ...file.parts].join("/");
  const analyzed = await inContainer(run, name, [settings.CONTAINER_SDK_DIR + "/" + settings.APK_ANALYZER, "manifest", "application-id", inside]);
  run.local.call.progress("Instalacja " + basename(file.host));
  const installed = await adb(run, name, ["install", "-r", "-t", "-g", inside], run.local.call.request.timeoutS);
  if (installed.code !== 0 || !installed.text.includes("Success")) throw new AndroidError("instalacja APK nie powiodła się: " + errorText(run, installed.text));
  const pkg = analyzed.code === 0 ? lastLine(analyzed.text) : "";
  return json({ zainstalowano: basename(file.host), pakiet: PACKAGE.test(pkg) ? pkg : null, plikow_apk: 1 });
}

/** Klucz podpisu debug sesji: APK z AAB podpisuje bundletool, hasło jawne jak w Android SDK. */
async function debugKey(run: AndroidRun, slot: Slot): Promise<string> {
  const settings = run.settings;
  const inside = settings.MOUNT_SESSION + "/klucz/debug.keystore";
  if (existsSync(join(sessionDir(slot), "klucz", "debug.keystore"))) return inside;
  mkdirSync(join(sessionDir(slot), "klucz"), { recursive: true });
  const pass = settings.DEBUG_KEYSTORE_PASS;
  const created = await inContainer(run, containerOfSlot(slot), [
    settings.CONTAINER_KEYTOOL, "-genkeypair", "-keystore", inside, "-storepass", pass, "-alias", "androiddebugkey",
    "-keypass", pass, "-keyalg", "RSA", "-keysize", "2048", "-validity", "10000", "-dname", "CN=Android Debug,O=Android,C=US",
  ]);
  if (created.code !== 0) throw new AndroidError("nie udało się założyć klucza debug: " + errorText(run, created.text));
  return inside;
}

/** AAB: bundletool buduje i wyodrębnia APK dla specyfikacji tego urządzenia, potem `install-multiple`. */
async function installBundle(run: AndroidRun, slot: Slot, file: { host: string; parts: string[] }): Promise<Outcome> {
  const settings = run.settings;
  const name = containerOfSlot(slot);
  const inside = [settings.MOUNT_EXCHANGE, "wejscie", ...file.parts].join("/");
  const key = await debugKey(run, slot);
  const density = await onDevice(run, name, "wm density | tail -1");
  const api = await onDevice(run, name, "getprop ro.build.version.sdk");
  const image = systemImageParts(settings);
  const directory = join(exchangeDir(slot), "apks");
  const apksInside = settings.MOUNT_EXCHANGE + "/apks";
  rmSync(directory, { recursive: true, force: true });
  mkdirSync(directory, { recursive: true });
  try {
    writeFileSync(join(directory, "urzadzenie.json"), JSON.stringify({
      supportedAbis: [image.abi],
      supportedLocales: [settings.LOCALE],
      screenDensity: Number(lastLine(density.text).split(":").pop()?.replace(/\D/g, "") ?? "") || Number(screenOf(settings.PHONE_SCREEN)?.density ?? 0),
      sdkVersion: Number(lastLine(api.text).replace(/\D/g, "")) || Number(image.target.replace(/\D/g, "")),
    }));
    const bundletool = [settings.CONTAINER_JAVA, "-jar", settings.CONTAINER_BUNDLETOOL];
    const pass = "pass:" + settings.DEBUG_KEYSTORE_PASS;
    const spec = "--device-spec=" + apksInside + "/urzadzenie.json";
    run.local.call.progress("bundletool: APK dla urządzenia z " + basename(file.host));
    const built = await inContainer(run, name, [...bundletool, "build-apks", "--bundle=" + inside, "--output=" + apksInside + "/pakiet.apks", spec, "--ks=" + key, "--ks-pass=" + pass, "--ks-key-alias=androiddebugkey", "--key-pass=" + pass], run.local.call.request.timeoutS);
    if (built.code !== 0) throw new AndroidError("bundletool build-apks: " + errorText(run, built.text));
    const extracted = await inContainer(run, name, [...bundletool, "extract-apks", "--apks=" + apksInside + "/pakiet.apks", "--output-dir=" + apksInside + "/apk", spec], run.local.call.request.timeoutS);
    if (extracted.code !== 0) throw new AndroidError("bundletool extract-apks: " + errorText(run, extracted.text));
    const manifest = await inContainer(run, name, [...bundletool, "dump", "manifest", "--bundle=" + inside, "--xpath=/manifest/@package"]);
    const apk = existsSync(join(directory, "apk")) ? readdirSync(join(directory, "apk")).filter((entry) => entry.endsWith(".apk")).sort() : [];
    if (apk.length === 0) throw new AndroidError("bundletool nie wyodrębnił żadnego APK z " + basename(file.host));
    run.local.call.progress("Instalacja " + apk.length + " APK (install-multiple)");
    const installed = await adb(run, name, ["install-multiple", "-r", "-t", "-g", ...apk.map((entry) => apksInside + "/apk/" + entry)], run.local.call.request.timeoutS);
    if (installed.code !== 0 || !installed.text.includes("Success")) throw new AndroidError("instalacja APK z AAB nie powiodła się: " + errorText(run, installed.text));
    const pkg = manifest.code === 0 ? lastLine(manifest.text) : "";
    return json({ zainstalowano: basename(file.host), pakiet: PACKAGE.test(pkg) ? pkg : null, plikow_apk: apk.length, apk });
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

async function install(run: AndroidRun, slot: Slot, operation: OperationOf<"install">): Promise<Outcome> {
  const file = inputFile(slot, operation.file);
  const extension = extname(file.host).toLowerCase();
  if (extension === ".apk") return installApk(run, slot, file);
  if (extension === ".aab") return installBundle(run, slot, file);
  throw new AndroidError("instaluj przyjmuje plik .apk albo .aab z przesłanych");
}

async function launch(run: AndroidRun, slot: Slot, operation: OperationOf<"launch">): Promise<Outcome> {
  const name = containerOfSlot(slot);
  if (!PACKAGE.test(operation.packageName)) throw new AndroidError("podaj pakiet aplikacji, np. pl.danaco.przyklad");
  let component: string;
  if (operation.activity !== "") {
    if (!ACTIVITY.test(operation.activity)) throw new AndroidError("nieprawidłowa nazwa aktywności");
    component = operation.packageName + "/" + operation.activity;
  } else {
    const resolved = await onDevice(run, name, "cmd package resolve-activity --brief -a android.intent.action.MAIN -c android.intent.category.LAUNCHER " + operation.packageName + " | tail -1");
    component = lastLine(resolved.text);
    if (!component.includes("/")) throw new AndroidError("pakiet " + operation.packageName + " nie ma aktywności startowej (czy jest zainstalowany?)");
  }
  const started = await onDevice(run, name, "am start -W -n " + unixQuote(component));
  if (started.code !== 0 || started.text.includes("Error")) throw new AndroidError("uruchomienie nie powiodło się: " + errorText(run, started.text));
  const total = /TotalTime:\s*(\d+)/.exec(started.text);
  return json({ uruchomiono: component, czas_startu_ms: total === null ? null : Number(total[1]) });
}

async function interfaceTree(run: AndroidRun, slot: Slot): Promise<Outcome> {
  const dumped = await onDevice(run, containerOfSlot(slot), "uiautomator dump /sdcard/.ui.xml >/dev/null && cat /sdcard/.ui.xml && rm -f /sdcard/.ui.xml");
  if (dumped.code !== 0) throw new AndroidError("zrzut drzewa interfejsu (uiautomator) nie powiódł się: " + errorText(run, dumped.text));
  return json(uiElements(dumped.text, run.settings.UI_MAX_ELEMENTS));
}

/** Dziennik urządzenia: `logcat -d` zawężony do procesu pakietu i filtra, a po separatorze bufor awarii. */
async function logcat(run: AndroidRun, slot: Slot, operation: OperationOf<"logcat">): Promise<Outcome> {
  const settings = run.settings;
  const name = containerOfSlot(slot);
  const lines = Math.max(settings.LOGCAT_LINES_MIN, Math.min(operation.lines ?? settings.LOGCAT_LINES, settings.LOGCAT_LINES_MAX));
  let command = "logcat -d -v threadtime -t " + lines;
  if (operation.packageName !== "") {
    if (!PACKAGE.test(operation.packageName)) throw new AndroidError("nieprawidłowy pakiet");
    const pid = await onDevice(run, name, "pidof " + operation.packageName);
    const first = pid.text.trim().split(/\s+/)[0] ?? "";
    if (/^\d+$/.test(first)) command += " --pid=" + first;
  }
  if (operation.filter !== "") {
    if (!LOG_FILTER.test(operation.filter)) throw new AndroidError("filtr: znaczniki logcat, np. 'flutter:V *:S'");
    command += " " + operation.filter;
  }
  const log = await onDevice(run, name, command);
  const crashes = await onDevice(run, name, "logcat -d -b crash -t " + settings.CRASH_LINES);
  const crashText = crashes.text.trim();
  const text = log.text.slice(-settings.LOG_MAX_CHARS) + (crashText === "" ? "" : CRASH_SEPARATOR + crashText.slice(-settings.CRASH_MAX_CHARS));
  return { code: 0, stdout: text, stderr: "", timedOut: false };
}

export { json, execCommand, upload, download, screenshot, touch, install, launch, interfaceTree, logcat };
export type { Outcome };
