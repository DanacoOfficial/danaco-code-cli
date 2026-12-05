// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/tools/native/vm/local/android-template.ts
// Responsibility:   Moduł android-template.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

/**
 * Moduł: native/vm/local/android-template — budowa i udostępnianie wzorca urządzenia Android.
 *
 * Odpowiedzialność: moduł buduje wzorzec urządzenia wirtualnego Android przy pierwszym starcie puli: składa
 * konfigurację i ustawienia urządzenia, wykonuje pierwszy start z obrazu systemu, spłaszcza obrazy dysków oraz
 * zapisuje gotowy wzorzec, a ponadto przygotowuje urządzenie wirtualne sesji na podstawie wzorca i udostępnia stan wzorca.
 *
 * Zależności: moduł korzysta z funkcji losowych oraz operacji systemu plików i ścieżek, z obsługi urządzenia Android,
 * z konfiguracji Android oraz z funkcji konfiguracji lokalnej.
 *
 * Autor: Danaco Official — Danaco Agent.
 * Wersja: 1.1.0.
 * Licencja: oprogramowanie własnościowe Danaco; wszelkie prawa zastrzeżone.
 */

import { randomUUID } from "node:crypto";
import { chmodSync, copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  adb,
  AndroidError,
  AVD_NAME,
  connectNetwork,
  containerRun,
  errorText,
  identityArgs,
  inContainer,
  now,
  onDevice,
  pause,
  removeContainers,
  slotContainerName,
  startEmulator,
  waitForExit,
  waitForSystem,
} from "./android-device.ts";
import type { AndroidRun } from "./android-device.ts";
import { screenOf } from "./android-settings.ts";
import type { AndroidSettings } from "./android-settings.ts";
import { settingsOf } from "./settings.ts";

/** Płaskie obrazy dysków urządzenia wirtualnego wzorca; sesja otrzymuje do nich dowiązania, a zapisy trafiają do warstw różnicowych sesji. */
const IMAGES = ["userdata-qemu.img", "encryptionkey.img", "cache.img"] as const;
const SKIPPED_IN_SESSION = new Set(["initrd", "multiinstance.lock", "hardware-qemu.ini.lock"]);
const TEMPLATE_LEFTOVERS = new Set(["snapshots", "data", "tmpAdbCmds", "bootcompleted.ini", "read-snapshot.txt", "emu-launch-params.txt", "hardware-qemu.ini", ...SKIPPED_IN_SESSION]);
const FILE_MODE = 0o640;
/** Profile urządzenia dostępne w nazwach maszyn. */
const PROFILES = ["telefon", "tablet"] as const;
type DeviceProfile = (typeof PROFILES)[number];

/** Rozpoznaje pary klucz-wartość z tekstu konfiguracji w formacie plików właściwości. */
function parseIni(text: string): Record<string, string> {
  const result: Record<string, string> = {};
  for (const row of text.split("\n")) {
    const mark = row.indexOf("=");
    if (mark > 0) result[row.slice(0, mark).trim()] = row.slice(mark + 1).trim();
  }
  return result;
}

/** Składa tekst konfiguracji w formacie plików właściwości z par klucz-wartość. */
function iniText(data: Record<string, string>): string {
  return Object.entries(data).map(([key, value]) => key + "=" + value + "\n").join("");
}

/**
 * Rozpoznaje składniki pakietu obrazu systemu zapisanego jako `system-images;<platforma>;<znacznik>;<abi>`.
 *
 * @param settings Konfiguracja stosu Android wskazująca pakiet obrazu systemu.
 * @returns Składniki pakietu obrazu systemu: ścieżka, platforma docelowa, znacznik oraz architektura.
 * @throws AndroidError, gdy zapis pakietu obrazu systemu jest niepoprawny.
 */
function systemImageParts(settings: AndroidSettings): { path: string; target: string; tag: string; abi: string } {
  const parts = settings.SYSTEM_IMAGE.split(";");
  if (parts.length !== 4) throw new AndroidError("DANACO_CODE_CLI_VM_LOCAL_ANDROID_SYSTEM_IMAGE: oczekiwano zapisu system-images;<platforma>;<znacznik>;<abi>");
  return { path: parts.join("/") + "/", target: parts[1] ?? "", tag: parts[2] ?? "", abi: parts[3] ?? "" };
}

