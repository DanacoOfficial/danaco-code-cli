// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/tools/native/vm/local/machine.ts
// Responsibility:   Moduł machine.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0
// License:          see the LICENSE file or https://www.danaco-group.pl

/**
 * Moduł: native/vm/local/machine — cykl życia maszyn, gniazda sesji oraz blokada wzorca puli lokalnej.
 *
 * Odpowiedzialność: moduł zarządza cyklem życia maszyn puli lokalnej: zajmuje i zwalnia gniazda sesji, rozpoznaje
 * i odzyskuje sesje utracone, zakłada blokadę budowy wzorca, uruchamia jednorazowe kontenery, startuje i zatrzymuje
 * maszyny, odczytuje i zapisuje stan sesji oraz składa opisy sesji i puli.
 *
 * Zależności: moduł korzysta z operacji systemu plików, informacji o koncie i ścieżek, z typu wyniku procesu, z typu
 * wyniku maszyny, z obsługi kontenerów, pomiaru hosta, uruchomienia oraz z funkcji konfiguracji lokalnej i typu kontekstu puli.
 *
 * Autor: Danaco Official — Danaco Agent.
 * Wersja: 1.1.0.
 * Licencja: oprogramowanie własnościowe Danaco; wszelkie prawa zastrzeżone.
 */

import { closeSync, existsSync, mkdirSync, openSync, readdirSync, readFileSync, rmSync, writeFileSync, writeSync } from "node:fs";
import { userInfo } from "node:os";
import { join } from "node:path";
import type { SpawnOutcome } from "../../core/index.ts";
import type { VmResult } from "../backend.ts";
import { containerName, containerRunning, identityOf, labelArguments, labelMap, labelOf, listContainers, publishArguments, publishedPort, removeContainer } from "./containers.ts";
import type { ContainerRecord, Identity } from "./containers.ts";
import { diskSpace } from "./host.ts";
import { hostIdentity, runChecked, StackError } from "./runtime.ts";
import { argumentsOf, settingsOf, signalOf, STATE_MODE } from "./settings.ts";
import type { LocalContext } from "./stack.ts";

const SESSIONS_DIRECTORY = "sessions";
const SESSION_FILE = "session.json";
const TEMPLATE_META = "WZORZEC.json";
const SLOTS_DIRECTORY = "slots";
const SLOT_HOLDER = "sesja";
const TEMPLATE_LOCK = "template.lock";

/**
 * To opis wzorca zapisany po jego budowie. Pole `zbudowany` niesie znacznik budowy, `system` nazwę systemu bazowego,
 * `zrodlo` źródło obrazu, a `klucz` identyfikator klucza SSH hosta wpisanego do wzorca.
 */
interface TemplateMeta {
  zbudowany?: string;
  system?: string;
  zrodlo?: string;
  klucz?: string;
}

/**
 * To opis jednorazowego kontenera bez dostępu do sieci. Bez uprawnień administratora procesy działają na koncie, pod
 * którym pliki tworzone w katalogach hosta należą do konta bieżącego. Pola wskazują obraz, punkt wejścia, argumenty,
 * montowania, opis operacji, znacznik uprawnień administratora, limit czasu oraz sygnał przerwania.
 */
interface HelperRun {
  image: string;
  entrypoint: string;
  args: readonly string[];
  mounts: readonly (readonly [string, string, boolean])[];
  what: string;
  root?: boolean;
  timeoutMs?: number;
  signal?: AbortSignal;
}

/**
 * To stan sesji maszyny zapisany w jej katalogu. Pola niosą nazwę, identyfikator zadania, numer gniazda, porty hosta,
 * znaczniki czasu i gotowości; pole `lost` zawiera przyczynę zwolnienia gniazda sesji, której kontener przestał działać.
 */
interface SessionFile {
  name: string;
  session?: string;
  slot: number;
  ports: Record<string, number>;
  startedAt: number;
  seenAt: number;
  ready: boolean;
  lost?: string;
}

