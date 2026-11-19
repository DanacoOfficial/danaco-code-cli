// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Migawki stronicowania raportu dla kursorów `<id>.<pozycja>`.

import { randomBytes } from "node:crypto";
import { ToolError } from "../tool.ts";

/** Zapisana migawka: pozycje, metadane, sesja i chwila utworzenia (ms). */
interface SnapshotRecord {
  items: unknown[];
  meta: Record<string, unknown>;
  session: string;
  created: number;
}

/** Granice magazynu: czas życia (s) i liczba migawek. */
interface SnapshotLimits {
  ttlS: number;
  max: number;
}

/** Kursor: identyfikator migawki i pozycja strony. */
const CURSOR_PATTERN = /^([A-Za-z0-9_-]{4,32})\.(\d{1,9})$/;

/** Magazyn migawek; nieważny kursor daje `cursor_expired`. */
class SnapshotStore {
  readonly #items = new Map<string, SnapshotRecord>();

  put(items: unknown[], meta: Record<string, unknown>, session: string, now: number, limits: SnapshotLimits): string {
    this.#expire(now, limits.ttlS);
    const snapshot = randomBytes(9).toString("base64url");
    this.#items.set(snapshot, { items: [...items], meta: { ...meta }, session, created: now });
    while (this.#items.size > Math.max(1, limits.max)) {
      const oldest = this.#items.keys().next().value;
      if (oldest === undefined) break;
      this.#items.delete(oldest);
    }
    return snapshot + ".0";
  }

  /** Rozbija kursor; zła postać to `cursor_expired`. */
  static splitCursor(cursor: unknown): { snapshot: string; start: number } {
    const match = typeof cursor === "string" ? CURSOR_PATTERN.exec(cursor) : null;
    if (match === null || match[1] === undefined || match[2] === undefined)
      throw new ToolError("cursor_expired", "Cursor has an invalid form; repeat the call without the cursor field.");
    return { snapshot: match[1], start: Number.parseInt(match[2], 10) };
  }

  /** Migawka kursora albo błąd `cursor_expired`. */
  get(cursor: unknown, session: string, now: number, limits: SnapshotLimits): SnapshotRecord {
    const { snapshot } = SnapshotStore.splitCursor(cursor);
    this.#expire(now, limits.ttlS);
    const record = this.#items.get(snapshot);
    if (record === undefined || (record.session !== "" && session !== "" && record.session !== session))
      throw new ToolError("cursor_expired", "Cursor has expired or does not exist; repeat the call without the cursor field.");
    return record;
  }

  /** Strona migawki od pozycji kursora: pozycje, następny kursor i liczba pozycji. */
  page(cursor: unknown, size: number, session: string, now: number, limits: SnapshotLimits): { items: unknown[]; next: string; total: number } {
    const record = this.get(cursor, session, now, limits);
    const { snapshot, start } = SnapshotStore.splitCursor(cursor);
    const end = start + Math.max(1, size);
    const next = end < record.items.length ? snapshot + "." + end : "";
    return { items: record.items.slice(start, end), next, total: record.items.length };
  }

  /** Liczba migawek w pamięci. */
  size(): number {
    return this.#items.size;
  }

  #expire(now: number, ttlS: number): void {
    for (const [key, record] of this.#items) if (now - record.created > ttlS * 1000) this.#items.delete(key);
  }
}

/** Wspólny magazyn migawek procesu. */
const SNAPSHOTS = new SnapshotStore();

export { SnapshotStore, SNAPSHOTS };
export type { SnapshotRecord, SnapshotLimits };