/**
 * Składa pola ekranu urządzenia dla wskazanego profilu.
 *
 * @param settings Konfiguracja stosu Android wskazująca wymiary ekranu profili.
 * @param profile Profil urządzenia.
 * @returns Pola ekranu urządzenia.
 * @throws AndroidError, gdy zapis wymiarów ekranu profilu jest niepoprawny.
 */
function profileScreen(settings: AndroidSettings, profile: DeviceProfile): Record<string, string> {
  const name = profile === "tablet" ? "TABLET_SCREEN" : "PHONE_SCREEN";
  const screen = screenOf(settings[name]);
  if (screen === null) throw new AndroidError("DANACO_CODE_CLI_VM_LOCAL_ANDROID_" + name + ": oczekiwano zapisu <szerokość>x<wysokość>@<dpi>");
  return { "hw.lcd.width": screen.width, "hw.lcd.height": screen.height, "hw.lcd.density": screen.density, "hw.initialOrientation": "portrait" };
}

/**
 * Składa konfigurację urządzenia wirtualnego wzorca: bez sklepu aplikacji, bez kamer i dźwięku oraz z zimnym startem.
 *
 * @param settings Konfiguracja stosu Android.
 * @returns Pola konfiguracji urządzenia wirtualnego wzorca.
 */
function templateConfiguration(settings: AndroidSettings): Record<string, string> {
  const image = systemImageParts(settings);
  return {
    "avd.ini.encoding": "UTF-8",
    AvdId: AVD_NAME,
    "avd.ini.displayname": "Danaco Android (forma lokalna)",
    "PlayStore.enabled": "false",
    "abi.type": image.abi,
    "hw.cpu.arch": image.abi,
    "hw.cpu.ncore": String(settings.CPUS),
    "hw.ramSize": String(settings.MEMORY_MB),
    "vm.heapSize": String(settings.HEAP_MB),
    "disk.dataPartition.size": settings.DATA_PARTITION,
    "tag.id": image.tag,
    "tag.display": image.tag.replaceAll("_", " "),
    "hw.keyboard": "yes",
    "hw.mainKeys": "no",
    "hw.gpu.enabled": "yes",
    "hw.gpu.mode": settings.GPU_MODE,
    "hw.audioInput": "no",
    "hw.audioOutput": "no",
    "hw.camera.back": "none",
    "hw.camera.front": "none",
    "hw.sdCard": "no",
    "fastboot.forceColdBoot": "yes",
    ...profileScreen(settings, "telefon"),
    "image.sysdir.1": image.path,
  };
}

/**
 * Składa polecenia ustawień urządzenia we wzorcu: bez animacji, z ekranem bez wygaszania, z instalacją bez weryfikacji
 * oraz z językiem i strefą czasową.
 *
 * @param settings Konfiguracja stosu Android wskazująca strefę czasową oraz język.
 * @returns Lista poleceń ustawień urządzenia.
 */
function templateSettings(settings: AndroidSettings): string[] {
  return [
    "settings put global window_animation_scale 0",
    "settings put global transition_animation_scale 0",
    "settings put global animator_duration_scale 0",
    "settings put system screen_off_timeout 2147483647",
    "svc power stayon true",
    "settings put global verifier_verify_adb_installs 0",
    "settings put global package_verifier_enable 0",
    "settings put secure show_ime_with_hard_keyboard 0",
    "cmd alarm set-timezone " + settings.TIMEZONE,
    "setprop persist.sys.timezone " + settings.TIMEZONE,
    "setprop persist.sys.locale " + settings.LOCALE,
  ];
}

/** Wyznacza katalog wzorca w katalogu stanu puli. */
function templateDir(stateDir: string): string {
  return join(stateDir, "template");
}

/** Wyznacza katalog urządzenia wirtualnego wzorca. */
function templateAvd(stateDir: string): string {
  return join(templateDir(stateDir), "avd", AVD_NAME + ".avd");
}

/**
 * Sprawdza, czy wzorzec jest gotowy na podstawie obecności obrazu danych urządzenia.
 *
 * @param stateDir Katalog stanu puli.
 * @returns Wartość prawda, gdy wzorzec jest gotowy.
 */
function templateReady(stateDir: string): boolean {
  return existsSync(join(templateAvd(stateDir), "userdata-qemu.img"));
}

/**
 * Odczytuje opis wzorca z katalogu wzorca.
 *
 * @param stateDir Katalog stanu puli.
 * @returns Opis wzorca albo struktura pusta, gdy opis jest nieczytelny.
 */
