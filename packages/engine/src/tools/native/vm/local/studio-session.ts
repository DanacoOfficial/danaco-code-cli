// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/tools/native/vm/local/studio-session.ts
// Responsibility:   Moduł studio-session.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

/**
 * Moduł: native/vm/local/studio-session — sesje sandboxa projektowego puli lokalnej.
 *
 * Odpowiedzialność: moduł zarządza sesjami sandboxa projektowego: wyznacza nazwy i klucze sesji, odczytuje i zapisuje
 * wpisy sesji, wylicza stan kontenerów, wybiera wolne gniazdo rodzaju, uruchamia i zatrzymuje sesję, składa opisy sesji,
 * stanu rodzaju i startu oraz opisuje podgląd.
 *
 * Zależności: moduł korzysta z funkcji losowych oraz operacji systemu plików, informacji o koncie i ścieżek, z wykazu
 * profili, z typu operacji, z obsługi obrazu i kontenerów sandboxa, z funkcji konfiguracji lokalnej, z podstawy operacji
 * sandboxa oraz z konfiguracji sandboxa.
 *
 * Autor: Danaco Official — Danaco Agent.
 * Wersja: 1.1.0.
 * Licencja: oprogramowanie własnościowe Danaco; wszelkie prawa zastrzeżone.
 */

import { randomBytes } from "node:crypto";
import { readdirSync, realpathSync, statSync } from "node:fs";
import { userInfo } from "node:os";
import { join } from "node:path";
import { STUDIO_PROFILES } from "../names.ts";
import type { OperationOf } from "../requests.ts";
import { imageTag, ensureImage } from "./studio-image.ts";
import { removeContainer as removeLocalContainer, shortHash, slug } from "./containers.ts";
import { filled, settingsOf } from "./settings.ts";
import { snapshotFields, snapshotOperation, snapshotRepository } from "./snapshot.ts";
import type { ContainerBackend } from "./snapshot.ts";
import { checked, discard, ensureDirectory, mountSpec, processText, readJson, runtime, StudioError, userArguments, writeJson, writeText } from "./studio-host.ts";
import type { StudioRun } from "./studio-host.ts";
import { dimensions, kindOfProfile, pairs, STUDIO, studioKinds, toolCommand, words } from "./studio-settings.ts";
import type { StudioKind } from "./studio-settings.ts";

/** Porty hosta sesji: port ekranu zdalnego oraz port podglądu. */
interface Ports {
  vnc: number;
  podglad: number;
}

/**
 * Wpis sesji na hoście zapisany w pliku sesji o prawach ograniczonych do konta i grupy pliku, ponieważ zawiera hasło
 * ekranu zdalnego; pole profilu niesie nazwę publiczną.
 */
interface SessionRecord {
  zadanie: string;
  rodzaj: string;
  profil: string;
  projekt: string;
  kontener: string;
  obraz: string;
  gniazdo: number;
  haslo: string;
  porty: Ports | null;
  od: number;
  ostatnio: number;
}

/** Sesja sandboxa projektowego: klucz, katalog oraz wpis sesji. */
interface Session {
  key: string;
  dir: string;
  record: SessionRecord;
}

const RECORD_FILE = "sesja.json";

/**
 * Odwzorowuje nazwę profilu publicznego na nazwę profilu w odpowiedzi.
 *
 * @param profile Nazwa profilu publicznego.
 * @returns Nazwa profilu w odpowiedzi.
 */
function brokerProfile(profile: string): string {
  return STUDIO_PROFILES[profile] ?? profile;
}

/** Wyznacza nazwę puli sandboxa projektowego dla rodzaju. */
function poolName(kind: string): string {
  return "design-studio-" + kind;
}

/** Wyznacza katalog sesji sandboxa projektowego. */
function sessionsDirectory(run: StudioRun): string {
  return ensureDirectory(join(run.root, "sessions"));
}

/**
 * Wyznacza klucz sesji z rodzaju oraz identyfikatora zadania.
 *
 * @param run Kontekst wykonania operacji.
 * @param kind Nazwa rodzaju sandboxa.
 * @param vmSession Identyfikator zadania sesji.
 * @returns Klucz sesji.
 */
