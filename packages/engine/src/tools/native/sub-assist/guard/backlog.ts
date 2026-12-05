// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/tools/native/sub-assist/guard/backlog.ts
// Responsibility:   Moduł backlog.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { appendFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { isReadEvent } from "./events.ts";
import type { MainEvent } from "./events.ts";

interface Row {
  n: number;
  event: MainEvent;
}

/** Liczba dopisanych wierszy, po której dziennik jest przepisywany bez zdarzeń ocenionych. */
const COMPACT_ROWS = 400;

function parse(line: string): { n?: unknown; event?: unknown; done?: unknown } {
  try {
    const row: unknown = JSON.parse(line);
    return typeof row === "object" && row !== null ? (row as { n?: unknown; event?: unknown; done?: unknown }) : {};
  } catch {
    return {};
  }
}

/** Trwała kolejka zdarzeń nieocenionych jednego asystenta: plik w katalogu okna, jeden proces zapisujący. */
class Backlog {
  readonly #path: string;
  readonly #limit: number;
  readonly #ordinals = new Map<number, number>();
  #next = 1;
  #marked = 0;
  #appended = 0;

  constructor(path: string, limit: number) {
    this.#path = path;
    this.#limit = Math.max(1, limit);
  }

  /** Wiersze czekające: po znaczniku oceny; ponad limit zostają zdarzenia zmieniające i najnowsze odczyty. */
  #rows(): Row[] {
    if (!existsSync(this.#path)) return [];
    const rows: Row[] = [];
    for (const line of readFileSync(this.#path, "utf8").split("\n")) {
      const row = parse(line);
      if (typeof row.done === "number") this.#marked = Math.max(this.#marked, row.done);
      if (typeof row.n === "number" && typeof row.event === "object" && row.event !== null) rows.push({ n: row.n, event: row.event as MainEvent });
    }
    const waiting = rows.filter((row) => row.n > this.#marked);
    let excess = waiting.length - this.#limit;
    return waiting.filter((row) => excess <= 0 || !isReadEvent(row.event) || (excess -= 1) < 0);
  }

  #rewrite(rows: readonly Row[]): void {
    const lines = [JSON.stringify({ done: this.#marked }), ...rows.map((row) => JSON.stringify(row))];
    writeFileSync(this.#path, lines.join("\n") + "\n", { mode: 0o600 });
    this.#appended = 0;
  }

  /** Zdarzenia nieocenione z poprzedniego uruchomienia; wywoływane raz, przed odbiorem strumienia. */
  restore(): MainEvent[] {
    const rows = this.#rows();
    for (const row of rows) this.#ordinals.set(row.event.seq, row.n);
    this.#next = Math.max(this.#marked, ...rows.map((row) => row.n)) + 1;
    if (existsSync(this.#path)) this.#rewrite(rows);
    return rows.map((row) => row.event);
  }

  append(event: MainEvent): void {
    const n = this.#next;
    this.#next += 1;
    this.#ordinals.set(event.seq, n);
    appendFileSync(this.#path, JSON.stringify({ n, event }) + "\n", { mode: 0o600 });
    this.#appended += 1;
    if (this.#appended >= COMPACT_ROWS) this.#rewrite(this.#rows());
  }

  /** Zamyka zakres: zdarzenia do ostatniego z partii zostały ocenione, zgłoszone Operatorowi albo porzucone. */
  mark(events: readonly MainEvent[]): void {
    const last = events.at(-1);
    const n = last === undefined ? undefined : this.#ordinals.get(last.seq);
    if (n === undefined || n <= this.#marked) return;
    this.#marked = n;
    for (const [seq, ordinal] of this.#ordinals) if (ordinal <= n) this.#ordinals.delete(seq);
    appendFileSync(this.#path, JSON.stringify({ done: n }) + "\n", { mode: 0o600 });
    this.#appended += 1;
  }
}

export { COMPACT_ROWS, Backlog };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
