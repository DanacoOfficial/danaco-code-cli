// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/tools/native/vm/local/android-slots.ts
// Responsibility:   Moduł android-slots.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

/**
 * Moduł: native/vm/local/android-slots — gniazda sesji oraz kolejka puli Android.
 *
 * Odpowiedzialność: moduł zarządza gniazdami sesji puli Android: wyznacza liczbę gniazd w granicach zasobów hosta,
 * zapisuje i odczytuje zapisy sesji, zajmuje i zwalnia gniazda, rozpoznaje i odzyskuje gniazda porzucone, prowadzi
 * kolejkę oczekiwania na wolne gniazdo oraz składa opisy sesji i stan puli.
 *
 * Zależności: moduł korzysta z funkcji losowych oraz operacji systemu plików i ścieżek, z obsługi urządzenia
 * Android, z konfiguracji Android, z obsługi wzorca Android, z funkcji konfiguracji lokalnej oraz z typu zasobów hosta.
 *
 * Autor: Danaco Official — Danaco Agent.
 * Wersja: 1.1.0.
 * Licencja: oprogramowanie własnościowe Danaco; wszelkie prawa zastrzeżone.
 */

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

/** Zapis sesji w katalogu gniazda; pola odpowiadają polom opisu sesji maszyny. */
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

/** Gniazdo sesji puli Android: numer gniazda, jego katalog oraz zapis sesji albo wartość pusta. */
interface Slot {
  number: number;
  dir: string;
  record: SlotRecord | null;
}

const RECORD_FILE = "session.json";
/** Zbiór identyfikatorów zapisów gniazd, których start trwa w bieżącym procesie; inny proces rozpoznaje start po żywym identyfikatorze procesu. */
const STARTING = new Set<string>();
const MILLISECONDS = 1000;
const GIGABYTE_DIGITS = 10;

/** Wyznacza katalog gniazd w katalogu stanu puli. */
function slotsRoot(stateDir: string): string {
  return join(stateDir, "slots");
}

/** Wyznacza katalog pojedynczego gniazda o danym numerze. */
function slotDir(stateDir: string, number: number): string {
  return join(slotsRoot(stateDir), String(number));
}

/** Wyznacza katalog kolejki oczekiwania w katalogu stanu puli. */
function queueRoot(stateDir: string): string {
  return join(stateDir, "queue");
}

/**
 * Wyznacza liczbę gniazd: wartość konfiguracji ograniczoną zasobami hosta, które pomieszczą tyle emulatorów równocześnie.
 *
 * @param settings Ustawienia stosu Android wskazujące liczbę gniazd oraz zasoby jednego emulatora.
 * @param host Zasoby hosta.
 * @returns Liczba gniazd dopuszczalna na hoście.
 */
function slotCount(settings: AndroidSettings, host: HostResources): number {
  const byCpu = settings.CPUS > 0 ? Math.floor(host.cpus / settings.CPUS) : settings.SLOTS;
  const byMemory = settings.MEMORY_MB > 0 ? Math.floor(host.memoryMb / settings.MEMORY_MB) : settings.SLOTS;
  return Math.max(1, Math.min(settings.SLOTS, byCpu, byMemory));
}

/**
 * Odczytuje zapis sesji z katalogu gniazda.
 *
 * @param dir Katalog gniazda.
 * @returns Zapis sesji albo wartość pusta, gdy zapis jest nieczytelny albo niepoprawny.
 */
function readRecord(dir: string): SlotRecord | null {
  try {
    const parsed: unknown = JSON.parse(readFileSync(join(dir, RECORD_FILE), "utf8"));
    return typeof parsed === "object" && parsed !== null && typeof (parsed as SlotRecord).zadanie === "string" ? (parsed as SlotRecord) : null;
  } catch {
    return null;
  }
}

/**
 * Zapisuje zapis sesji do katalogu gniazda w sposób atomowy.
 *
 * @param dir Katalog gniazda.
 * @param record Zapis sesji.
 */
function writeRecord(dir: string, record: SlotRecord): void {
  const staged = join(dir, RECORD_FILE + "." + randomUUID());
  writeFileSync(staged, JSON.stringify(record));
  renameSync(staged, join(dir, RECORD_FILE));
}

/**
 * Wylicza gniazda sesji w katalogu stanu puli wraz z ich zapisami.
 *
 * @param stateDir Katalog stanu puli.
 * @returns Lista gniazd uporządkowana według numeru.
 */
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

/**
 * Wyszukuje gniazdo z sesją wskazanego zadania.
 *
 * @param stateDir Katalog stanu puli.
 * @param vmSession Identyfikator zadania sesji.
 * @returns Gniazdo z sesją zadania albo wartość pusta.
 */
function findOwn(stateDir: string, vmSession: string): Slot | undefined {
  return listSlots(stateDir).find((slot) => slot.record?.zadanie === vmSession);
}