function sessionKey(run: StudioRun, kind: string, vmSession: string): string {
  return kind + "-" + (slug(vmSession, settingsOf(run.local).NAME_MAX_CHARS) || "x") + "-" + shortHash(kind + "\u0000" + vmSession, 8);
}

/**
 * Wyznacza nazwę kontenera sesji z przedrostka, skrótu stanu oraz klucza sesji.
 *
 * @param run Kontekst wykonania operacji.
 * @param key Klucz sesji.
 * @returns Nazwa kontenera sesji.
 */
function containerName(run: StudioRun, key: string): string {
  return run.settings.NAME_PREFIX + "-" + run.stateKey.slice(0, 8) + "-" + key;
}

/**
 * Wczytuje wpisy sesji sandboxa projektowego z katalogu sesji.
 *
 * @param run Kontekst wykonania operacji.
 * @returns Lista sesji sandboxa projektowego.
 */
function loadSessions(run: StudioRun): Session[] {
  const directory = sessionsDirectory(run);
  const sessions: Session[] = [];
  for (const key of readdirSync(directory).sort()) {
    const record = readJson<SessionRecord>(join(directory, key, RECORD_FILE));
    if (record !== undefined && typeof record.kontener === "string") sessions.push({ key, dir: join(directory, key), record });
  }
  return sessions;
}

/** Zapisuje wpis sesji do katalogu sesji. */
function saveSession(session: Session): void {
  writeJson(join(session.dir, RECORD_FILE), session.record);
}

/** Odnotowuje użycie sesji, przesuwając jej znacznik ostatniej aktywności. */
function touch(run: StudioRun, session: Session): void {
  session.record.ostatnio = run.local.call.context.clock.now();
  saveSession(session);
}

/**
 * Wylicza stan kontenerów bieżącej instancji o danej roli, odwzorowując nazwę kontenera na jego stan oraz opis.
 *
 * @param run Kontekst wykonania operacji.
 * @param role Rola kontenerów.
 * @returns Odwzorowanie nazw kontenerów na ich stan oraz opis.
 */
async function containerStates(run: StudioRun, role: string): Promise<Map<string, { state: string; status: string }>> {
  const label = run.settings.LABEL;
  const outcome = await checked(
    run,
    ["ps", "-a", "--filter", "label=" + label + ".stan=" + run.stateKey, "--filter", "label=" + label + ".rola=" + role, "--format", "{{.Names}}\t{{.State}}\t{{.Status}}"],
    "wykaz kontenerów " + run.local.runtime.kind,
  );
  const states = new Map<string, { state: string; status: string }>();
  for (const line of outcome.stdout.split("\n")) {
    const [name = "", state = "", status = ""] = line.trim().split("\t");
    if (name !== "") states.set(name, { state: state.toLowerCase(), status });
  }
  return states;
}

/**
 * Wyznacza rodzaj sandboxa obejmujący wskazany profil.
 *
 * @param run Kontekst wykonania operacji.
 * @param profile Nazwa profilu.
 * @returns Rodzaj sandboxa.
 * @throws StudioError, gdy profil nie należy do żadnego rodzaju.
 */
function requireKind(run: StudioRun, profile: string): StudioKind {
  const kind = kindOfProfile(run.settings, profile);
  if (kind === undefined) throw new StudioError("profil " + JSON.stringify(profile) + " nie należy do żadnego rodzaju sandboxa (DANACO_CODE_CLI_VM_LOCAL_STUDIO_KINDS: " + run.settings.KINDS + ")");
  return kind;
}

/**
 * Wyznacza sesję wywołania: w rodzaju profilu żądania, a bez profilu jedyną sesję bieżącego zadania we wszystkich rodzajach.
 *
 * @param run Kontekst wykonania operacji.
 * @returns Sesja wywołania albo wartość pusta, gdy nie istnieje.
 * @throws StudioError, gdy bez profilu istnieje kilka sesji bieżącego zadania.
 */
