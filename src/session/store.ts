// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: session-store (sektor session Danaco Code).
// Odpowiedzialność: moduł otwiera magazyn sesji Code CLI i jest jedynym miejscem tworzenia tożsamości
//   sesji. Moduł obsługuje utworzenie nowej sesji, wznowienie, rozwidlenie oraz sesję działającą bez
//   utrwalania na dysku, wiążąc w jedną całość katalog sesji, plik transkryptu, dziennik zdarzeń oraz
//   jądro sesji. Magazyn udostępnia zapis metadanych, synchronizację historii, kompakcję transkryptu
//   po granicy kompakcji, ucięcie i przywrócenie gałęzi rozmowy oraz uporządkowane zamknięcie sesji.
// Zależności: funkcje systemu plików, katalog domowy i tymczasowy, operacje na ścieżkach oraz generator
//   identyfikatorów ze standardowej biblioteki środowiska uruchomieniowego, a także moduły sektora
//   rdzenia, warstwy pośredniczącej modelu, konfiguracji Code CLI, rejestru transkryptu oraz moduły
//   sektora session odpowiadające za wpisy, odczyt, kompakcję, obrazy, blokadę, migrację i jądro sesji.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { randomUUID } from "node:crypto";
import type { EnvSource } from "../config/index.ts";
import { dataHome } from "../config/platform.ts";
import type { PlatformInput } from "../config/platform.ts";
import type { MessageParam } from "../sdk/types.ts";
import { DanacoError } from "../shared/index.ts";
import { AppendOnlyJournal, openJournal } from "../core/journal.ts";
import { resolveCoreConfig } from "../core/keys.ts";
import type { JournalBackend } from "../core/keys.ts";
import type { SessionKernel } from "../core/session-kernel.ts";
import { detectSessionKind } from "../agents/sessions.ts";
import type { EngineKeys } from "../engine/keys.ts";
import { TranscriptRecorder } from "../engine/transcript.ts";
import { TranscriptChain, chainItems, conversationEntry } from "./entries.ts";
import type { ConversationFields, EntryContext } from "./entries.ts";
import { gitBranchReader } from "./git.ts";
import { compactTranscriptFile } from "./transcript-compact.ts";
import type { CompactOutcome } from "./transcript-compact.ts";
import { TranscriptFile, createTranscriptFile, discardSink } from "./transcript-writer.ts";
import type { EntrySink } from "./transcript-writer.ts";
import { lineageTo, loadEntries, readTranscriptFile, resumeLeaf, sessionStartOf } from "./transcript-reader.ts";
import type { ParsedTranscript } from "./transcript-reader.ts";
import { LEGACY_FILE, migratedEntries, readLegacyHistory } from "./migrate.ts";
import { SessionLedger, clearedKernel, forkedKernel, newSessionKernel, restoreTurns, resumedKernel } from "./kernel.ts";
import { SessionImages } from "./images.ts";
import { SessionLock } from "./lock.ts";
import type {
  ConversationEntry,
  ImagePort,
  LoadedTranscript,
  LockPort,
  SessionEntrypoint,
  SessionLaunch,
  SessionStartFields,
  SessionStore,
  SessionTransition,
  TranscriptEntry,
} from "./types.ts";

const DIRECTORY_MODE = 0o700;
const SAFE_SESSION_ID = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

/** Typ dotyczy: opcje otwarcia magazynu sesji: środowisko, katalog roboczy, model, punkt wejścia oraz porty sesji. */
interface SessionStoreOptions {
  env: EnvSource;
  cwd: string;
  /** Pole dotyczy: model zapisany we wpisie `session_start`. */
  model: string;
  entrypoint?: SessionEntrypoint;
  /** Pole dotyczy: przejście we wpisie `session_start` sesji rozwidlonej; domyślnie `fork`. */
  transition?: Extract<SessionTransition, "fork" | "branch">;
  /** Pole dotyczy: obrazy jądra sesji; używane wyłącznie przez sesję z zapisem na dysk. */
  images?: ImagePort;
  lock?: LockPort;
}

type ResumeLaunch = Extract<SessionLaunch, { kind: "resume" }>;
type NewLaunch = Extract<SessionLaunch, { kind: "new" }>;

/** Typ dotyczy: jądro i pola wpisu `session_start` nowej sesji: zwykłej albo po `/clear`. */
interface Fresh {
  kernel(journal: AppendOnlyJournal): SessionKernel;
  fields: Partial<SessionStartFields>;
}