/** To umiejscowienie sesji maszyny: tożsamość, nazwa kontenera oraz katalog sesji. */
interface SessionPlace {
  identity: Identity;
  name: string;
  dir: string;
}

/** To aktywna sesja maszyny: jej umiejscowienie oraz zapis stanu sesji. */
interface ActiveSession {
  place: SessionPlace;
  file: SessionFile;
}

/**
 * To plan startu stosu. Pola wskazują obraz, publikowane porty, porty do rozwiązania oraz procedury przygotowania
 * katalogu sesji, złożenia argumentów kontenera i potwierdzenia gotowości maszyny.
 */
interface StartPlan {
  image: string;
  ports: readonly string[];
  resolve: readonly string[];
  prepare(place: SessionPlace): Promise<void>;
  runArguments(place: SessionPlace): string[];
  ready(place: SessionPlace, file: SessionFile): Promise<Record<string, unknown>>;
}

/**
 * To opcje oczekiwania. Pola wskazują limit czasu, odstęp sprawdzeń, warunek gotowości, opcjonalny warunek działania
 * maszyny, komunikat zatrzymania oraz funkcję odnotowującą upływ czasu.
 */
interface WaitOptions {
  timeoutMs: number;
  intervalMs: number;
  check(): Promise<boolean>;
  alive?(): Promise<boolean>;
  stoppedText?: string;
  tick?(elapsedMs: number): void;
}

/**
 * Odczytuje opis wzorca z katalogu wzorca.
 *
 * @param dir Katalog wzorca.
 * @returns Opis wzorca albo wartość pusta, gdy opis jest nieczytelny.
 */
function readTemplateMeta(dir: string): TemplateMeta | undefined {
  try {
    return JSON.parse(readFileSync(join(dir, TEMPLATE_META), "utf8")) as TemplateMeta;
  } catch {
    return undefined;
  }
}

/**
 * Uruchamia jednorazowy kontener bez dostępu do sieci z zadanymi montowaniami i argumentami.
 *
 * @param local Kontekst puli lokalnej.
 * @param helper Opis jednorazowego kontenera.
 * @returns Wynik uruchomienia kontenera.
 * @throws StackError, gdy uruchomienie kontenera nie powiedzie się.
 */
function runHelper(local: LocalContext, helper: HelperRun): Promise<SpawnOutcome> {
  const volumes = helper.mounts.flatMap(([host, container, readOnly]) => ["-v", host + ":" + container + (readOnly ? ":ro" : "")]);
  const account = helper.root === true ? [] : ["--user", hostIdentity(local.runtime, settingsOf(local))];
  const command = ["run", "--rm", "--network", "none", ...account, ...volumes, "--entrypoint", helper.entrypoint, helper.image, ...helper.args];
  return runChecked(local.runtime, settingsOf(local), helper.what, command, { ...(helper.timeoutMs === undefined ? {} : { timeoutMs: helper.timeoutMs }), ...(helper.signal === undefined ? {} : { signal: helper.signal }) });
}

/**
 * Składa wynik powodzenia operacji, zapisując wartość jako dokument JSON w strumieniu wyniku.
 *
 * @param value Wartość serializowana do dokumentu JSON.
 * @returns Wynik powodzenia operacji.
 */
function jsonResult(value: unknown): VmResult {
  return { code: 0, stdout: JSON.stringify(value), stderr: "", timedOut: false, durationMs: 0 };
}

/** Zwraca bieżący znacznik czasu z zegara kontekstu. */
function now(local: LocalContext): number {
  return local.call.context.clock.now();
}

/**
 * Wyznacza umiejscowienie sesji dla bieżącego żądania.
 *
 * @param local Kontekst puli lokalnej.
 * @returns Umiejscowienie sesji.
 */
function placeOf(local: LocalContext): SessionPlace {
  const identity = identityOf(local.call.request);
  const name = containerName(settingsOf(local), identity, local.stateDir);
  return { identity, name, dir: join(local.stateDir, SESSIONS_DIRECTORY, name) };
}