/**
 * Zajmuje wolne gniazdo, przenosząc katalog z zapisem sesji zmianą nazwy, tak aby gniazdo otrzymał tylko jeden proces.
 *
 * @param run Kontekst wykonania operacji Android.
 * @param count Liczba dostępnych gniazd.
 * @param profile Profil urządzenia sesji.
 * @returns Zajęte gniazdo albo wartość pusta, gdy wszystkie gniazda są zajęte.
 */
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

/**
 * Kończy sesję gniazda: usuwa kontener emulatora oraz katalog gniazda wraz z warstwami sesji i przesyłanymi plikami.
 *
 * @param run Kontekst wykonania operacji Android.
 * @param slot Gniazdo sesji.
 */
async function releaseSlot(run: AndroidRun, slot: Slot): Promise<void> {
  await removeContainers(run, [slot.record?.kontener ?? slotContainerName(settingsOf(run.local), run.local.stateDir, String(slot.number))]);
  rmSync(slot.dir, { recursive: true, force: true });
}

/**
 * Sprawdza, czy start sesji zapisanej w gnieździe trwa; dla bieżącego procesu na podstawie zbioru startów, dla innego na podstawie żywego identyfikatora procesu.
 *
 * @param record Zapis sesji.
 * @returns Wartość prawda, gdy start sesji trwa.
 */
function startInProgress(record: SlotRecord): boolean {
  if (record.gotowa) return false;
  return record.pid === process.pid ? STARTING.has(record.id) : isAlive(record.pid);
}

/**
 * Odnotowuje zakończenie startu sesji gniazda.
 *
 * @param slot Gniazdo sesji.
 */
function finishStart(slot: Slot): void {
  if (slot.record !== null) STARTING.delete(slot.record.id);
}

/**
 * Sprawdza, czy gniazdo jest porzucone: jego start został przerwany wraz z procesem albo gotowa sesja nie ma już działającego kontenera.
 *
 * @param run Kontekst wykonania operacji Android.
 * @param slot Gniazdo sesji.
 * @returns Wartość prawda, gdy gniazdo jest porzucone.
 */
async function isAbandoned(run: AndroidRun, slot: Slot): Promise<boolean> {
  const record = slot.record;
  if (record === null) return true;
  if (!record.gotowa) return !startInProgress(record);
  return !(await isRunning(run, record.kontener));
}

/**
 * Zwalnia porzucone gniazda sesji.
 *
 * @param run Kontekst wykonania operacji Android.
 */
async function reclaimAbandoned(run: AndroidRun): Promise<void> {
  for (const slot of listSlots(run.local.stateDir)) if (await isAbandoned(run, slot)) await releaseSlot(run, slot);
}

/** Wpis kolejki oczekiwania: plik wpisu, identyfikator zadania, znacznik dołączenia oraz identyfikator procesu. */
interface QueueEntry {
  file: string;
  zadanie: string;
  since: number;
  pid: number;
}

/**
 * Wylicza żywe wpisy kolejki oczekiwania w kolejności dołączenia.
 *
 * @param stateDir Katalog stanu puli.
 * @returns Lista żywych wpisów kolejki.
 */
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
 * Oczekuje w kolejce na wolne gniazdo najwyżej przez zadany czas; gniazdo zajmuje pierwszy żywy wpis kolejki, a
 * porzucone gniazda są zwalniane przy każdym przejściu.
 *
 * @param run Kontekst wykonania operacji Android.
 * @param count Liczba dostępnych gniazd.
 * @param queueS Maksymalny czas oczekiwania w sekundach.
 * @param profile Profil urządzenia sesji.
 * @returns Zajęte gniazdo sesji.
 * @throws AndroidError, gdy wszystkie gniazda pozostaną zajęte przez cały czas oczekiwania.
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

/** Przelicza czas z milisekund na pełne sekundy, nie mniej niż zero. */
function seconds(ms: number): number {
  return Math.max(0, Math.floor(ms / MILLISECONDS));
}

/**
 * Składa opis sesji w polach opisu sesji maszyny.
 *
 * @param run Kontekst wykonania operacji Android.
 * @param record Zapis sesji.
 * @param ready Znacznik gotowości sesji; domyślnie gotowość z zapisu.
 * @returns Pola opisu sesji.
 */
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

/**
 * Odnotowuje użycie sesji, przesuwając jej znacznik ostatniej aktywności.
 *
 * @param run Kontekst wykonania operacji Android.
 * @param slot Gniazdo sesji.
 */
function touchRecord(run: AndroidRun, slot: Slot): void {
  if (slot.record === null) return;
  slot.record.last_seen = run.local.call.context.clock.now();
  writeRecord(slot.dir, slot.record);
}

/**
 * Składa stan puli Android w polach operacji stanu; sesja gotowa bez działającego kontenera otrzymuje znacznik niegotowości.
 *
 * @param run Kontekst wykonania operacji Android.
 * @returns Pola stanu puli Android wraz z sesjami, kolejką i stanem wzorca.
 */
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

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
