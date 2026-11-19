// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Dziennik zdarzeń sesji tylko do dopisywania, z magazynem w pamięci albo w pliku JSONL oraz
// ponownym wczytaniem zapisanych zdarzeń.

import { appendFile, mkdir, readFile } from "node:fs/promises";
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

class JsonlFileSink implements JournalSink {
  readonly #path: string;
  #ready: Promise<void> | undefined;
  /** Dostęp do dysku następuje dopiero przy pierwszej operacji. */
  constructor(path: string) {
    this.#path = path;
  }
  async #ensure(): Promise<void> {
    this.#ready ??= mkdir(dirname(this.#path), { recursive: true }).then(() => undefined);
    await this.#ready;
  }
  async append(line: string): Promise<void> {
    await this.#ensure();
    await appendFile(this.#path, line + "\n", "utf8");
  }
  async readAll(): Promise<string[]> {
    await this.#ensure();
    try {
      const text = await readFile(this.#path, "utf8");
      return text.split("\n").filter((line) => line.length > 0);
    } catch (failure) {
      if ((failure as NodeJS.ErrnoException).code === "ENOENT") return [];
      throw failure;
    }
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

  async load(): Promise<number> {
    const lines = await this.#sink.readAll();
    let loaded = 0;
    for (const line of lines) {
      const event = JSON.parse(line) as EnvelopedEvent;
      if (event.seq <= this.#lastSeq) continue;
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