interface Located {
  dir: string;
  transcriptPath: string;
  legacyPath: string;
  id: string | undefined;
}

interface Source {
  id: string;
  dir: string;
  path: string;
  parsed: ParsedTranscript;
  restored: LoadedTranscript;
}

interface Opened {
  id: string;
  dir: string;
  transcriptPath: string;
  persist: boolean;
  restored: LoadedTranscript | undefined;
  journal: AppendOnlyJournal;
  kernel: SessionKernel;
  chain: TranscriptChain;
  cleanup?: () => void;
}

/**
 * Wyznacza katalog główny sesji na podstawie konfiguracji Code CLI.
 *
 * Jawna konfiguracja ma pierwszeństwo. Bez niej katalog pochodzi z katalogu danych produktu
 * właściwego dla systemu operacyjnego (moduł platformy). Gdy istnieje wyłącznie katalog z
 * wcześniejszego układu w profilu użytkownika, pozostaje on używany, aby zachować dostęp do
 * zapisanych sesji.
 *
 * @param keys Konfiguracja Code CLI.
 * @param platform Parametry platformy; domyślnie bieżący system operacyjny i środowisko procesu.
 * @returns Bezwzględna ścieżka katalogu głównego sesji.
 */
function sessionsRoot(keys: EngineKeys, platform: PlatformInput = {}): string {
  if (keys.sessionsRoot !== undefined) return keys.sessionsRoot;
  const current = join(dataHome(platform), "sessions");

  return current;
}

/**
 * Składa porty sesji utrwalanej na dysku: port obrazów jądra sesji oraz port blokady sesji.
 *
 * @param keys Konfiguracja Code CLI.
 * @param env Źródło zmiennych konfiguracji.
 * @returns Porty obrazów i blokady przeznaczone dla sesji z zapisem na dysk.
 */
function diskPorts(keys: EngineKeys, env: EnvSource): { images: ImagePort; lock: LockPort } {
  return { images: new SessionImages(sessionsRoot(keys), resolveCoreConfig(env)), lock: new SessionLock() };
}

function notFound(target: string): DanacoError {
  return new DanacoError("ERR_ENGINE_RESUME", `No conversation found with session ID: ${target}`);
}

function inUse(id: string): DanacoError {
  return new DanacoError("ERR_ENGINE_SESSION", `Error: Session ID ${id} is already in use.`);
}

function contextOf(sessionId: string, options: SessionStoreOptions): EntryContext {
  return {
    sessionId,
    cwd: options.cwd,
    now: () => Date.now(),
    ...(options.entrypoint === undefined ? {} : { entrypoint: options.entrypoint }),
    sessionKind: detectSessionKind(options.env),
    gitBranch: gitBranchReader(options.cwd),
  };
}

/** Przy `DANACO_ENGINE_SESSION_DIR` katalog `$ROOT/<id>` jest dowiązaniem do katalogu z tej zmiennej. */
function createSessionDir(root: string, id: string, sessionDir: string | undefined): string {
  mkdirSync(root, { recursive: true, mode: DIRECTORY_MODE });
  const link = join(root, id);
  if (sessionDir === undefined) {
    mkdirSync(link, { recursive: true, mode: DIRECTORY_MODE });
    return link;
  }
  mkdirSync(sessionDir, { recursive: true, mode: DIRECTORY_MODE });
  if (!existsSync(link) && resolve(sessionDir) !== resolve(link)) symlinkSync(resolve(sessionDir), link, "dir");
  return sessionDir;
}

async function fileJournal(keys: EngineKeys, dir: string): Promise<AppendOnlyJournal> {
  const journal = openJournal(keys.journalBackend as JournalBackend, join(dir, keys.journalFile));
  await journal.load();
  return journal;
}

function sessionStart(options: SessionStoreOptions, fields: Partial<SessionStartFields>): ConversationFields {
  const parent = options.env["DANACO_PARENT_SESSION"];
  return {
    type: "system",
    subtype: "session_start",
    transition: "new",
    model: options.model,
    ...(parent === undefined || parent === "" ? {} : { parentSessionId: parent }),
    ...fields,
  };
}