function locateSession(run: StudioRun): Session | undefined {
  const request = run.local.call.request;
  const own = loadSessions(run).filter((session) => session.record.zadanie === request.vmSession);
  if (request.profile !== "") {
    const kind = requireKind(run, request.profile);
    return own.find((session) => session.record.rodzaj === kind.name);
  }
  if (own.length > 1) throw new StudioError("trwa kilka sandboxów tej sesji (" + own.map((session) => poolName(session.record.rodzaj)).join(", ") + ") — wskaż profile");
  return own[0];
}

/**
 * Wyznacza sesję z działającym kontenerem; brak sesji albo kontenera jest błędem operacji.
 *
 * @param run Kontekst wykonania operacji.
 * @returns Aktywna sesja sandboxa projektowego.
 * @throws StudioError, gdy brak sesji albo jej kontener nie działa.
 */
async function activeSession(run: StudioRun): Promise<Session> {
  const session = locateSession(run);
  if (session === undefined) throw new StudioError("brak sandboxa sesji " + run.local.call.request.vmSession + " w formie lokalnej — najpierw Start z profile i project");
  const states = await containerStates(run, "sesja");
  if (states.get(session.record.kontener)?.state !== "running") throw new StudioError("sandbox sesji nie działa — zakończ sesję (Stop) i zacznij od nowa");
  touch(run, session);
  return session;
}

/**
 * Składa opis sesji sandboxa projektowego.
 *
 * @param run Kontekst wykonania operacji.
 * @param session Sesja sandboxa projektowego.
 * @param running Znacznik działania sesji.
 * @returns Pola opisu sesji.
 */
function describeSession(run: StudioRun, session: Session, running: boolean): Record<string, unknown> {
  const now = run.local.call.context.clock.now();
  const record = session.record;
  return {
    konto: userInfo().username,
    zadanie: record.zadanie,
    rola: "lokalna",
    tryb: "praca",
    gniazdo: record.gniazdo,
    id: record.kontener,
    profil: brokerProfile(record.profil),
    projekt: record.projekt,
    gotowa: running,
    trwa_s: Math.max(0, Math.floor((now - record.od) / 1000)),
    bezczynna_s: Math.max(0, Math.floor((now - record.ostatnio) / 1000)),
    operacji_w_toku: 0,
  };
}

/**
 * Składa stan rodzaju sandboxa w kształcie odpowiedzi stanu.
 *
 * @param run Kontekst wykonania operacji.
 * @param kind Rodzaj sandboxa.
 * @param sessions Lista sesji.
 * @param states Odwzorowanie nazw kontenerów na ich stan.
 * @param extra Dodatkowe pola dołączane do stanu.
 * @returns Pola stanu rodzaju sandboxa.
 */
function kindState(run: StudioRun, kind: StudioKind, sessions: readonly Session[], states: Map<string, { state: string }>, extra: Record<string, unknown>): Record<string, unknown> {
  const own = sessions.filter((session) => session.record.rodzaj === kind.name).sort((left, right) => left.record.gniazdo - right.record.gniazdo);
  const described = own.map((session) => describeSession(run, session, states.get(session.record.kontener)?.state === "running"));
  return {
    strefa: poolName(kind.name),
    katalog: run.root,
    wolne_gb: Math.round(run.local.host.diskFreeGb * 10) / 10,
    gniazda: run.settings.SLOTS,
    profile: kind.profiles.map(brokerProfile),
    sesje: described,
    sesja: described[0] ?? null,
    kolejka: [],
    rodzaj: kind.name,
    maszyna: described.some((item) => item["gotowa"] === true) ? "działa" : "zatrzymana",
    sandbox: "kontener " + run.local.runtime.kind + " (forma lokalna)",
    ...extra,
  };
}

/**
 * Wyznacza wolne gniazdo rodzaju sandboxa.
 *
 * @param run Kontekst wykonania operacji.
 * @param kind Rodzaj sandboxa.
 * @param sessions Lista sesji.
 * @param states Odwzorowanie nazw kontenerów na ich stan.
 * @returns Numer wolnego gniazda.
 * @throws StudioError, gdy wszystkie gniazda rodzaju są zajęte.
 */