/**
 * Odczytuje stan sesji z katalogu sesji.
 *
 * @param dir Katalog sesji.
 * @returns Stan sesji albo wartość pusta, gdy stan jest nieczytelny albo niepoprawny.
 */
function readSessionFile(dir: string): SessionFile | undefined {
  try {
    const data = JSON.parse(readFileSync(join(dir, SESSION_FILE), "utf8")) as SessionFile;
    return typeof data.slot === "number" && typeof data.ready === "boolean" ? data : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Zapisuje stan sesji do katalogu sesji.
 *
 * @param dir Katalog sesji.
 * @param file Stan sesji.
 */
function writeSessionFile(dir: string, file: SessionFile): void {
  writeFileSync(join(dir, SESSION_FILE), JSON.stringify(file));
}

/**
 * Oczekuje zadaną liczbę milisekund, odmierzając czas zegarem kontekstu; przerwanie operacji kończy oczekiwanie błędem.
 *
 * @param local Kontekst puli lokalnej.
 * @param ms Czas oczekiwania w milisekundach.
 * @throws StackError, gdy operacja zostanie przerwana.
 */
function pause(local: LocalContext, ms: number): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signalOf(local).aborted) {
      reject(new StackError("operacja przerwana"));
      return;
    }
    const onAbort = (): void => {
      cancel();
      reject(new StackError("operacja przerwana"));
    };
    const cancel = local.call.context.clock.setTimeout(() => {
      signalOf(local).removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    signalOf(local).addEventListener("abort", onAbort, { once: true });
  });
}

/**
 * Powtarza warunek gotowości w zadanych odstępach do upływu limitu czasu; warunek działania maszyny zwracający fałsz
 * kończy oczekiwanie błędem.
 *
 * @param local Kontekst puli lokalnej.
 * @param options Opcje oczekiwania.
 * @returns Wartość prawda, gdy warunek gotowości został spełniony; fałsz po upływie limitu czasu.
 * @throws StackError, gdy maszyna przestanie działać podczas oczekiwania.
 */
async function waitUntil(local: LocalContext, options: WaitOptions): Promise<boolean> {
  const clock = local.call.context.clock;
  const start = clock.monotonicNow();
  for (;;) {
    if (await options.check()) return true;
    const elapsed = clock.monotonicNow() - start;
    if (elapsed >= options.timeoutMs) return false;
    if (options.alive !== undefined && !(await options.alive())) throw new StackError(options.stoppedText ?? "maszyna zakończyła pracę");
    options.tick?.(elapsed);
    await pause(local, Math.min(options.intervalMs, options.timeoutMs - elapsed));
  }
}

/**
 * Wybiera z opisów kontenerów te, które odpowiadają sesjom maszyn.
 *
 * @param local Kontekst puli lokalnej.
 * @param records Opisy kontenerów.
 * @returns Opisy kontenerów sesji.
 */
function sessionRecords(local: LocalContext, records: readonly ContainerRecord[]): ContainerRecord[] {
  return records.filter((record) => labelOf(settingsOf(local), record, "kind") === "session");
}

/** Odczytuje numer gniazda z opisu kontenera sesji. */
function slotOf(local: LocalContext, record: ContainerRecord): number {
  return Number(labelOf(settingsOf(local), record, "slot")) || 0;
}

/** Wyprowadza kod błędu systemowego z wartości wyjątku albo ciąg pusty. */
function errorCode(error: unknown): string {
  return error instanceof Error && "code" in error ? String(error.code) : "";
}

/** Odczytuje nazwę sesji zajmującej gniazdo z pliku rezerwacji katalogu gniazda. */
function slotHolder(directory: string): string {
  try {
    return readFileSync(join(directory, SLOT_HOLDER), "utf8");
  } catch {
    return "";
  }
}

/**
 * Rezerwuje gniazdo przez atomowe utworzenie katalogu gniazda oraz zapis nazwy sesji w pliku rezerwacji.
 *
 * @param directory Katalog gniazda.
 * @param name Nazwa sesji zajmującej gniazdo.
 * @returns Wartość prawda, gdy gniazdo zostało zarezerwowane; fałsz, gdy było już zajęte.
 */