function freshOf(id: string, launch: NewLaunch, options: SessionStoreOptions, images: ImagePort | undefined): Fresh {
  const parent = launch.clearOf;
  if (parent === undefined) return { kernel: (journal) => newSessionKernel(id, journal, options.env, options.cwd), fields: {} };
  return { kernel: (journal) => clearedKernel(parent, id, journal, options.env, images), fields: { transition: "clear", parentSessionId: parent.sessionId } };
}

/** Funkcja dotyczy: obszar narzędzi sesji bez zapisu: katalog tymczasowy usuwany przy zamknięciu. */
function volatileSession(id: string, options: SessionStoreOptions, start: LoadedTranscript | Fresh): Opened {
  const dir = mkdtempSync(join(tmpdir(), "danaco-code-session-"));
  const journal = new AppendOnlyJournal();
  const restored = "messages" in start ? start : undefined;
  const kernel = "messages" in start ? resumedKernel(id, journal, options.env, options.cwd, start.turnIds) : start.kernel(journal);
  const chain = new TranscriptChain(contextOf(id, options), discardSink, restored === undefined ? [] : chainItems(restored));
  if (!("messages" in start)) chain.append(sessionStart(options, start.fields), "system");
  return { id, dir, transcriptPath: "", persist: false, restored, journal, kernel, chain, cleanup: () => rmSync(dir, { recursive: true, force: true }) };
}

async function openNew(keys: EngineKeys, launch: NewLaunch, options: SessionStoreOptions): Promise<Opened> {
  const id = launch.sessionId ?? randomUUID();
  const root = sessionsRoot(keys);
  if (launch.sessionId !== undefined && existsSync(join(root, id))) throw inUse(id);
  if (!launch.persist) return volatileSession(id, options, freshOf(id, launch, options, undefined));
  const fresh = freshOf(id, launch, options, options.images);
  const dir = createSessionDir(root, id, launch.clearOf === undefined ? keys.sessionDir : undefined);
  options.lock?.acquire(dir, id);
  const transcriptPath = join(dir, keys.transcriptFile);
  const journal = await fileJournal(keys, dir);
  const kernel = fresh.kernel(journal);
  const chain = new TranscriptChain(contextOf(id, options), new TranscriptFile(transcriptPath));
  chain.append(sessionStart(options, fresh.fields), "system");
  return { id, dir, transcriptPath, persist: true, restored: undefined, journal, kernel, chain };
}

function locate(keys: EngineKeys, target: ResumeLaunch["target"]): Located {
  if ("path" in target) {
    const path = resolve(target.path);
    if (!existsSync(path)) throw notFound(target.path);
    return { dir: dirname(path), transcriptPath: path, legacyPath: join(dirname(path), LEGACY_FILE), id: undefined };
  }
  const id = target.sessionId;
  if (!SAFE_SESSION_ID.test(id)) throw notFound(id);
  const dir = join(sessionsRoot(keys), id);
  const located = { dir, transcriptPath: join(dir, keys.transcriptFile), legacyPath: join(dir, LEGACY_FILE), id };
  if (!existsSync(located.transcriptPath) && !existsSync(located.legacyPath)) throw notFound(id);
  return located;
}

/** Sesja zapisana w `history.json` dostaje transkrypt przy pierwszym wznowieniu z zapisem. */
function readOrMigrate(located: Located, write: boolean, cwd: string): ParsedTranscript {
  if (existsSync(located.transcriptPath)) return readTranscriptFile(located.transcriptPath);
  const legacy = readLegacyHistory(located.legacyPath);
  const entries = migratedEntries(legacy, located.id ?? legacy.sessionId ?? basename(located.dir), cwd);
  if (write) createTranscriptFile(located.transcriptPath, entries);
  return { entries, skippedLines: 0 };
}

function readSource(located: Located, launch: ResumeLaunch, cwd: string): Source & { leaf: string | undefined } {
  const parsed = readOrMigrate(located, launch.persist && !launch.fork, cwd);
  const leaf = launch.resumeAt === undefined ? undefined : resumeLeaf(parsed, launch.resumeAt, launch.dropsTurn);
  const restored = loadEntries(parsed, located.transcriptPath, leaf);
  const id = located.id ?? sessionStartOf(parsed.entries)?.sessionId ?? restored.sessionId;
  return { id, dir: located.dir, path: located.transcriptPath, parsed, restored, leaf };
}

function isSessionStart(entry: ConversationEntry): boolean {
  return entry.type === "system" && entry.subtype === "session_start";
}