function freeSlot(run: StudioRun, kind: StudioKind, sessions: readonly Session[], states: Map<string, { state: string }>): number {
  const busy = sessions.filter((session) => session.record.rodzaj === kind.name && states.get(session.record.kontener)?.state === "running");
  const used = new Set(busy.map((session) => session.record.gniazdo));
  for (let slot = 1; slot <= run.settings.SLOTS; slot += 1) if (!used.has(slot)) return slot;
  throw new StudioError(
    "brak wolnego gniazda rodzaju " + kind.name + ": zajęte " + busy.length + "/" + run.settings.SLOTS + " (sesje: " + busy.map((session) => session.record.zadanie).join(", ") + ") — zatrzymaj sesję albo zmień DANACO_CODE_CLI_VM_LOCAL_STUDIO_SLOTS",
  );
}

/**
 * Rozwiązuje i weryfikuje katalog projektu.
 *
 * @param path Ścieżka katalogu projektu.
 * @returns Rzeczywista ścieżka katalogu projektu.
 * @throws StudioError, gdy katalog projektu nie istnieje albo nie jest katalogiem.
 */
function projectDirectory(path: string): string {
  let actual: string;
  try {
    actual = realpathSync(path);
  } catch {
    throw new StudioError("nie ma katalogu projektu " + path);
  }
  if (!statSync(actual).isDirectory()) throw new StudioError("projekt " + path + " nie jest katalogiem");
  return actual;
}

/**
 * Składa ustawienia programu sesji przekazywane kontenerowi w katalogu ustawień dostępnym tylko do odczytu.
 *
 * @param run Kontekst wykonania operacji.
 * @param kind Rodzaj sandboxa.
 * @param profile Nazwa profilu.
 * @returns Pola ustawień programu sesji.
 */
function containerSettings(run: StudioRun, kind: StudioKind, profile: string): Record<string, unknown> {
  const settings = run.settings;
  const tools: Record<string, string[]> = {};
  for (const name of kind.profiles) tools[brokerProfile(name)] = toolCommand(settings, name);
  return {
    rodzaj: kind.name,
    profil: brokerProfile(profile),
    narzedzia: tools,
    rozdzielczosc: settings.RESOLUTION,
    ekran: settings.DISPLAY,
    menedzer_okien: words(settings.WINDOW_MANAGER),
    port_vnc: settings.VNC_PORT,
    port_podgladu: settings.PREVIEW_PORT,
    novnc: settings.NOVNC_DIR,
    magistrala: settings.RUN_STATE_DIR + "/dbus",
    start_s: settings.START_S,
    rozszerzenia_pracy: pairs(settings.WORK_EXTENSIONS),
    narzedzie_kompozycji: settings.COMPOSITION_TOOL,
    kompozycja_maks_b: settings.COMPOSITION_COPY_MAX_MB * 1048576,
    arkusz: {
      kafel: dimensions(settings.SHEET_TILE) ?? dimensions(STUDIO.SHEET_TILE),
      kolumny: settings.SHEET_COLUMNS,
      rozmiary_stron: settings.SHEET_PAGE_SIZES.split(",").map((size) => size.trim()).filter((size) => /^\d+x\d+$/.test(size)),
      klatki_wideo: settings.SHEET_VIDEO_FRAMES,
      strony: settings.SHEET_DOCUMENT_PAGES,
      klatki_montazu: settings.SHEET_EDIT_FRAMES.split(",").map(Number).filter((value) => Number.isInteger(value) && value >= 0),
      procent_sceny: settings.SHEET_BLEND_PERCENT,
      zachowaj: settings.SHEET_KEEP,
      glebokosc: settings.SHEET_DEPTH,
      narzedzia_s: settings.SHEET_TOOL_TIMEOUT_S,
      przegladarka: settings.BROWSER,
    },
  };
}