function reserve(directory: string, name: string): boolean {
  try {
    mkdirSync(directory, { mode: STATE_MODE });
  } catch (error) {
    if (errorCode(error) === "EEXIST") return false;
    throw error;
  }
  writeFileSync(join(directory, SLOT_HOLDER), name);
  return true;
}

/**
 * Zajmuje atomowo najniższe wolne gniazdo w zakresie liczby gniazd, również gdy kilka startów biegnie równolegle;
 * zwraca wartość pustą, gdy brak wolnego gniazda. Rezerwacja sesji bez działającego kontenera i bez katalogu sesji
 * albo sesji utraconej jest zwalniana.
 *
 * @param local Kontekst puli lokalnej.
 * @param records Opisy kontenerów puli.
 * @param place Umiejscowienie sesji ubiegającej się o gniazdo.
 * @returns Numer zajętego gniazda albo wartość pusta, gdy brak wolnego gniazda.
 */
function claimSlot(local: LocalContext, records: readonly ContainerRecord[], place: SessionPlace): number | null {
  const root = join(local.stateDir, SLOTS_DIRECTORY);
  mkdirSync(root, { recursive: true, mode: STATE_MODE });
  const running = sessionRecords(local, records).filter((record) => record.running && record.name !== place.name);
  const used = new Set(running.map((record) => slotOf(local, record)));
  for (let slot = 1; slot <= Math.max(settingsOf(local).SLOTS, 1); slot += 1) {
    if (used.has(slot)) continue;
    const directory = join(root, String(slot));
    if (reserve(directory, place.name)) return slot;
    const holder = slotHolder(directory);
    const holderDir = join(local.stateDir, SESSIONS_DIRECTORY, holder);
    const abandoned = holder !== "" && !running.some((record) => record.name === holder) && (!existsSync(holderDir) || readSessionFile(holderDir)?.lost !== undefined);
    if (holder !== place.name && !abandoned) continue;
    rmSync(directory, { recursive: true, force: true });
    if (reserve(directory, place.name)) return slot;
  }
  return null;
}

/**
 * Rozpoznaje przyczynę utraty maszyny gotowej sesji na podstawie wykazu oraz świeżego sprawdzenia kontenera; ciąg
 * pusty oznacza, że kontener działa.
 *
 * @param local Kontekst puli lokalnej.
 * @param records Opisy kontenerów puli.
 * @param name Nazwa kontenera sesji.
 * @returns Przyczyna utraty maszyny albo ciąg pusty, gdy kontener działa.
 */
async function lostReason(local: LocalContext, records: readonly ContainerRecord[], name: string): Promise<string> {
  if (records.some((record) => record.name === name && record.running) || (await containerRunning(local, name))) return "";
  return records.some((record) => record.name === name) ? "kontener zatrzymany" : "kontener usunięty";
}

/**
 * Zapisuje stan sesji utraconej; katalog usunięty w międzyczasie przez zatrzymanie albo ponowny start tej sesji daje fałsz.
 *
 * @param dir Katalog sesji.
 * @param file Stan sesji z oznaczeniem utraty.
 * @returns Wartość prawda, gdy stan został zapisany; fałsz, gdy katalog sesji nie istnieje.
 */
function markLost(dir: string, file: SessionFile): boolean {
  try {
    writeSessionFile(dir, file);
    return true;
  } catch (error) {
    if (errorCode(error) === "ENOENT") return false;
    throw error;
  }
}

/**
 * Zwalnia gniazda gotowych sesji, których kontener przestał działać, choć katalog sesji pozostał; bez tego gniazdo
 * czekałoby na zatrzymanie albo ponowny start tej sesji. Sesja otrzymuje w swoim stanie przyczynę utraty. Zwraca
 * komunikaty o zwolnieniach.
 *
 * @param local Kontekst puli lokalnej.
 * @param records Opisy kontenerów puli.
 * @returns Lista komunikatów o zwolnionych gniazdach.
 */