/**
 * Kopie wpisów łańcucha źródła: identyfikator sesji docelowej, `parentUuid` równy
 * poprzedniej kopii (pierwsza wskazuje `root`), `forkedFrom` z sesją źródłową i bez `sessionKind`;
 * granica kompakcji zachowuje `parentUuid: null`, a wpisy `session_start` źródła nie są kopiowane.
 */
function copiesOf(source: Source, sessionId: string, root: string): ConversationEntry[] {
  let parent = root;
  return lineageTo(source.parsed, source.restored.leafUuid)
    .filter((entry) => !isSessionStart(entry))
    .map((entry) => {
      const { sessionKind: _kind, ...rest } = entry;
      const copy = { ...rest, sessionId, parentUuid: entry.parentUuid === null ? null : parent, forkedFrom: { sessionId: source.id, messageUuid: entry.uuid } } as ConversationEntry;
      parent = entry.uuid;
      return copy;
    });
}

/** Wpis `session_start` rozwidlenia, kopie łańcucha źródła i wpis `model`. */
function forkEntries(source: Source, context: EntryContext, options: SessionStoreOptions): TranscriptEntry[] {
  const transition = options.transition ?? "fork";
  const start = conversationEntry(context, sessionStart(options, { transition, model: source.restored.model ?? options.model, parentSessionId: source.id, parentLeafUuid: source.restored.leafUuid }), null);
  const model = source.restored.model === undefined ? [] : [{ type: "model" as const, model: source.restored.model, sessionId: context.sessionId, timestamp: new Date(context.now()).toISOString() }];
  return [start, ...copiesOf(source, context.sessionId, start.uuid), ...model];
}

async function openFork(keys: EngineKeys, launch: ResumeLaunch, options: SessionStoreOptions, source: Source): Promise<Opened> {
  const id = launch.newSessionId ?? randomUUID();
  const root = sessionsRoot(keys);
  if (existsSync(join(root, id))) throw inUse(id);
  const entries = forkEntries(source, contextOf(id, options), options);
  const restored = loadEntries({ entries, skippedLines: 0 }, source.path);
  if (!launch.persist) return volatileSession(id, options, restored);
  const dir = createSessionDir(root, id, undefined);
  options.lock?.acquire(dir, id);
  const transcriptPath = join(dir, keys.transcriptFile);
  createTranscriptFile(transcriptPath, entries);
  const journal = await fileJournal(keys, dir);
  const parentJournal = openJournal(keys.journalBackend as JournalBackend, join(source.dir, keys.journalFile));
  const kernel = await forkedKernel(source.id, parentJournal, { sessionId: id, journal, transition: options.transition ?? "fork" }, options.env, options.cwd, options.images);
  const chain = new TranscriptChain(contextOf(id, options), new TranscriptFile(transcriptPath), chainItems(restored));
  return { id, dir, transcriptPath, persist: true, restored, journal, kernel, chain };
}

/** Sesja wznawiana z zapisem jest blokowana przed migracją `history.json`; plik wskazany ścieżką po odczycie identyfikatora. */
function readLocked(located: Located, launch: ResumeLaunch, options: SessionStoreOptions): Source & { leaf: string | undefined } {
  const holds = launch.persist && !launch.fork;
  if (holds && located.id !== undefined) options.lock?.acquire(located.dir, located.id);
  try {
    const source = readSource(located, launch, options.cwd);
    if (holds && located.id === undefined) options.lock?.acquire(source.dir, source.id);
    return source;
  } catch (failure) {
    if (holds) options.lock?.release();
    throw failure;
  }
}

async function openResumed(keys: EngineKeys, launch: ResumeLaunch, options: SessionStoreOptions): Promise<Opened> {
  const source = readLocked(locate(keys, launch.target), launch, options);
  if (launch.fork) return openFork(keys, launch, options, source);
  if (!launch.persist) return volatileSession(source.id, options, source.restored);
  const journal = await fileJournal(keys, source.dir);
  const kernel = resumedKernel(source.id, journal, options.env, options.cwd, source.restored.turnIds, options.images);
  const sink: EntrySink = new TranscriptFile(source.path);
  const chain = new TranscriptChain(contextOf(source.id, options), sink, chainItems(source.restored));
  if (source.leaf !== undefined) chain.cutTo(chain.items.length - 1, "resume_at");
  return { id: source.id, dir: source.dir, transcriptPath: source.path, persist: true, restored: source.restored, journal, kernel, chain };
}