function templateMeta(stateDir: string): Record<string, unknown> {
  try {
    const parsed: unknown = JSON.parse(readFileSync(join(templateDir(stateDir), "WZORZEC.json"), "utf8"));
    return typeof parsed === "object" && parsed !== null ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

/** Odczytuje numer wersji pakietu z tekstu właściwości. */
function revisionOf(text: string): string {
  return parseIni(text)["Pkg.Revision"] ?? "?";
}

/**
 * Sprawdza, czy proces o podanym numerze działa.
 *
 * @param pid Numer procesu.
 * @returns Wartość prawda, gdy proces działa.
 */
function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
}

/**
 * Zakłada blokadę przez atomowe przeniesienie przygotowanego katalogu z plikiem numeru procesu na miejsce blokady;
 * blokadę procesu, który już nie działa, zdejmuje kolejna próba.
 *
 * @param lock Ścieżka katalogu blokady.
 * @param content Dodatkowe pliki zapisywane w blokadzie; domyślnie brak.
 * @returns Wartość prawda, gdy blokada została założona; fałsz, gdy posiada ją działający proces.
 */
function acquireLock(lock: string, content: Record<string, string> = {}): boolean {
  const staged = lock + "." + randomUUID();
  mkdirSync(staged, { recursive: true });
  writeFileSync(join(staged, "pid"), String(process.pid));
  for (const [name, text] of Object.entries(content)) writeFileSync(join(staged, name), text);
  try {
    renameSync(staged, lock);
    return true;
  } catch (error) {
    rmSync(staged, { recursive: true, force: true });
    const code = (error as NodeJS.ErrnoException).code;
    if (code !== "EEXIST" && code !== "ENOTEMPTY") throw error;
  }
  const pid = Number(readFileSync(join(lock, "pid"), { encoding: "utf8", flag: "a+" }).trim());
  if (Number.isInteger(pid) && pid > 0 && isAlive(pid)) return false;
  rmSync(lock, { recursive: true, force: true });
  return acquireLock(lock, content);
}

/**
 * Spłaszcza warstwy różnicowe pierwszego startu do obrazów płaskich narzędziem obrazu dysku z obrazu stosu oraz usuwa
 * pozostałości wzorca.
 *
 * @param run Kontekst wykonania operacji Android.
 * @param fresh Katalog budowanego wzorca.
 * @throws AndroidError, gdy przekształcenie obrazu dysku nie powiedzie się.
 */
async function flattenImages(run: AndroidRun, fresh: string): Promise<void> {
  const settings = run.settings;
  const avd = join(fresh, "avd", AVD_NAME + ".avd");
  const inside = settings.MOUNT_TEMPLATE + "/avd/" + AVD_NAME + ".avd/";
  const sdkMount = settings.SDK_DIR === "" ? [] : ["-v", settings.SDK_DIR + ":" + settings.CONTAINER_SDK_DIR + ":ro"];
  for (const name of IMAGES) {
    if (!existsSync(join(avd, name + ".qcow2"))) continue;
    const args = ["run", "--rm", ...identityArgs(run.local), "-v", fresh + ":" + settings.MOUNT_TEMPLATE, ...sdkMount, settings.IMAGE];
    const converted = await containerRun(run, [...args, settings.CONTAINER_SDK_DIR + "/emulator/qemu-img", "convert", "-O", "raw", inside + name + ".qcow2", inside + name + ".flat"], settings.CONVERT_TIMEOUT_S);
    if (converted.exitCode !== 0) throw new AndroidError("qemu-img convert " + name + ": " + errorText(run, converted.stdout + "\n" + converted.stderr));
    renameSync(join(avd, name + ".flat"), join(avd, name));
    rmSync(join(avd, name + ".qcow2"), { force: true });
  }
  for (const entry of readdirSync(avd)) {
    if (TEMPLATE_LEFTOVERS.has(entry) || entry.endsWith(".lock") || entry.endsWith(".trace")) rmSync(join(avd, entry), { recursive: true, force: true });
  }
}

/** Fakty o zbudowanym wzorcu: wiersze opisu systemu, wersja emulatora oraz pakiet obrazu systemu. */
interface TemplateFacts {
  rows: string[];
  emulator: string;
  image: string;
}

/**
 * Wykonuje pierwszy start urządzenia z obrazu systemu: stosuje ustawienia urządzenia, konfiguruje sieć, ponownie
 * uruchamia system oraz zamyka go w sposób kontrolowany.
 *
 * @param run Kontekst wykonania operacji Android.
 * @param fresh Katalog budowanego wzorca.
 * @param working Katalog roboczy pierwszego startu.
 * @returns Fakty o zbudowanym wzorcu.
 */
async function firstBoot(run: AndroidRun, fresh: string, working: string): Promise<TemplateFacts> {
  const settings = run.settings;
  const progress = run.local.call.progress;
  const container = slotContainerName(settingsOf(run.local), run.local.stateDir, "template");
  const image = systemImageParts(settings);
  try {
    progress("Pierwszy start Androida (zimny) do budowy wzorca AVD");
    const labels = { form: "local", environment: "android", kind: "template" };
    await startEmulator(run, { name: container, labels, template: fresh, templateWritable: true, session: working, exchange: null, avdHome: settings.MOUNT_TEMPLATE + "/avd", publishPort: 0 });
    await waitForSystem(run, container, settings.TEMPLATE_BOOT_TIMEOUT_S);
    progress("Ustawienia urządzenia (język, strefa czasu, animacje)");
    await adb(run, container, ["root"]);
    await pause(run, settings.SETTLE_S * 1000);
    await adb(run, container, ["wait-for-device"]);
    await onDevice(run, container, templateSettings(settings).join("; "));
    progress("Sieć Wi-Fi AndroidWifi zapisana we wzorcu");
    await connectNetwork(run, container);
    await onDevice(run, container, "stop; start");
    await pause(run, settings.SETTLE_S * 1000);
    await waitForSystem(run, container, settings.TEMPLATE_BOOT_TIMEOUT_S);
    await pause(run, settings.SETTLE_S * 1000);
    const described = await onDevice(run, container, "getprop ro.build.version.release; getprop ro.build.version.sdk; getprop persist.sys.locale");
    const emulator = await inContainer(run, container, ["cat", settings.CONTAINER_SDK_DIR + "/emulator/source.properties"]);
    const system = await inContainer(run, container, ["cat", settings.CONTAINER_SDK_DIR + "/" + image.path + "source.properties"]);
    progress("Czyste zamknięcie systemu wzorca");
    await onDevice(run, container, "sync; reboot -p");
    await waitForExit(run, container);
    return { rows: described.text.split("\n").map((row) => row.trim()).filter((row) => row !== ""), emulator: revisionOf(emulator.text), image: image.path.replace(/\/$/, "") + " r" + revisionOf(system.text) };
  } finally {
    await removeContainers(run, [container]);
    rmSync(working, { recursive: true, force: true });
  }
}

/**
 * Buduje wzorzec urządzenia wirtualnego przy pierwszym starcie stosu; start równoległy oczekuje na zakończenie budowy
 * prowadzonej przez inny proces.
 *
 * @param run Kontekst wykonania operacji Android.
 * @returns Wartość prawda, gdy wzorzec został zbudowany w tym wywołaniu; fałsz, gdy był już gotowy.
 */
async function ensureTemplate(run: AndroidRun): Promise<boolean> {
  const stateDir = run.local.stateDir;
  const lock = join(stateDir, "template.lock");
  let announced = false;
  while (!templateReady(stateDir)) {
    if (acquireLock(lock)) {
      try {
        if (templateReady(stateDir)) return false;
        await buildTemplate(run);
        return true;
      } finally {
        rmSync(lock, { recursive: true, force: true });
      }
    }
    if (!announced) run.local.call.progress("Wzorzec AVD buduje inny proces — czekam na jego koniec");
    announced = true;
    await pause(run, run.settings.POLL_MS);
  }
  return false;
}

/**
 * Buduje wzorzec urządzenia wirtualnego od zera: składa konfigurację, wykonuje pierwszy start, spłaszcza obrazy dysków,
 * zapisuje opis wzorca oraz zamienia katalog wzorca.
 *
 * @param run Kontekst wykonania operacji Android.
 * @throws AndroidError, gdy pierwszy start nie utworzy kompletnego wzorca.
 */
async function buildTemplate(run: AndroidRun): Promise<void> {
  const settings = run.settings;
  const stateDir = run.local.stateDir;
  const started = now(run);
  const fresh = join(stateDir, "template.new");
  const working = join(stateDir, "template-build");
  rmSync(fresh, { recursive: true, force: true });
  rmSync(working, { recursive: true, force: true });
  const avd = join(fresh, "avd", AVD_NAME + ".avd");
  mkdirSync(avd, { recursive: true });
  for (const name of ["dom", "tmp"]) mkdirSync(join(working, name), { recursive: true });
  const image = systemImageParts(settings);
  writeFileSync(join(avd, "config.ini"), iniText(templateConfiguration(settings)));
  writeFileSync(join(fresh, "avd", AVD_NAME + ".ini"), iniText({ "avd.ini.encoding": "UTF-8", path: settings.MOUNT_TEMPLATE + "/avd/" + AVD_NAME + ".avd", "path.rel": "avd/" + AVD_NAME + ".avd", target: image.target }));
  try {
    const facts = await firstBoot(run, fresh, working);
    run.local.call.progress("Spłaszczenie obrazów dysków wzorca (qemu-img convert)");
    await flattenImages(run, fresh);
    if (!existsSync(join(avd, "userdata-qemu.img"))) throw new AndroidError("pierwszy start nie utworzył obrazu userdata-qemu.img — wzorzec niekompletny");
    const meta = {
      zbudowany: new Date(run.local.call.context.clock.now()).toISOString().slice(0, 16).replace("T", " "),
      czas_s: Math.round((now(run) - started) / 100) / 10,
      android: facts.rows[0] ?? null,
      api: facts.rows[1] ?? null,
      jezyk: facts.rows[2] ?? null,
      emulator: facts.emulator,
      obraz_systemu: facts.image,
      ustawienia: templateSettings(settings),
    };
    writeFileSync(join(fresh, "WZORZEC.json"), JSON.stringify(meta, null, 2) + "\n");
    rmSync(templateDir(stateDir), { recursive: true, force: true });
    renameSync(fresh, templateDir(stateDir));
  } finally {
    rmSync(fresh, { recursive: true, force: true });
  }
}

/**
 * Kopiuje drzewo katalogu urządzenia wirtualnego, pomijając pliki stanu i blokad; obrazy dysków na najwyższym poziomie
 * zastępuje dowiązaniami do wzorca.
 *
 * @param source Katalog źródłowy.
 * @param target Katalog docelowy.
 * @param top Znacznik najwyższego poziomu drzewa.
 * @param settings Konfiguracja stosu Android.
 */
function copyTree(source: string, target: string, top: boolean, settings: AndroidSettings): void {
  mkdirSync(target, { recursive: true });
  for (const entry of readdirSync(source, { withFileTypes: true })) {
    if (SKIPPED_IN_SESSION.has(entry.name) || entry.name.endsWith(".lock")) continue;
    if (entry.isDirectory()) {
      copyTree(join(source, entry.name), join(target, entry.name), false, settings);
      continue;
    }
    if (top && (IMAGES as readonly string[]).includes(entry.name)) {
      symlinkSync(settings.MOUNT_TEMPLATE + "/avd/" + AVD_NAME + ".avd/" + entry.name, join(target, entry.name));
      continue;
    }
    copyFileSync(join(source, entry.name), join(target, entry.name));
    chmodSync(join(target, entry.name), FILE_MODE);
  }
}

/**
 * Przygotowuje urządzenie wirtualne sesji na podstawie wzorca: kopiuje małe pliki, zastępuje obrazy dysków dowiązaniami
 * do wzorca dostępnego tylko do odczytu oraz stosuje ekran profilu.
 *
 * @param settings Konfiguracja stosu Android.
 * @param stateDir Katalog stanu puli.
 * @param session Katalog sesji.
 * @param profile Profil urządzenia.
 */
function prepareSessionAvd(settings: AndroidSettings, stateDir: string, session: string, profile: DeviceProfile): void {
  const target = join(session, "avd", AVD_NAME + ".avd");
  copyTree(templateAvd(stateDir), target, true, settings);
  const configuration = { ...parseIni(readFileSync(join(target, "config.ini"), "utf8")), ...profileScreen(settings, profile) };
  configuration["hw.cpu.ncore"] = String(settings.CPUS);
  configuration["hw.ramSize"] = String(settings.MEMORY_MB);
  writeFileSync(join(target, "config.ini"), iniText(configuration));
  const image = systemImageParts(settings);
  writeFileSync(join(session, "avd", AVD_NAME + ".ini"), iniText({ "avd.ini.encoding": "UTF-8", path: settings.MOUNT_SESSION + "/avd/" + AVD_NAME + ".avd", "path.rel": "avd/" + AVD_NAME + ".avd", target: image.target }));
}

export { PROFILES, systemImageParts, templateConfiguration, templateSettings, templateDir, templateReady, templateMeta, ensureTemplate, prepareSessionAvd, isAlive };
export type { DeviceProfile };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