async function releaseLostSlots(local: LocalContext, records: readonly ContainerRecord[]): Promise<string[]> {
  const root = join(local.stateDir, SLOTS_DIRECTORY);
  const notes: string[] = [];
  for (const slot of existsSync(root) ? readdirSync(root).sort((left, right) => Number(left) - Number(right)) : []) {
    const holder = slotHolder(join(root, slot));
    const dir = join(local.stateDir, SESSIONS_DIRECTORY, holder);
    const file = holder === "" ? undefined : readSessionFile(dir);
    if (file?.ready !== true) continue;
    const reason = await lostReason(local, records, holder);
    // Podczas sprawdzania kontenera inny proces mógł zwolnić gniazdo albo uruchomić tę sesję od nowa; wtedy zapis zostaje.
    const unchanged = slotHolder(join(root, slot)) === holder && readSessionFile(dir)?.startedAt === file.startedAt;
    if (reason === "" || !unchanged || !markLost(dir, { ...file, ready: false, lost: reason })) continue;
    rmSync(join(root, slot), { recursive: true, force: true });
    notes.push("gniazdo " + slot + " zwolnione: maszyna sesji " + (file.session ?? holder) + " nie działa (" + reason + "); katalog sesji zostaje do Stop albo ponownego Start tej sesji");
  }
  return notes;
}

/**
 * Zwalnia wszystkie gniazda zarezerwowane przez sesję o podanej nazwie.
 *
 * @param local Kontekst puli lokalnej.
 * @param name Nazwa sesji.
 */
function releaseSlots(local: LocalContext, name: string): void {
  const root = join(local.stateDir, SLOTS_DIRECTORY);
  if (!existsSync(root)) return;
  for (const slot of readdirSync(root)) if (slotHolder(join(root, slot)) === name) rmSync(join(root, slot), { recursive: true, force: true });
}

/**
 * Odczytuje numer procesu z pliku blokady; blokada usunięta w międzyczasie albo nieczytelna daje zero.
 *
 * @param path Ścieżka pliku blokady.
 * @returns Numer procesu posiadającego blokadę albo zero.
 */
function lockHolder(path: string): number {
  try {
    return Number(readFileSync(path, "utf8").trim());
  } catch {
    return 0;
  }
}

/**
 * Sprawdza, czy proces o podanym numerze działa.
 *
 * @param pid Numer procesu.
 * @returns Wartość prawda, gdy proces działa.
 */
function processAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return errorCode(error) === "EPERM";
  }
}

/**
 * Zakłada blokadę budowy wzorca plikiem blokady z numerem procesu, tworzonym wyłącznie; blokadę procesu, który już
 * nie działa, przejmuje następna budowa. Zwraca funkcję zdejmującą blokadę.
 *
 * @param local Kontekst puli lokalnej.
 * @returns Funkcja zdejmująca blokadę budowy wzorca.
 * @throws StackError, gdy wzorzec jest właśnie budowany przez inną sesję.
 */
function lockTemplate(local: LocalContext): () => void {
  const path = join(local.stateDir, TEMPLATE_LOCK);
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const descriptor = openSync(path, "wx", 0o600);
      writeSync(descriptor, String(process.pid));
      closeSync(descriptor);
      return () => rmSync(path, { force: true });
    } catch (error) {
      if (errorCode(error) !== "EEXIST") throw error;
      if (processAlive(lockHolder(path))) break;
      rmSync(path, { force: true });
    }
  }
  throw new StackError("wzorzec " + local.call.request.environment + " jest właśnie budowany przez inną sesję; ponów start po zakończeniu budowy");
}

/**
 * Składa opis sesji w kształcie protokołu puli.
 *
 * @param local Kontekst puli lokalnej.
 * @param record Opis kontenera sesji.
 * @returns Pola opisu sesji.
 */