/**
 * Składa zmienne środowiskowe kontenera sesji: ścieżki programu sesji, ekran oraz zmienne sandboxa.
 *
 * @param run Kontekst wykonania operacji.
 * @param kind Rodzaj sandboxa.
 * @param profile Nazwa profilu.
 * @returns Odwzorowanie nazw zmiennych środowiskowych na ich wartości.
 */
function containerEnvironment(run: StudioRun, kind: StudioKind, profile: string): Record<string, string> {
  const settings = run.settings;
  return {
    HOME: settings.HOME_DIR,
    DISPLAY: settings.DISPLAY,
    LANG: settings.LANG,
    LC_ALL: settings.LANG,
    TMPDIR: settings.TMP_DIR,
    XDG_RUNTIME_DIR: settings.RUN_STATE_DIR + "/xdg",
    DBUS_SESSION_BUS_ADDRESS: "unix:path=" + settings.RUN_STATE_DIR + "/dbus",
    SDL_AUDIODRIVER: "dummy",
    STUDIO_PRACA: settings.WORK_DIR,
    STUDIO_PROJEKT: settings.PROJECT_DIR,
    STUDIO_USTAWIENIA: settings.SETTINGS_DIR,
    STUDIO_WYMIANA: settings.EXCHANGE_DIR,
    STUDIO_STAN: settings.RUN_STATE_DIR,
    STUDIO_PRZEGLADARKA: settings.BROWSER,
    STUDIO_PORT_KOMPOZYCJI: String(settings.COMPOSITION_PORT),
    DANACO_CODE_CLI_STUDIO: "1",
    DANACO_CODE_CLI_STUDIO_KIND: kind.name,
    DANACO_CODE_CLI_STUDIO_PROFILE: brokerProfile(profile),
    DANACO_CODE_CLI_STUDIO_WORK: settings.WORK_DIR,
    DANACO_CODE_CLI_STUDIO_PROJECT: settings.PROJECT_DIR,
  };
}

/** Informuje, czy sesja publikuje porty sieciowe. */
function published(run: StudioRun): boolean {
  return run.settings.NETWORK !== "none";
}

/**
 * Składa argumenty uruchomienia kontenera sesji wraz z etykietami, montowaniami oraz zmiennymi środowiskowymi.
 *
 * @param run Kontekst wykonania operacji.
 * @param session Sesja sandboxa projektowego.
 * @param kind Rodzaj sandboxa.
 * @param image Znacznik obrazu kontenera.
 * @returns Lista argumentów uruchomienia kontenera.
 */
async function sessionRunArgs(run: StudioRun, session: Session, kind: StudioKind, image: string): Promise<string[]> {
  const settings = run.settings;
  const label = settings.LABEL;
  const tmpfs = ":rw,mode=1777,size=" + settings.TMPFS_MB + "m";
  const bind = settingsOf(run.local).BIND_ADDRESS;
  const ports = published(run) ? ["-p", bind + "::" + settings.VNC_PORT, "-p", bind + "::" + settings.PREVIEW_PORT] : [];
  const environment = containerEnvironment(run, kind, session.record.profil);
  return [
    "run", "-d", "--name", session.record.kontener,
    "--label", label + ".stan=" + run.stateKey, "--label", label + ".rola=sesja", "--label", label + ".rodzaj=" + kind.name,
    ...(settings.INIT ? ["--init"] : []),
    ...(settings.READ_ONLY ? ["--read-only"] : []),
    ...(await userArguments(run)),
    "--tmpfs", settings.TMP_DIR + tmpfs, "--tmpfs", settings.HOME_DIR + tmpfs,
    "--shm-size", settings.SHM_MB + "m",
    ...(settings.CPUS > 0 ? ["--cpus", String(settings.CPUS)] : []),
    ...(settings.MEMORY_MB > 0 ? ["--memory", settings.MEMORY_MB + "m"] : []),
    ...(settings.NETWORK === "" ? [] : ["--network", settings.NETWORK]),
    ...ports,
    "--mount", mountSpec(session.record.projekt, settings.PROJECT_DIR, true),
    "--mount", mountSpec(join(session.dir, "praca"), settings.WORK_DIR, false),
    "--mount", mountSpec(join(session.dir, "wymiana"), settings.EXCHANGE_DIR, false),
    "--mount", mountSpec(join(session.dir, "studio"), settings.SETTINGS_DIR, true),
    ...Object.entries(environment).flatMap(([name, value]) => ["-e", name + "=" + value]),
    "-w", settings.WORK_DIR,
    image, settings.PROGRAM_PATH, "start",
  ];
}

