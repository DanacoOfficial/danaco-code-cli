// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0

import { mkdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import type { VmResult } from "../backend.ts";
import { ANDROID_PROFILES } from "../names.ts";
import type { OperationOf, VmOperation } from "../requests.ts";
import {
  adbdAsRoot,
  AndroidError,
  AndroidTimeout,
  connectNetwork,
  isRunning,
  now,
  onDevice,
  pause,
  startEmulator,
  uploadDeviceTools,
  waitForLauncher,
  waitForSystem,
} from "./android-device.ts";
import type { AndroidRun } from "./android-device.ts";
import { ensureImage } from "./android-image.ts";
import { download, execCommand, install, interfaceTree, json, launch, logcat, screenshot, touch, upload } from "./android-operations.ts";
import type { Outcome } from "./android-operations.ts";
import { readAndroidSettings } from "./android-settings.ts";
import { describePool, describeSession, findOwn, finishStart, releaseSlot, slotCount, startInProgress, touchRecord, waitForSlot, writeRecord } from "./android-slots.ts";
import type { Slot } from "./android-slots.ts";
import { ensureTemplate, prepareSessionAvd, PROFILES, templateDir } from "./android-template.ts";
import type { DeviceProfile } from "./android-template.ts";
import { settingsOf } from "./settings.ts";
import type { LocalContext, LocalStack } from "./stack.ts";


function deviceProfile(device: string): DeviceProfile {
  if (device === "") return "telefon";
  const profile = ANDROID_PROFILES[device] ?? device;
  if (!(PROFILES as readonly string[]).includes(profile)) throw new AndroidError("profil urządzenia: " + Object.keys(ANDROID_PROFILES).join(", "));
  return profile as DeviceProfile;
}

/** Czeka, aż start tej samej sesji w innym wywołaniu się skończy (gotowa albo zwolniona). */
async function awaitConcurrentStart(run: AndroidRun): Promise<Slot | undefined> {
  const vmSession = run.local.call.request.vmSession;
  let own = findOwn(run.local.stateDir, vmSession);
  let announced = false;
  while (own?.record !== null && own?.record !== undefined && startInProgress(own.record)) {
    if (!announced) run.local.call.progress("Start tej sesji trwa w innym procesie — czekam na jego koniec");
    announced = true;
    await pause(run, run.settings.POLL_MS);
    own = findOwn(run.local.stateDir, vmSession);
  }
  return own;
}

/** Sesja z czystego wzorca: obraz i wzorzec przy pierwszym starcie, emulator bez okna z KVM, root, sieć, narzędzia. */
async function bootSession(run: AndroidRun, slot: Slot, profile: DeviceProfile, started: number): Promise<Record<string, unknown>> {
  const settings = run.settings;
  const call = run.local.call;
  const record = slot.record;
  if (record === null) throw new AndroidError("gniazdo " + slot.number + " bez zapisu sesji");
  await ensureImage(run);
  await ensureTemplate(run);
  call.progress("Przygotowanie sesji Androida (profil " + profile + ", gniazdo " + slot.number + ") nad wzorcem");
  const session = join(slot.dir, "sesja");
  const exchange = join(slot.dir, "wymiana");
  for (const directory of [session, exchange]) rmSync(directory, { recursive: true, force: true });
  for (const name of ["avd", "dom", "tmp"]) mkdirSync(join(session, name), { recursive: true });
  for (const name of ["wejscie", "wyjscie"]) mkdirSync(join(exchange, name), { recursive: true });
  prepareSessionAvd(settings, run.local.stateDir, session, profile);
  call.progress("Start emulatora");
  const labels = { form: "local", environment: "android", kind: "session", slot: String(slot.number), session: record.zadanie, profile };
  const publishPort = settings.ADB_PUBLISH_PORT > 0 ? settings.ADB_PUBLISH_PORT + slot.number - 1 : 0;
  await startEmulator(run, { name: record.kontener, labels, template: templateDir(run.local.stateDir), templateWritable: false, session, exchange, avdHome: settings.MOUNT_SESSION + "/avd", publishPort });
  call.progress("Czekam na system Android");
  await waitForSystem(run, record.kontener, settings.BOOT_TIMEOUT_S);
  await waitForLauncher(run, record.kontener);
  call.progress("Uprawnienia administratora w urządzeniu (adb root)");
  await adbdAsRoot(run, record.kontener);
  call.progress("Sieć urządzenia (Wi-Fi AndroidWifi, internet)");
  const network = await connectNetwork(run, record.kontener);
  call.progress("Narzędzia urządzenia w " + settings.DEVICE_BIN_DIR);
  const tools = await uploadDeviceTools(run, record.kontener);
  const version = await onDevice(run, record.kontener, "getprop ro.build.version.release; getprop ro.build.version.sdk; wm size");
  const rows = version.text.split("\n").map((row) => row.trim()).filter((row) => row !== "");
  record.gotowa = true;
  record.last_seen = call.context.clock.now();
  writeRecord(slot.dir, record);
  return {
    sesja: describeSession(run, record),
    start_s: Math.round((now(run) - started) / 100) / 10,
    tryb: "praca",
    profil: profile,
    gniazdo: slot.number,
    root: true,
    android: rows[0] ?? null,
    api: rows[1] ?? null,
    ekran: rows[2]?.split(":").pop()?.trim() ?? null,
    siec: network,
    narzedzia: tools.length === 0 ? null : { katalog: settings.DEVICE_BIN_DIR, programy: tools },
    adb_port: publishPort === 0 ? null : publishPort,
  };
}

async function startSession(run: AndroidRun, operation: OperationOf<"start">): Promise<Outcome> {
  const profile = deviceProfile(operation.device);
  const started = now(run);
  const own = await awaitConcurrentStart(run);
  if (own?.record?.gotowa === true && (await isRunning(run, own.record.kontener))) {
    touchRecord(run, own);
    return json({ sesja: describeSession(run, own.record), juz_trwala: true });
  }
  if (own !== undefined) await releaseSlot(run, own);
  const slot = await waitForSlot(run, slotCount(run.settings, run.local.host), operation.queueS, profile);
  try {
    return json(await bootSession(run, slot, profile, started));
  } catch (error) {
    await releaseSlot(run, slot);
    throw error;
  } finally {
    finishStart(slot);
  }
}

async function stopSession(run: AndroidRun): Promise<Outcome> {
  const own = findOwn(run.local.stateDir, run.local.call.request.vmSession);
  if (own === undefined) return json({ sesja: null });
  run.local.call.progress("Zatrzymanie emulatora i usunięcie warstw sesji");
  await releaseSlot(run, own);
  return json({ zakonczono: true, gniazdo: own.number });
}

/** Gotowa sesja tego `vm_session` z działającym kontenerem; użycie przesuwa licznik bezczynności. */
async function requireSession(run: AndroidRun): Promise<Slot> {
  const own = findOwn(run.local.stateDir, run.local.call.request.vmSession);
  if (own?.record?.gotowa !== true || !(await isRunning(run, own.record.kontener))) throw new AndroidError("brak Twojej sesji w puli android formy lokalnej — zacznij od operacji start");
  touchRecord(run, own);
  return own;
}

async function onSession(run: AndroidRun, operation: VmOperation): Promise<Outcome> {
  const slot = await requireSession(run);
  switch (operation.op) {
    case "exec":
      return execCommand(run, slot, operation);
    case "upload":
      return upload(run, slot, operation);
    case "download":
      return download(run, slot, operation);
    case "screenshot":
      return screenshot(run, slot, operation);
    case "touch":
      return touch(run, slot, operation);
    case "install":
      return install(run, slot, operation);
    case "launch":
      return launch(run, slot, operation);
    case "ui":
      return interfaceTree(run, slot);
    case "logcat":
      return logcat(run, slot, operation);
    default:
      throw new AndroidError("operacja " + operation.op + " nie należy do puli android");
  }
}

async function perform(run: AndroidRun): Promise<Outcome> {
  const operation = run.local.call.request.operation;
  switch (operation.op) {
    case "pools":
      return json({ android: await describePool(run) });
    case "status":
      return json(await describePool(run));
    case "start":
      return startSession(run, operation);
    case "stop":
      return stopSession(run);
    default:
      return onSession(run, operation);
  }
}

/** Wykonuje żądanie; błędy operacji wracają jako wynik z kodem `DANACO_VM_LOCAL_ERROR_CODE`, upływ limitu jako `timedOut` z kodem limitu. */
async function executeAndroid(local: LocalContext): Promise<VmResult> {
  const clock = local.call.context.clock;
  const started = clock.monotonicNow();
  const finish = (outcome: Outcome): VmResult => ({ ...outcome, durationMs: clock.monotonicNow() - started });
  try {
    const run: AndroidRun = { local, settings: readAndroidSettings(local.call.context.env), deadline: started + local.call.request.timeoutS * 1000 };
    mkdirSync(local.stateDir, { recursive: true });
    return finish(await perform(run));
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (error instanceof AndroidTimeout) return finish({ code: local.call.settings.numbers.TIMEOUT_CODE, stdout: "", stderr: message, timedOut: true });
    return finish({ code: settingsOf(local).ERROR_CODE, stdout: "", stderr: message, timedOut: false });
  }
}

/** Stos android formy lokalnej: emulator Androida bez okna w kontenerze, według puli android maszyn Danaco. */
const ANDROID_STACK: LocalStack = {
  environment: "android",
  requirements: (env) => {
    const settings = readAndroidSettings(env);
    return { kvm: true, cpus: settings.CPUS, memoryMb: settings.MEMORY_MB, diskGb: settings.DISK_GB, programs: [] };
  },
  execute: executeAndroid,
};

export { ANDROID_STACK, deviceProfile };