function sessionDescription(local: LocalContext, record: ContainerRecord): Record<string, unknown> {
  const file = readSessionFile(join(local.stateDir, SESSIONS_DIRECTORY, record.name));
  const started = Number(labelOf(settingsOf(local), record, "started")) || record.startedAt;
  const moment = now(local);
  return {
    konto: labelOf(settingsOf(local), record, "account"),
    zadanie: labelOf(settingsOf(local), record, "session"),
    rola: "local",
    tryb: "praca",
    gniazdo: slotOf(local, record),
    id: record.name,
    profil: labelOf(settingsOf(local), record, "profile") || null,
    projekt: null,
    gotowa: record.running && file?.ready === true,
    trwa_s: Math.max(Math.floor((moment - started) / 1000), 0),
    bezczynna_s: Math.max(Math.floor((moment - (file?.seenAt ?? started)) / 1000), 0),
    operacji_w_toku: 0,
  };
}

/**
 * Sprawdza, czy sesja jest utracona, czyli jej gniazdo zostało zwolnione albo kontener gotowej sesji nie działa;
 * sesja utracona nie zajmuje gniazda puli.
 *
 * @param local Kontekst puli lokalnej.
 * @param record Opis kontenera sesji.
 * @returns Wartość prawda, gdy sesja jest utracona.
 */
function isLost(local: LocalContext, record: ContainerRecord): boolean {
  const file = readSessionFile(join(local.stateDir, SESSIONS_DIRECTORY, record.name));
  return file?.lost !== undefined || (!record.running && file?.ready === true);
}

/**
 * Składa opis puli w kształcie odpowiedzi stanu: gniazda, sesje odczytane z etykiet kontenerów z pominięciem sesji
 * utraconych oraz miejsce w katalogu stanu.
 *
 * @param local Kontekst puli lokalnej.
 * @param pool Identyfikator puli.
 * @param records Opisy kontenerów puli.
 * @param extra Dodatkowe pola dołączane do opisu; domyślnie brak.
 * @returns Pola opisu puli.
 */
function poolDescription(local: LocalContext, pool: string, records: readonly ContainerRecord[], extra: Record<string, unknown> = {}): Record<string, unknown> {
  const sessions = sessionRecords(local, records)
    .filter((record) => !isLost(local, record))
    .sort((left, right) => slotOf(local, left) - slotOf(local, right));
  const described = sessions.map((record) => sessionDescription(local, record));
  const space = diskSpace(local.stateDir);
  return {
    strefa: pool,
    forma: "local",
    katalog: local.stateDir,
    wolumen_gb: space.totalGb,
    wolne_gb: space.freeGb,
    gniazda: Math.max(settingsOf(local).SLOTS, 1),
    profile: [],
    sesje: described,
    sesja: described[0] ?? null,
    kolejka: [],
    maszyny: Object.fromEntries(sessions.map((record) => [String(slotOf(local, record)), record.running ? "działa" : "zatrzymana"])),
    ...extra,
  };
}

/**
 * Składa wynik operacji stanu albo wykazu pul po zwolnieniu gniazd sesji utraconych; komunikaty o zwolnieniach trafiają
 * do strumienia błędu.
 *
 * @param local Kontekst puli lokalnej.
 * @param extra Dodatkowe pola dołączane do opisu puli.
 * @returns Wynik operacji stanu albo wykazu pul.
 */
async function poolResult(local: LocalContext, extra: Record<string, unknown>): Promise<VmResult> {
  const pool = local.call.request.environment;
  const records = await listContainers(local, pool);
  const notes = await releaseLostSlots(local, records);
  const state = poolDescription(local, pool, records, extra);
  return { ...jsonResult(local.call.request.operation.op === "pools" ? { [pool]: state } : state), stderr: notes.join("\n") };
}

/**
 * Usuwa katalog; pliki zapisane w kontenerze przez inne konto usuwa jednorazowy kontener z poleceniem czyszczenia.
 *
 * @param local Kontekst puli lokalnej.
 * @param dir Katalog do usunięcia.
 * @param image Nazwa obrazu kontenera czyszczącego.
 */
