// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Zapis historii rozmowy do wznowienia sesji; plik jest zastępowany w całości po każdej wiadomości.
// Parytet z referencją 2.1.323: łańcuch uuid (parentUuid), wpisy systemowe oraz tytuł sesji.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { DanacoError, newId, writeFileAtomicSync } from "../shared/index.ts";
import type { MessageParam } from "../sdk/types.ts";
import type { RichTranscriptExtras, TranscriptEntryMeta } from "./pipeline-ports.ts";
import type { TurnRecord } from "./turns.ts";

// Wersja 2 dodaje pola bogatego transkryptu; wersja 1 jest nadal odczytywana (migracja wstecz).
const TRANSCRIPT_VERSION = 2;
const MIN_READABLE_VERSION = 1;
const ENTRY_ID_PREFIX = "msg-";

type TranscriptEntryType = TranscriptEntryMeta["type"];
type TranscriptIdentity = NonNullable<RichTranscriptExtras["identity"]>;

const ENTRY_TYPES: ReadonlySet<string> = new Set<TranscriptEntryType>(["user", "assistant", "system", "compact_boundary"]);

interface Transcript extends RichTranscriptExtras {
  version: number;
  sessionId: string;
  model: string;
  cwd: string;
  savedAt: string;
  messages: MessageParam[];
  /** Tury rozmowy; brak pola w zapisie sprzed jego wprowadzenia. */
  turns?: TurnRecord[];
}

interface TranscriptChainSeed {
  entries?: readonly TranscriptEntryMeta[];
  boundaries?: readonly string[];
}

// Łańcuch wpisów meta z parentUuid wskazującym na wpis poprzedni. Wpisy systemowe i granice
// kompaktacji nie są wiadomościami modelu, więc istnieją wyłącznie w tym łańcuchu.
interface TranscriptChain {
  append(message: MessageParam): TranscriptEntryMeta;
  appendSystem(): TranscriptEntryMeta;
  appendCompactBoundary(): TranscriptEntryMeta;
  entries(): readonly TranscriptEntryMeta[];
  boundaries(): readonly string[];
  lastUuid(): string | null;
}

function transcriptPath(dir: string, fileName: string): string {
  return join(dir, fileName);
}

/** Typ wpisu wynika z roli wiadomości. */
function entryTypeOf(message: MessageParam): "user" | "assistant" {
  return message.role;
}

/** Łańcuch wpisów transkryptu; po wznowieniu zasilany ziarnem z `loadTranscript`. */
function createTranscriptChain(
  seed: TranscriptChainSeed = {},
  nextUuid: () => string = () => newId(ENTRY_ID_PREFIX),
): TranscriptChain {
  const entries: TranscriptEntryMeta[] = (seed.entries ?? []).map((entry) => ({ ...entry }));
  const boundaries: string[] = [...(seed.boundaries ?? [])];
  const seeded = entries.at(-1);
  let last: string | null = seeded ? seeded.uuid : null;
  const push = (type: TranscriptEntryType): TranscriptEntryMeta => {
    const entry: TranscriptEntryMeta = { uuid: nextUuid(), parentUuid: last, type };
    entries.push(entry);
    last = entry.uuid;
    return entry;
  };
  return {
    append: (message) => push(entryTypeOf(message)),
    appendSystem: () => push("system"),
    appendCompactBoundary: () => {
      const entry = push("compact_boundary");
      boundaries.push(entry.uuid);
      return entry;
    },
    entries: () => entries,
    boundaries: () => boundaries,
    lastUuid: () => last,
  };
}

/** Zapisuje historię atomowo z prawami 0600, ponieważ zawiera treść rozmowy. */
function saveTranscript(path: string, transcript: Omit<Transcript, "version">): void {
  const body: Transcript = { version: TRANSCRIPT_VERSION, ...transcript };
  writeFileAtomicSync(path, `${JSON.stringify(body)}\n`, { mode: 0o600 });
}

function normalizeEntries(value: unknown): TranscriptEntryMeta[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const out: TranscriptEntryMeta[] = [];
  for (const raw of value) {
    if (typeof raw !== "object" || raw === null) continue;
    const record = raw as Record<string, unknown>;
    const uuid = record["uuid"];
    const parentUuid = record["parentUuid"];
    const type = record["type"];
    if (typeof uuid !== "string") continue;
    if (!(parentUuid === null || typeof parentUuid === "string")) continue;
    if (typeof type !== "string" || !ENTRY_TYPES.has(type)) continue;
    out.push({ uuid, parentUuid, type: type as TranscriptEntryType });
  }
  return out;
}

function normalizeBoundaries(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined;
  return value.filter((item): item is string => typeof item === "string");
}

/** Odczytuje historię wznawianej sesji; brak pliku albo nieznany format kończy się błędem. */
function loadTranscript(path: string): Transcript {
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(path, "utf-8"));
  } catch (failure) {
    throw new DanacoError("ERR_ENGINE_RESUME", `No saved conversation could be read from ${path}.`, { cause: failure });
  }
  const transcript = (typeof parsed === "object" && parsed !== null ? parsed : {}) as Partial<Transcript>;
  const version = transcript.version;
  if (
    typeof version !== "number" ||
    version < MIN_READABLE_VERSION ||
    version > TRANSCRIPT_VERSION ||
    !Array.isArray(transcript.messages)
  ) {
    throw new DanacoError("ERR_ENGINE_RESUME", `The saved conversation in ${path} has an unsupported format.`);
  }
  const entries = normalizeEntries(transcript.entries);
  const boundaries = normalizeBoundaries(transcript.compactBoundaries);
  const title = typeof transcript.title === "string" ? transcript.title : undefined;
  const identity =
    typeof transcript.identity === "object" && transcript.identity !== null
      ? (transcript.identity as TranscriptIdentity)
      : undefined;
  return {
    version,
    sessionId: typeof transcript.sessionId === "string" ? transcript.sessionId : "",
    model: typeof transcript.model === "string" ? transcript.model : "",
    cwd: typeof transcript.cwd === "string" ? transcript.cwd : "",
    savedAt: typeof transcript.savedAt === "string" ? transcript.savedAt : "",
    messages: transcript.messages,
    ...(entries ? { entries } : {}),
    ...(title !== undefined ? { title } : {}),
    ...(boundaries ? { compactBoundaries: boundaries } : {}),
    ...(identity ? { identity } : {}),
    ...(Array.isArray(transcript.turns) ? { turns: transcript.turns } : {}),
  };
}

export { TRANSCRIPT_VERSION, createTranscriptChain, entryTypeOf, loadTranscript, saveTranscript, transcriptPath };
export type { Transcript, TranscriptChain, TranscriptChainSeed, TranscriptEntryMeta };