/**
 * Odczytuje port hosta publikujący wskazany port kontenera.
 *
 * @param run Kontekst wykonania operacji.
 * @param container Nazwa kontenera.
 * @param port Port kontenera.
 * @returns Numer portu hosta.
 * @throws StudioError, gdy port hosta nie zostanie podany.
 */
async function hostPort(run: StudioRun, container: string, port: number): Promise<number> {
  const outcome = await checked(run, ["port", container, port + "/tcp"], "odczyt portu " + port + " kontenera");
  const match = /:(\d+)\s*$/m.exec(outcome.stdout.split("\n")[0] ?? "");
  if (match === null) throw new StudioError("środowisko kontenerów nie podało portu hosta dla " + port + "/tcp");
  return Number(match[1]);
}

/**
 * Składa opis startu sesji w kształcie odpowiedzi startu.
 *
 * @param run Kontekst wykonania operacji.
 * @param session Sesja sandboxa projektowego.
 * @param kind Rodzaj sandboxa.
 * @param extra Dodatkowe pola dołączane do opisu.
 * @returns Pola opisu startu sesji.
 */
function startResult(run: StudioRun, session: Session, kind: StudioKind, extra: Record<string, unknown>): Record<string, unknown> {
  return {
    sesja: describeSession(run, session, true),
    tryb: "praca",
    gniazdo: session.record.gniazdo,
    rodzaj: kind.name,
    profil: brokerProfile(session.record.profil),
    profile: kind.profiles.map(brokerProfile),
    projekt: session.record.projekt,
    katalog_pracy: run.settings.WORK_DIR,
    projekt_w_piaskownicy: run.settings.PROJECT_DIR,
    ...extra,
  };
}

/**
 * Usuwa kontener; niepowodzenie nie przerywa operacji sandboxa, lecz trafia do ostrzeżeń.
 *
 * @param run Kontekst wykonania operacji.
 * @param name Nazwa kontenera.
 */
async function removeContainer(run: StudioRun, name: string): Promise<void> {
  try {
    await removeLocalContainer(run.local, name);
  } catch (error) {
    run.warnings.push(error instanceof Error ? error.message : String(error));
  }
}

/**
 * Obsługuje nieudany start sesji: odczytuje dziennik kontenera, usuwa kontener i czyści katalog sesji, a następnie zgłasza błąd.
 *
 * @param run Kontekst wykonania operacji.
 * @param session Sesja sandboxa projektowego.
 * @param image Znacznik obrazu kontenera.
 * @param error Przyczyna nieudanego startu.
 * @throws StudioError z przyczyną nieudanego startu oraz dziennikiem kontenera.
 */
async function failedStart(run: StudioRun, session: Session, image: string, error: unknown): Promise<never> {
  const logs = await runtime(run, ["logs", "--tail", String(run.settings.LOG_LINES), session.record.kontener]);
  await removeContainer(run, session.record.kontener);
  await discard(run, session.dir, image);
  const cause = error instanceof Error ? error.message : String(error);
  throw new StudioError(cause + (logs.exitCode === 0 && (logs.stdout + logs.stderr).trim() !== "" ? "\ndziennik kontenera: " + processText(run, { ...logs, stderr: logs.stdout + logs.stderr }) : ""));
}

/**
 * Uruchamia sesję sandboxa projektowego: jedna sesja na rodzaj i zadanie; działająca sesja tego samego projektu jest
 * zwracana bez ponownego startu.
 *
 * @param run Kontekst wykonania operacji.
 * @returns Pola opisu startu sesji.
 * @throws StudioError, gdy brak profilu albo projektu, brak wolnego gniazda albo start sesji nie powiedzie się.
 */
