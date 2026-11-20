// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Dziennik zdarzeń sesji tylko do dopisywania, z magazynem w pamięci albo w pliku JSONL oraz
// ponownym wczytaniem zapisanych zdarzeń.

import { appendFile, chmod, mkdir, open, readFile } from "node:fs/promises";
import { dirname } from "node:path";
import type { EnvelopedEvent } from "./event.ts";
import type { JournalBackend } from "./keys.ts";

interface JournalSink {
  append(line: string): Promise<void>;
  readAll(): Promise<string[]>;
}

class MemorySink implements JournalSink {
  readonly #lines: string[] = [];
  async append(line: string): Promise<void> {
    this.#lines.push(line);
  }
  async readAll(): Promise<string[]> {
    return [...this.#lines];
  }
}

const FILE_MODE = 0o600;
const NEWLINE = 0x0a;

function missing(failure: unknown): boolean {
  return (failure as NodeJS.ErrnoException).code === "ENOENT";
}

/** Plik istniejący, także zapisany przez wcześniejszą wersję, dostaje prawa 0600. */
async function prepare(path: string): Promise<void> {
  await mkdir(dirname(path), { recursive: true, mode: 0o700 });
  await chmod(path, FILE_MODE).catch((failure: unknown) => {
    if (!missing(failure)) throw failure;
  });
}

/** Wiersz urwany przez przerwanie procesu w trakcie zapisu. */
async function endsInsideLine(path: string): Promise<boolean> {
  const handle = await open(path, "r").catch((failure: unknown) => {
    if (missing(failure)) return undefined;
    throw failure;
  });
  if (handle === undefined) return false;
  try {
    const { size } = await handle.stat();
    if (size === 0) return false;
    const last = Buffer.alloc(1);
    await handle.read(last, 0, 1, size - 1);
    return last[0] !== NEWLINE;
  } finally {
    await handle.close();
  }
}

class JsonlFileSink implements JournalSink {
  readonly #path: string;
  #ready: Promise<void> | undefined;
  #checked = false;
  /** Dostęp do dysku następuje dopiero przy pierwszej operacji. */
  constructor(path: string) {
    this.#path = path;
  }
  async #ensure(): Promise<void> {
    this.#ready ??= prepare(this.#path);
    await this.#ready;
  }
  /** Pierwszy zapis procesu zamyka wiersz urwany przez poprzedni proces, aby zdarzenie nie skleiło się z nim. */
  async append(line: string): Promise<void> {
    await this.#ensure();
    const lead = !this.#checked && (await endsInsideLine(this.#path)) ? "\n" : "";
    this.#checked = true;
    await appendFile(this.#path, lead + line + "\n", { encoding: "utf8", mode: FILE_MODE });
  }
  async readAll(): Promise<string[]> {
    await this.#ensure();
    try {
      const text = await readFile(this.#path, "utf8");
      return text.split("\n").filter((line) => line.length > 0);
    } catch (failure) {
      if (missing(failure)) return [];
      throw failure;
    }
  }
}

function parseEvent(line: string): EnvelopedEvent | undefined {
  try {
    const event = JSON.parse(line) as EnvelopedEvent | null;
    return typeof event?.seq === "number" ? event : undefined;
  } catch {
    return undefined;
  }
}

class AppendOnlyJournal {
  readonly #sink: JournalSink;
  readonly #events: EnvelopedEvent[] = [];
  #lastSeq = 0;
  #pending: Promise<void> = Promise.resolve();

  constructor(sink: JournalSink = new MemorySink()) {
    this.#sink = sink;
  }

  get lastSeq(): number {
    return this.#lastSeq;
  }

  get size(): number {
    return this.#events.length;
  }

  append(event: EnvelopedEvent): void {
    if (event.seq <= this.#lastSeq) throw new Error(`Journal seq must increase: ${event.seq} <= ${this.#lastSeq}`);
    this.#events.push(event);
    this.#lastSeq = event.seq;
    const line = JSON.stringify(event);
    this.#pending = this.#pending.then(() => this.#sink.append(line));
  }

  flush(): Promise<void> {
    return this.#pending;
  }

  replay(fromSeq = 1, toSeq = Number.MAX_SAFE_INTEGER): readonly EnvelopedEvent[] {
    return this.#events.filter((event) => event.seq >= fromSeq && event.seq <= toSeq);
  }

  at(seq: number): EnvelopedEvent | undefined {
    return this.#events.find((event) => event.seq === seq);
  }

  /** Wiersz urwany przez przerwanie procesu w trakcie zapisu jest pomijany. */
  async load(): Promise<number> {
    const lines = await this.#sink.readAll();
    let loaded = 0;
    for (const line of lines) {
      const event = parseEvent(line);
      if (event === undefined || event.seq <= this.#lastSeq) continue;
      this.#events.push(event);
      this.#lastSeq = event.seq;
      loaded++;
    }
    return loaded;
  }
}

function openJournal(backend: JournalBackend, path: string): AppendOnlyJournal {
  if (backend === "jsonl" && path !== "") return new AppendOnlyJournal(new JsonlFileSink(path));
  return new AppendOnlyJournal(new MemorySink());
}

export { AppendOnlyJournal, MemorySink, JsonlFileSink, openJournal };
export type { JournalSink };