async function purgeDirectory(local: LocalContext, dir: string, image: string): Promise<void> {
  try {
    rmSync(dir, { recursive: true, force: true });
    return;
  } catch (error) {
    if (!(error instanceof Error && "code" in error && ["EACCES", "EPERM", "ENOTEMPTY"].includes(String(error.code)))) throw error;
  }
  const settings = settingsOf(local);
  const [entrypoint = "", ...args] = argumentsOf(settings.PURGE_COMMAND, { mount: settings.HELPER_MOUNT });
  await runHelper(local, { image, entrypoint, args, mounts: [[dir, settings.HELPER_MOUNT, false]], what: "usunięcie plików " + dir, root: true, signal: new AbortController().signal });
  rmSync(dir, { recursive: true, force: true });
}

/**
 * Oddaje kontu bieżącemu pliki zapisane w kontenerze przez konto administratora.
 *
 * @param local Kontekst puli lokalnej.
 * @param dir Katalog, którego pliki są przejmowane.
 * @param image Nazwa obrazu kontenera przejmującego pliki.
 */
async function reclaimDirectory(local: LocalContext, dir: string, image: string): Promise<void> {
  const settings = settingsOf(local);
  const [entrypoint = "", ...args] = argumentsOf(settings.CHOWN_COMMAND, { id: hostIdentity(local.runtime, settings), mount: settings.HELPER_MOUNT });
  await runHelper(local, { image, entrypoint, args, mounts: [[dir, settings.HELPER_MOUNT, false]], what: "przejęcie plików " + dir, root: true });
}

/**
 * Wyznacza gotową sesję bieżącego zadania i przesuwa jej znacznik ostatniego użycia.
 *
 * @param local Kontekst puli lokalnej.
 * @returns Aktywna sesja maszyny.
 * @throws StackError, gdy sesja została utracona albo nie jest gotowa.
 */
function activeSession(local: LocalContext): ActiveSession {
  const place = placeOf(local);
  const file = readSessionFile(place.dir);
  if (file?.lost !== undefined) throw new StackError("maszyna sesji " + place.identity.vmSession + " nie działa (" + file.lost + "), gniazdo zwolnione — zakończ sesję (Stop) albo zacznij od nowa (Start)");
  if (file === undefined || !file.ready) throw new StackError("brak Twojej sesji w strefie " + local.call.request.environment + " — zacznij od operacji start");
  file.seenAt = now(local);
  writeSessionFile(place.dir, file);
  return { place, file };
}

/**
 * Wyznacza port hosta sesji odpowiadający portowi kontenera zapisanemu przy starcie.
 *
 * @param active Aktywna sesja maszyny.
 * @param port Port kontenera.
 * @returns Port hosta publikujący port kontenera.
 * @throws StackError, gdy sesja nie publikuje portu.
 */
function sessionPort(active: ActiveSession, port: string): number {
  const value = active.file.ports[port];
  if (value === undefined) throw new StackError("sesja " + active.place.name + " nie publikuje portu " + port);
  return value;
}

/**
 * Kończy sesję: usuwa kontener, czyści katalog sesji oraz zwalnia jej gniazda.
 *
 * @param local Kontekst puli lokalnej.
 * @param place Umiejscowienie sesji.
 * @param image Nazwa obrazu kontenera czyszczącego.
 */
async function discard(local: LocalContext, place: SessionPlace, image: string): Promise<void> {
  const cleanup = new AbortController().signal;
  await removeContainer(local, place.name, cleanup);
  await purgeDirectory(local, place.dir, image);
  releaseSlots(local, place.name);
}

/**
 * Wspólny start maszyny: sesja trwająca wraca bez zmian, nowa otrzymuje wolne gniazdo, kontener z etykietami oraz
 * porty efemeryczne hosta.
 *
 * @param local Kontekst puli lokalnej.
 * @param plan Plan startu stosu.
 * @returns Wynik operacji startu maszyny.
 * @throws StackError, gdy brak wolnego gniazda albo start maszyny nie powiedzie się.
 */