async function startSession(run: StudioRun): Promise<Record<string, unknown>> {
  const request = run.local.call.request;
  const operation = request.operation as OperationOf<"start">;
  if (request.profile === "" || operation.project === "") throw new StudioError("start sandboxa wymaga profilu i katalogu projektu");
  const kind = requireKind(run, request.profile);
  const project = projectDirectory(operation.project);
  const key = sessionKey(run, kind.name, request.vmSession);
  const sessions = loadSessions(run);
  const states = await containerStates(run, "sesja");
  const existing = sessions.find((session) => session.key === key);
  if (existing !== undefined && states.get(existing.record.kontener)?.state === "running") {
    if (existing.record.projekt !== project) throw new StudioError("sesja " + request.vmSession + " w strefie " + poolName(kind.name) + " trwa dla projektu " + existing.record.projekt + " — zakończ ją (Stop) albo otwórz osobną sesję (vm_session)");
    touch(run, existing);
    return { ...startResult(run, existing, kind, {}), juz_trwala: true };
  }
  if (existing !== undefined) {
    await removeContainer(run, existing.record.kontener);
    await discard(run, existing.dir, existing.record.obraz);
  }
  const slot = freeSlot(run, kind, sessions.filter((session) => session.key !== key), states);
  const image = await ensureImage(run);
  const now = run.local.call.context.clock.now();
  const dir = join(sessionsDirectory(run), key);
  for (const part of ["praca", "wymiana", "studio"]) ensureDirectory(join(dir, part));
  const password = randomBytes(run.settings.VNC_PASSWORD_CHARS).toString("base64url").slice(0, run.settings.VNC_PASSWORD_CHARS);
  const record: SessionRecord = { zadanie: request.vmSession, rodzaj: kind.name, profil: request.profile, projekt: project, kontener: containerName(run, key), obraz: image, gniazdo: slot, haslo: password, porty: null, od: now, ostatnio: now };
  const session: Session = { key, dir, record };
  writeText(join(dir, "studio", "haslo-vnc"), password);
  writeJson(join(dir, "studio", "ustawienia.json"), containerSettings(run, kind, request.profile), 0o644);
  saveSession(session);
  run.local.call.progress("sandbox " + kind.name + ": profil " + request.profile + ", projekt " + project);
  await checked(run, await sessionRunArgs(run, session, kind, image), "start kontenera sandboxa").catch((error: unknown) => failedStart(run, session, image, error));
  try {
    await checked(run, ["exec", record.kontener, run.settings.PROGRAM_PATH, "gotowosc", String(run.settings.START_S)], "start sandboxa", { timeoutS: run.settings.START_S + run.settings.RUNTIME_TIMEOUT_S });
    if (published(run)) record.porty = { vnc: await hostPort(run, record.kontener, run.settings.VNC_PORT), podglad: await hostPort(run, record.kontener, run.settings.PREVIEW_PORT) };
  } catch (error) {
    return failedStart(run, session, image, error);
  }
  saveSession(session);
  return startResult(run, session, kind, { start_s: Math.round((run.local.call.context.clock.now() - now) / 100) / 10, podglad: previewDescription(run, session) });
}

/**
 * Zatrzymuje sesję sandboxa projektowego bieżącego wywołania oraz usuwa jej pliki.
 *
 * @param run Kontekst wykonania operacji.
 * @returns Pola opisu zatrzymania sesji.
 */
async function stopSession(run: StudioRun): Promise<Record<string, unknown>> {
  const session = locateSession(run);
  if (session === undefined) return { sesja: null };
  run.local.call.progress("zatrzymanie sandboxa i usunięcie plików sesji");
  await removeContainer(run, session.record.kontener);
  await discard(run, session.dir, session.record.obraz || imageTag(run.settings));
  return { zakonczono: true, gniazdo: session.record.gniazdo };
}

