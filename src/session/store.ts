// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Otwarcie sesji Code CLI: nowa sesja, wznowienie, rozwidlenie albo sesja bez zapisu na dysk. Magazyn
// sesji łączy katalog sesji, transkrypt, dziennik zdarzeń i jądro sesji.

import { existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { randomUUID } from "node:crypto";
import type { EnvSource } from "../config/index.ts";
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
import { TranscriptFile, createTranscriptFile, discardSink } from "./transcript-writer.ts";
import type { EntrySink } from "./transcript-writer.ts";
import { lineageTo, loadEntries, readTranscriptFile, resumeLeaf, sessionStartOf } from "./transcript-reader.ts";
import type { ParsedTranscript } from "./transcript-reader.ts";
import { LEGACY_FILE, migratedEntries, readLegacyHistory } from "./migrate.ts";
import { SessionLedger, forkedKernel, newSessionKernel, restoreTurns, resumedKernel } from "./kernel.ts";
import { SessionImages } from "./images.ts";
import { SessionLock } from "./lock.ts";
import type {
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

interface SessionStoreOptions {
  env: EnvSource;
  cwd: string;
  /** Model zapisany we wpisie `session_start`. */
  model: string;
  entrypoint?: SessionEntrypoint;
  /** Przejście we wpisie `session_start` sesji rozwidlonej; domyślnie `fork`. */
  transition?: Extract<SessionTransition, "fork" | "branch">;
  /** Obrazy jądra sesji; używane wyłącznie przez sesję z zapisem na dysk. */
  images?: ImagePort;
  lock?: LockPort;
}

type ResumeLaunch = Extract<SessionLaunch, { kind: "resume" }>;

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

function sessionsRoot(keys: EngineKeys): string {
  return keys.sessionsRoot ?? join(homedir(), ".danaco", "sessions");
}

/** Porty sesji z zapisem na dysk: obrazy jądra sesji w `$ROOT/<id>/images` i blokada `session.lock`. */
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
  return { sessionId, cwd: options.cwd, now: () => Date.now() };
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
    ...(options.entrypoint === undefined ? {} : { entrypoint: options.entrypoint }),
    sessionKind: detectSessionKind(options.env),
    model: options.model,
    ...(parent === undefined || parent === "" ? {} : { parentSessionId: parent }),
    ...fields,
  };
}

/** Obszar narzędzi sesji bez zapisu: katalog tymczasowy usuwany przy zamknięciu. */
function volatileSession(id: string, options: SessionStoreOptions, restored?: LoadedTranscript): Opened {
  const dir = mkdtempSync(join(tmpdir(), "danaco-code-session-"));
  const journal = new AppendOnlyJournal();
  const kernel = restored === undefined ? newSessionKernel(id, journal, options.env, options.cwd) : resumedKernel(id, journal, options.env, options.cwd, restored.turnIds);
  const chain = new TranscriptChain(contextOf(id, options), discardSink, restored === undefined ? [] : chainItems(restored));
  if (restored === undefined) chain.append(sessionStart(options, {}), "system");
  return { id, dir, transcriptPath: "", persist: false, restored, journal, kernel, chain, cleanup: () => rmSync(dir, { recursive: true, force: true }) };
}

async function openNew(keys: EngineKeys, launch: Extract<SessionLaunch, { kind: "new" }>, options: SessionStoreOptions): Promise<Opened> {
  const id = launch.sessionId ?? randomUUID();
  const root = sessionsRoot(keys);
  if (launch.sessionId !== undefined && existsSync(join(root, id))) throw inUse(id);
  if (!launch.persist) return volatileSession(id, options);
  const dir = createSessionDir(root, id, keys.sessionDir);
  options.lock?.acquire(dir, id);
  const transcriptPath = join(dir, keys.transcriptFile);
  const journal = await fileJournal(keys, dir);
  const kernel = newSessionKernel(id, journal, options.env, options.cwd);
  const chain = new TranscriptChain(contextOf(id, options), new TranscriptFile(transcriptPath));
  chain.append(sessionStart(options, {}), "system");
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
  const leaf = launch.resumeAt === undefined ? undefined : resumeLeaf(parsed, located.transcriptPath, launch.resumeAt, launch.dropsTurn);
  const restored = loadEntries(parsed, located.transcriptPath, leaf);
  const id = located.id ?? sessionStartOf(parsed.entries)?.sessionId ?? restored.sessionId;
  return { id, dir: located.dir, path: located.transcriptPath, parsed, restored, leaf };
}

/** Kopia łańcucha z polami źródłowymi i polem `forkedFrom`, poprzedzona wpisem `session_start` rozwidlenia. */
function forkEntries(source: Source, context: EntryContext, options: SessionStoreOptions): TranscriptEntry[] {
  const transition = options.transition ?? "fork";
  const start = sessionStart(options, { transition, model: source.restored.model ?? options.model, parentSessionId: source.id, parentLeafUuid: source.restored.leafUuid });
  const copies = lineageTo(source.parsed, source.path, source.restored.leafUuid).map((entry) => ({ ...entry, forkedFrom: { sessionId: entry.sessionId, messageUuid: entry.uuid } }));
  const model = source.restored.model === undefined ? [] : [{ type: "model" as const, model: source.restored.model, sessionId: context.sessionId, timestamp: new Date(context.now()).toISOString() }];
  return [conversationEntry(context, start, null), ...copies, ...model];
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
  const kernel = await forkedKernel(source.id, parentJournal, id, journal, options.env, options.cwd, options.images);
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

/** Przestawienie liścia na gałąź zapisaną w pliku transkryptu razem z historią tur jądra sesji. */
function restoreLeaf(opened: Opened, recorder: TranscriptRecorder, leafUuid: string, messages: readonly MessageParam[]): void {
  if (!opened.persist) return;
  const restored = loadEntries(readTranscriptFile(opened.transcriptPath), opened.transcriptPath, leafUuid);
  recorder.restore(restored, messages);
  restoreTurns(opened.kernel, restored.turnIds);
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
    compacted: (preTokens) => recorder.compacted(preTokens),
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
        compacted(before) {
          recorder.compacted(before);
          events.compacted?.(before);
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
 * Jedyne miejsce tworzenia tożsamości sesji: katalog, transkrypt i jądro sesji. Brak wznawianej sesji
 * kończy się błędem przed utworzeniem jakiegokolwiek katalogu.
 */
async function openSessionStore(keys: EngineKeys, launch: SessionLaunch, options: SessionStoreOptions): Promise<SessionStore> {
  const opened = launch.kind === "new" ? await openNew(keys, launch, options) : await openResumed(keys, launch, options);
  return storeOf(opened, options);
}

export { diskPorts, openSessionStore, sessionsRoot };
export type { SessionStoreOptions };
