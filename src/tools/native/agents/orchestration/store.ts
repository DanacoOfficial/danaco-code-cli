// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0

import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import type { SessionAccess } from "../../core/index.ts";

interface Identified {
  id: string;
}

/** Rekordy JSON numerowane kolejno w obszarze sesji programu (`<obszar>/<przedrostek>-N.json`). */
class RecordStore<T extends Identified> {
  readonly #session: SessionAccess;
  readonly #area: string;
  readonly #prefix: string;

  constructor(session: SessionAccess, area: string, prefix: string) {
    this.#session = session;
    this.#area = area;
    this.#prefix = prefix;
  }

  path(id: string): string {
    return this.#session.path(this.#area, id + ".json");
  }

  #numbers(): number[] {
    const directory = this.#session.path(this.#area);
    if (!existsSync(directory)) return [];
    const pattern = new RegExp("^" + this.#prefix + "-([0-9]+)\\.json$");
    return readdirSync(directory)
      .map((name) => pattern.exec(name)?.[1])
      .filter((digits): digits is string => digits !== undefined)
      .map(Number)
      .sort((left, right) => left - right);
  }

  nextId(): string {
    return this.#prefix + "-" + ((this.#numbers().at(-1) ?? 0) + 1);
  }

  save(record: T): string {
    return this.#session.write(join(this.#area, record.id + ".json"), JSON.stringify(record, null, 1) + "\n");
  }

  load(id: string): T | undefined {
    const path = this.path(id);
    return existsSync(path) ? (JSON.parse(readFileSync(path, "utf8")) as T) : undefined;
  }

  list(): T[] {
    return this.#numbers()
      .map((number) => this.load(this.#prefix + "-" + number))
      .filter((record): record is T => record !== undefined);
  }
}

export { RecordStore };
export type { Identified };