/** Funkcja dotyczy: przestawienie liścia na gałąź zapisaną w pliku transkryptu razem z historią tur jądra sesji. */
function restoreLeaf(opened: Opened, recorder: TranscriptRecorder, leafUuid: string, messages: readonly MessageParam[]): void {
  if (!opened.persist) return;
  const restored = loadEntries(readTranscriptFile(opened.transcriptPath), opened.transcriptPath, leafUuid);
  recorder.restore(restored, messages);
  restoreTurns(opened.kernel, restored.turnIds);
}

const COMPACT_EVENTS: Record<Exclude<CompactOutcome["kind"], "below" | "skip">, string> = {
  compacted: "transcript.compacted",
  skipped: "transcript.compact_skipped",
  failed: "transcript.compact_failed",
};

/** Kompakcja pliku transkryptu po granicy kompakcji rozmowy; wynik trafia do dziennika zdarzeń sesji. */
function compactFile(opened: Opened): void {
  if (!opened.persist) return;
  const outcome = compactTranscriptFile(opened.transcriptPath);
  if (outcome.kind === "below" || outcome.kind === "skip") return;
  const { kind, ...payload } = outcome;
  opened.kernel.ingest({ sessionId: opened.id, type: COMPACT_EVENTS[kind], payload, actor: "system" });
}

function storeOf(opened: Opened, options: SessionStoreOptions): SessionStore {
  const images = opened.persist ? options.images : undefined;
  const recorder = new TranscriptRecorder(opened.chain, new SessionLedger(opened.kernel, images), opened.restored);
  const listeners: Array<() => void> = [];
  const { chain } = opened;
  return {
    id: opened.id,
    dir: opened.dir,
    transcriptPath: opened.transcriptPath,
    persist: opened.persist,
    restored: opened.restored,
    kernel: opened.kernel,
    journal: opened.journal,
    record: (entry) => void (entry.type === "system" ? chain.append(entry, "system") : chain.metadata(entry)),
    sync: (history, turns) => recorder.sync(history, turns),
    compacted(outcome) {
      recorder.compacted(outcome);
      compactFile(opened);
    },
    cut: (leafUuid, reason) => recorder.cut(leafUuid, reason),
    restore: (leafUuid, messages) => restoreLeaf(opened, recorder, leafUuid, messages),
    follow(signals, history, turns) {
      listeners.push(signals.on("turn_start", (signal) => recorder.turnStarted(signal, history, turns)));
      listeners.push(signals.on("turn_end", (signal) => recorder.turnEnded(signal, history, turns)));
      return (events) => ({
        ...events,
        message(message, requestId) {
          recorder.responded(message, requestId, history, turns);
          events.message?.(message, requestId);
        },
        toolStart(call) {
          recorder.sync(history, turns);
          events.toolStart?.(call);
        },
        toolEnd(call, outcome) {
          recorder.toolFinished(call, outcome);
          events.toolEnd?.(call, outcome);
        },
      });
    },
    async close() {
      for (const release of listeners.splice(0)) release();
      images?.seal(opened.kernel);
      await opened.journal.flush();
      options.lock?.release();
      opened.cleanup?.();
    },
  };
}

/**
 * Funkcja otwiera magazyn sesji i jest jedynym miejscem tworzenia tożsamości sesji wraz z jej katalogiem,
 * plikiem transkryptu oraz jądrem. Brak wznawianej sesji kończy się błędem zgłaszanym przed
 * utworzeniem jakiegokolwiek katalogu.
 *
 * @param keys Konfiguracja Code CLI.
 * @param launch Sposób otwarcia sesji: nowa sesja albo wznowienie.
 * @param options Opcje otwarcia magazynu sesji.
 * @returns Obietnica rozwiązywana otwartym magazynem sesji.
 * @throws Błąd dziedziny wznowienia, gdy wznawianej sesji nie da się odnaleźć, oraz błąd dziedziny sesji, gdy wskazany identyfikator sesji jest już zajęty.
 */
async function openSessionStore(keys: EngineKeys, launch: SessionLaunch, options: SessionStoreOptions): Promise<SessionStore> {
  const opened = launch.kind === "new" ? await openNew(keys, launch, options) : await openResumed(keys, launch, options);
  return storeOf(opened, options);
}

export { diskPorts, openSessionStore, sessionsRoot };
export type { SessionStoreOptions };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