/**
 * Wykonuje działanie na migawkach kontenera sesji sandboxa: tworzenie, listę, przywrócenie albo usunięcie. Migawka
 * jest obrazem kontenera; przywrócenie odtwarza kontener sesji z tego obrazu, a następnie odczytuje porty hosta na nowo.
 *
 * @param run Kontekst wykonania operacji.
 * @returns Pola odpowiedzi operacji migawki.
 * @throws StudioError, gdy brak działającej sesji, a StackError, gdy działanie na migawkach się nie powiedzie.
 */
async function snapshotSession(run: StudioRun): Promise<Record<string, unknown>> {
  const operation = run.local.call.request.operation as OperationOf<"snapshot">;
  const session = await activeSession(run);
  const kind = requireKind(run, session.record.profil);
  const backend: ContainerBackend = {
    strategy: "container",
    container: session.record.kontener,
    repository: snapshotRepository(run.local, session.record.kontener),
    recreate: (reference) => sessionRunArgs(run, session, kind, reference),
    ready: async () => {
      await checked(run, ["exec", session.record.kontener, run.settings.PROGRAM_PATH, "gotowosc", String(run.settings.START_S)], "odtworzenie sandboxa", { timeoutS: run.settings.START_S + run.settings.RUNTIME_TIMEOUT_S });
      if (published(run)) {
        session.record.porty = { vnc: await hostPort(run, session.record.kontener, run.settings.VNC_PORT), podglad: await hostPort(run, session.record.kontener, run.settings.PREVIEW_PORT) };
        saveSession(session);
      }
    },
  };
  return snapshotFields(await snapshotOperation(run.local, backend, operation.action, operation.name));
}

/**
 * Składa adres podglądu sesji albo ciąg pusty, gdy sesja nie publikuje portów.
 *
 * @param run Kontekst wykonania operacji.
 * @param session Sesja sandboxa projektowego.
 * @returns Adres podglądu albo ciąg pusty.
 */
function previewAddress(run: StudioRun, session: Session): string {
  const ports = session.record.porty;
  if (ports === null) return "";
  return filled(run.settings.PREVIEW_URL, { host: settingsOf(run.local).BIND_ADDRESS, port: ports.podglad, password: encodeURIComponent(session.record.haslo) });
}

/**
 * Składa opis podglądu sesji wraz z adresem i hasłem albo uwagą, gdy podgląd wymaga sieci kontenera.
 *
 * @param run Kontekst wykonania operacji.
 * @param session Sesja sandboxa projektowego.
 * @returns Pola opisu podglądu sesji.
 */
function previewDescription(run: StudioRun, session: Session): Record<string, unknown> {
  const ports = session.record.porty;
  if (ports === null) return { uwaga: "podgląd wymaga sieci kontenera (DANACO_CODE_CLI_VM_LOCAL_STUDIO_NETWORK=none go wyłącza)" };
  return { adres: previewAddress(run, session), haslo_vnc: session.record.haslo, port: ports.podglad, port_vnc: ports.vnc };
}

/**
 * Wyznacza rodzaje objęte stanem: rodzaj profilu żądania, rodzaj jedynej sesji bieżącego zadania albo wszystkie rodzaje.
 *
 * @param run Kontekst wykonania operacji.
 * @param sessions Lista sesji.
 * @returns Lista rodzajów sandboxa objętych stanem.
 */
function statusKinds(run: StudioRun, sessions: readonly Session[]): StudioKind[] {
  const request = run.local.call.request;
  const kinds = studioKinds(run.settings);
  if (request.profile !== "") return [requireKind(run, request.profile)];
  const own = sessions.filter((session) => session.record.zadanie === request.vmSession);
  const kind = own.length === 1 ? kinds.find((item) => item.name === own[0]?.record.rodzaj) : undefined;
  return kind === undefined ? kinds : [kind];
}

export {
  brokerProfile, poolName, loadSessions, saveSession, touch, containerStates, requireKind, locateSession, activeSession, describeSession, kindState,
  startSession, stopSession, snapshotSession, previewAddress, previewDescription, statusKinds, removeContainer, sessionKey, containerName, published,
};
export type { Session, SessionRecord, Ports };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
