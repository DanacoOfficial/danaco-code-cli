// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0

import { randomUUID } from "node:crypto";
import { mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { AndroidError, isRunning, pause, removeContainers, slotContainerName } from "./android-device.ts";
import type { AndroidRun } from "./android-device.ts";
import type { AndroidSettings } from "./android-settings.ts";
import { isAlive, PROFILES, templateMeta, templateReady } from "./android-template.ts";
import type { DeviceProfile } from "./android-template.ts";
import { settingsOf } from "./settings.ts";
import type { HostResources } from "./stack.ts";

/** Zapis sesji w katalogu gniazda; nazwy pól jak w opisie sesji maszyn Danaco. */
interface SlotRecord {
  zadanie: string;
  gniazdo: number;
  id: string;
  profil: DeviceProfile;
  since: number;
  last_seen: number;
  gotowa: boolean;
  pid: number;
  kontener: string;
}

interface Slot {
  number: number;
  dir: string;
  record: SlotRecord | null;
}

const RECORD_FILE = "session.json";
/** Starty sesji trwające w tym procesie (identyfikatory zapisów gniazd); inny proces rozpoznaje start po żywym `pid`. */
const STARTING = new Set<string>();
const MILLISECONDS = 1000;
const GIGABYTE_DIGITS = 10;

function slotsRoot(stateDir: string): string {
  return join(stateDir, "slots");
}

function slotDir(stateDir: string, number: number): string {
  return join(slotsRoot(stateDir), String(number));
}

function queueRoot(stateDir: string): string {
  return join(stateDir, "queue");
}

/** Liczba gniazd: ustawienie Operatora ograniczone zasobami hosta, które pomieszczą tyle emulatorów naraz. */
function slotCount(settings: AndroidSettings, host: HostResources): number {
  const byCpu = settings.CPUS > 0 ? Math.floor(host.cpus / settings.CPUS) : settings.SLOTS;
  const byMemory = settings.MEMORY_MB > 0 ? Math.floor(host.memoryMb / settings.MEMORY_MB) : settings.SLOTS;
  return Math.max(1, Math.min(settings.SLOTS, byCpu, byMemory));
}

function readRecord(dir: string): SlotRecord | null {
  try {
    const parsed: unknown = JSON.parse(readFileSync(join(dir, RECORD_FILE), "utf8"));
    return typeof parsed === "object" && parsed !== null && typeof (parsed as SlotRecord).zadanie === "string" ? (parsed as SlotRecord) : null;
  } catch {
    return null;
  }
}

function writeRecord(dir: string, record: SlotRecord): void {
  const staged = join(dir, RECORD_FILE + "." + randomUUID());
  writeFileSync(staged, JSON.stringify(record));
  renameSync(staged, join(dir, RECORD_FILE));
}

function listSlots(stateDir: string): Slot[] {
  let names: string[];
  try {
    names = readdirSync(slotsRoot(stateDir));
  } catch {
    return [];
  }
  return names
    .filter((name) => /^\d+$/.test(name))
    .map((name) => Number(name))
    .sort((left, right) => left - right)
    .map((number) => ({ number, dir: slotDir(stateDir, number), record: readRecord(slotDir(stateDir, number)) }));
}

function findOwn(stateDir: string, vmSession: string): Slot | undefined {
  return listSlots(stateDir).find((slot) => slot.record?.zadanie === vmSession);
}

/** Zajmuje gniazdo: katalog z zapisem sesji przenoszony zmianą nazwy, więc gniazdo dostaje jeden proces. */
function claimSlot(run: AndroidRun, count: number, profile: DeviceProfile): Slot | null {
  const stateDir = run.local.stateDir;
  const root = slotsRoot(stateDir);
  mkdirSync(root, { recursive: true });
  const clock = run.local.call.context.clock;
  for (let number = 1; number <= count; number += 1) {
    const record: SlotRecord = {
      zadanie: run.local.call.request.vmSession,
      gniazdo: number,
      id: randomUUID().slice(0, 8),
      profil: profile,
      since: clock.now(),
      last_seen: clock.now(),
      gotowa: false,
      pid: process.pid,
      kontener: slotContainerName(settingsOf(run.local), stateDir, String(number)),
    };
    const staged = join(root, "." + randomUUID());
    mkdirSync(staged);
    writeFileSync(join(staged, RECORD_FILE), JSON.stringify(record));
    try {
      renameSync(staged, slotDir(stateDir, number));
      STARTING.add(record.id);
      return { number, dir: slotDir(stateDir, number), record };
    } catch (error) {
      rmSync(staged, { recursive: true, force: true });
      const code = (error as NodeJS.ErrnoException).code;
      if (code !== "EEXIST" && code !== "ENOTEMPTY") throw error;
    }
  }
  return null;
}

/** Kończy sesję gniazda: kontener emulatora i katalog gniazda (warstwy sesji, przesłane i pobierane pliki). */
async function releaseSlot(run: AndroidRun, slot: Slot): Promise<void> {
  await removeContainers(run, [slot.record?.kontener ?? slotContainerName(settingsOf(run.local), run.local.stateDir, String(slot.number))]);
  rmSync(slot.dir, { recursive: true, force: true });
}

function startInProgress(record: SlotRecord): boolean {
  if (record.gotowa) return false;
  return record.pid === process.pid ? STARTING.has(record.id) : isAlive(record.pid);
}

function finishStart(slot: Slot): void {
  if (slot.record !== null) STARTING.delete(slot.record.id);
}

/** Gniazdo porzucone: start przerwany razem z procesem albo gotowa sesja, której kontener już nie działa. */
async function isAbandoned(run: AndroidRun, slot: Slot): Promise<boolean> {
  const record = slot.record;
  if (record === null) return true;
  if (!record.gotowa) return !startInProgress(record);
  return !(await isRunning(run, record.kontener));
}

async function reclaimAbandoned(run: AndroidRun): Promise<void> {
  for (const slot of listSlots(run.local.stateDir)) if (await isAbandoned(run, slot)) await releaseSlot(run, slot);
}

interface QueueEntry {
  file: string;
  zadanie: string;
  since: number;
  pid: number;
}

function queueEntries(stateDir: string): QueueEntry[] {
  let names: string[];
  try {
    names = readdirSync(queueRoot(stateDir));
  } catch {
    return [];
  }
  const entries: QueueEntry[] = [];
  for (const name of names.filter((item) => item.endsWith(".json")).sort()) {
    try {
      const parsed = JSON.parse(readFileSync(join(queueRoot(stateDir), name), "utf8")) as Omit<QueueEntry, "file">;
      if (isAlive(parsed.pid)) entries.push({ ...parsed, file: name });
    } catch {
      continue;
    }
  }
  return entries;
}

/**
 * Czeka w kolejce na wolne gniazdo najwyżej `queueS`; gniazdo zajmuje pierwszy żywy wpis kolejki, a porzucone gniazda
 * są zwalniane przy każdym przejściu.
 */
async function waitForSlot(run: AndroidRun, count: number, queueS: number, profile: DeviceProfile): Promise<Slot> {
  const stateDir = run.local.stateDir;
  const clock = run.local.call.context.clock;
  const since = clock.now();
  mkdirSync(queueRoot(stateDir), { recursive: true });
  const name = String(since).padStart(16, "0") + "-" + randomUUID().slice(0, 8) + ".json";
  writeFileSync(join(queueRoot(stateDir), name), JSON.stringify({ zadanie: run.local.call.request.vmSession, since, pid: process.pid }));
  let reported = -1;
  try {
    for (;;) {
      await reclaimAbandoned(run);
      const position = queueEntries(stateDir).findIndex((entry) => entry.file === name);
      if (position <= 0) {
        const slot = claimSlot(run, count, profile);
        if (slot !== null) return slot;
      }
      if (clock.now() - since >= queueS * MILLISECONDS) throw new AndroidError("pula android formy lokalnej jest zajęta (gniazda: " + count + "); spróbuj ponownie później albo zatrzymaj zbędną sesję");
      if (position !== reported) run.local.call.progress("Pula android formy lokalnej zajęta (gniazda: " + count + ") — miejsce w kolejce: " + (Math.max(position, 0) + 1));
      reported = position;
      await pause(run, run.settings.POLL_MS);
    }
  } finally {
    rmSync(join(queueRoot(stateDir), name), { force: true });
  }
}

function seconds(ms: number): number {
  return Math.max(0, Math.floor(ms / MILLISECONDS));
}

/** Opis sesji w polach maszyn Danaco. */
function describeSession(run: AndroidRun, record: SlotRecord, ready = record.gotowa): Record<string, unknown> {
  const now = run.local.call.context.clock.now();
  return {
    zadanie: record.zadanie,
    tryb: "praca",
    forma: "local",
    gniazdo: record.gniazdo,
    id: record.id,
    profil: record.profil,
    projekt: null,
    gotowa: ready,
    trwa_s: seconds(now - record.since),
    bezczynna_s: seconds(now - record.last_seen),
    kontener: record.kontener,
  };
}

/** Odnotowuje użycie sesji (pole `bezczynna_s`). */
function touchRecord(run: AndroidRun, slot: Slot): void {
  if (slot.record === null) return;
  slot.record.last_seen = run.local.call.context.clock.now();
  writeRecord(slot.dir, slot.record);
}

/** Stan puli w polach operacji `stan` maszyn Danaco; sesja gotowa bez działającego kontenera ma `gotowa: false`. */
async function describePool(run: AndroidRun): Promise<Record<string, unknown>> {
  const stateDir = run.local.stateDir;
  const now = run.local.call.context.clock.now();
  const sessions: Record<string, unknown>[] = [];
  const machines: Record<string, string> = {};
  for (const slot of listSlots(stateDir)) {
    if (slot.record === null) continue;
    const running = await isRunning(run, slot.record.kontener);
    machines[String(slot.number)] = running ? "działa" : "zatrzymana";
    sessions.push(describeSession(run, slot.record, slot.record.gotowa && running));
  }
  const meta = templateMeta(stateDir);
  const kept = Object.fromEntries(Object.entries(meta).filter(([key]) => ["zbudowany", "android", "emulator", "obraz_systemu"].includes(key)));
  return {
    strefa: "android",
    forma: "local",
    katalog: stateDir,
    wolne_gb: Math.round(run.local.host.diskFreeGb * GIGABYTE_DIGITS) / GIGABYTE_DIGITS,
    gniazda: slotCount(run.settings, run.local.host),
    profile: [...PROFILES],
    sesje: sessions,
    sesja: sessions[0] ?? null,
    kolejka: queueEntries(stateDir).map((entry) => ({ zadanie: entry.zadanie, czeka_s: seconds(now - entry.since) })),
    wzorzec: { jest: templateReady(stateDir), ...kept },
    obraz: run.settings.IMAGE,
    maszyny: machines,
  };
}

export { slotCount, writeRecord, findOwn, releaseSlot, startInProgress, finishStart, waitForSlot, describeSession, touchRecord, describePool };
export type { Slot };