async function startMachine(local: LocalContext, plan: StartPlan): Promise<VmResult> {
  const settings = settingsOf(local);
  const place = placeOf(local);
  const records = await listContainers(local, place.identity.environment);
  const own = records.find((record) => record.name === place.name);
  if (own?.running === true && readSessionFile(place.dir)?.ready === true) return jsonResult({ sesja: sessionDescription(local, own), juz_trwala: true });
  if (own !== undefined || existsSync(place.dir)) await discard(local, place, plan.image);
  const notes = await releaseLostSlots(local, records);
  mkdirSync(place.dir, { recursive: true, mode: STATE_MODE });
  const slot = claimSlot(local, records, place);
  if (slot === null) {
    rmSync(place.dir, { recursive: true, force: true });
    const busy = sessionRecords(local, records).filter((record) => record.running).map((record) => labelOf(settings, record, "session"));
    throw new StackError("brak wolnego gniazda puli " + place.identity.environment + " na tym hoście (zajęte " + Math.max(settings.SLOTS, 1) + "/" + Math.max(settings.SLOTS, 1) + (busy.length === 0 ? "" : ": " + busy.join(", ")) + ")");
  }
  const startedAt = now(local);
  try {
    await plan.prepare(place);
    const labels = labelMap(settings, {
      form: "local", environment: place.identity.environment, session: place.identity.vmSession, profile: place.identity.profile, slot: String(slot),
      started: String(startedAt), account: userInfo().username, kind: "session", state: place.dir, root: local.stateDir,
    });
    await runChecked(local.runtime, settings, "start maszyny", ["run", "-d", "--name", place.name, ...labelArguments(labels), ...publishArguments(settings, plan.ports), ...plan.runArguments(place)]);
    const ports: Record<string, number> = {};
    for (const port of plan.resolve) ports[port] = await publishedPort(local, place.name, port);
    const file: SessionFile = { name: place.name, session: place.identity.vmSession, slot, ports, startedAt, seenAt: startedAt, ready: false };
    writeSessionFile(place.dir, file);
    const fields = await plan.ready(place, file);
    writeSessionFile(place.dir, { ...file, ready: true, seenAt: now(local) });
    return { ...jsonResult({ sesja: sessionDescription(local, { name: place.name, labels, running: true, startedAt }), ...fields }), stderr: notes.join("\n") };
  } catch (error) {
    await discard(local, place, plan.image).catch(() => undefined);
    throw error;
  }
}

/**
 * Kończy sesję maszyny: usuwa kontener oraz katalog sesji; brak sesji daje wynik bez sesji.
 *
 * @param local Kontekst puli lokalnej.
 * @param image Nazwa obrazu kontenera czyszczącego.
 * @returns Wynik operacji zatrzymania maszyny.
 */
async function stopMachine(local: LocalContext, image: string): Promise<VmResult> {
  const place = placeOf(local);
  const records = await listContainers(local, place.identity.environment);
  const own = records.find((record) => record.name === place.name);
  const file = readSessionFile(place.dir);
  if (own === undefined && !existsSync(place.dir)) return jsonResult({ sesja: null });
  local.call.progress("Zatrzymanie maszyny i usunięcie warstwy sesji");
  await discard(local, place, image);
  return jsonResult({ zakonczono: true, gniazdo: (own === undefined ? 0 : slotOf(local, own)) || (file?.slot ?? 0) });
}

export {
  SESSIONS_DIRECTORY, SESSION_FILE, TEMPLATE_META, readTemplateMeta, runHelper, reclaimDirectory, jsonResult, placeOf, readSessionFile, writeSessionFile, pause, waitUntil, sessionRecords, claimSlot, releaseLostSlots, lockTemplate, sessionDescription, poolDescription,
  poolResult, purgeDirectory, activeSession, sessionPort, startMachine, stopMachine,
};
export type { TemplateMeta, HelperRun, SessionFile, SessionPlace, ActiveSession, StartPlan, WaitOptions };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
