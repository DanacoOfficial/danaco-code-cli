// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł kursorów listy zadań. Odpowiada za migawki stron w pamięci procesu, kursory postaci
// `<token>.<pozycja>`, wygasanie po czasie, limit liczby migawek i izolację sesji.

import { randomBytes } from "node:crypto";
import type { Clock } from "../../shared/index.ts";
import { ToolError } from "../tool.ts";

// --- Migawka i strona ---
/** Migawka listy: pozycje, sesja i czas utworzenia w milisekundach zegara. */
interface Snapshot {
  items: string[];
  session: string;
  createdMs: number;
}

/** Strona migawki: pozycje, kursor następnej strony (albo `null`) i liczba wszystkich pozycji. */
interface Page {
  items: string[];
  next: string | null;
  total: number;
}

/** Wzorzec kursora: token i pozycja. */
const CURSOR_RE = /^([A-Za-z0-9_-]{4,32})\.(\d{1,9})$/;

// --- Magazyn migawek ---
/**
 * Migawki stron w pamięci procesu. Migawka starsza niż `ttlS` sekund albo wypchnięta ponad
 * `maxSnapshots` przestaje istnieć; kursor do niej daje błąd `cursor_expired`.
 */
class CursorStore {
  readonly #items = new Map<string, Snapshot>();
  readonly #clock: Clock;
  readonly #ttlS: number;
  readonly #maxSnapshots: number;

  /** Tworzy magazyn kursorów z zegarem, czasem życia migawki i limitem liczby migawek. */
  constructor(clock: Clock, ttlS: number, maxSnapshots: number) {
    this.#clock = clock;
    this.#ttlS = ttlS;
    this.#maxSnapshots = Math.max(1, maxSnapshots);
  }

  /** Zapisuje migawkę i zwraca kursor pierwszej strony (`<token>.0`). */
  put(items: string[], session: string): string {
    this.#expire();
    const token = randomBytes(9).toString("base64url");
    this.#items.set(token, { items: [...items], session, createdMs: this.#clock.now() });
    while (this.#items.size > this.#maxSnapshots) this.#items.delete(this.#items.keys().next().value!);
    return token + ".0";
  }

  /** Rozbija kursor na token i pozycję; zła postać to błąd `cursor_expired`. */
  static split(cursor: unknown): [string, number] {
    const match = typeof cursor === "string" ? CURSOR_RE.exec(cursor) : null;
    if (!match) throw new ToolError("cursor_expired", "The cursor has an invalid form; repeat the query without the cursor field.");
    return [match[1]!, Number(match[2])];
  }

  /** Strona migawki od pozycji z kursora; brak, wygaśnięcie albo inna sesja to `cursor_expired`. */
  page(cursor: string, size: number, session: string): Page {
    const [token, start] = CursorStore.split(cursor);
    this.#expire();
    const record = this.#items.get(token);
    if (!record || (record.session && session && record.session !== session)) throw new ToolError("cursor_expired", "The cursor has expired or does not exist; repeat the query without the cursor field.");
    const end = start + Math.max(1, size);
    return { items: record.items.slice(start, end), next: end < record.items.length ? token + "." + end : null, total: record.items.length };
  }

  /** Usuwa migawki starsze niż czas życia. */
  #expire(): void {
    const now = this.#clock.now();
    for (const [token, record] of this.#items) if (now - record.createdMs > this.#ttlS * 1000) this.#items.delete(token);
  }
}

export { CursorStore, CURSOR_RE };
export type { Snapshot, Page };
