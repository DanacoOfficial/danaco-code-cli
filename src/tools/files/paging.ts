// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł stronicowania i skrótów wyniku. Odpowiada za etag treści, odpowiedź „bez zmian”,
// migawki list dla kursorów `ID.N` (TTL, limit liczby, przynależność do sesji) oraz za
// mieszczenie wierszy strony w budżecie znaków.

import { createHash, randomBytes } from "node:crypto";
import { ToolError } from "../tool.ts";

// --- Etag treści ---
/** Pierwsze `length` znaków sha256 treści (napis albo bajty). */
function etag(content: string | Uint8Array, length: number): string {
  const digest = createHash("sha256");
  digest.update(typeof content === "string" ? Buffer.from(content, "utf-8") : content);
  return digest.digest("hex").slice(0, Math.max(4, Math.min(64, length)));
}

/** Czy skrót podany przez wywołującego zgadza się ze skrótem bieżącej treści. */
function isUnchanged(unchangedSince: unknown, current: string): boolean {
  return typeof unchangedSince === "string" && unchangedSince.trim().length > 0 && unchangedSince.trim() === current;
}

/** Pełny sha256 bajtów albo napisu w zapisie szesnastkowym. */
function sha256Hex(content: string | Uint8Array): string {
  return createHash("sha256").update(typeof content === "string" ? Buffer.from(content, "utf-8") : content).digest("hex");
}

// --- Migawki list dla kursorów ---
/** Migawka strony: pozycje, opis renderu i przynależność do sesji. */
interface Snapshot {
  items: unknown[];
  meta: Record<string, unknown>;
  session: string;
  created: number;
}

/** Wygasły, nieznany albo źle zapisany kursor. */
function cursorExpired(message = "cursor expired or unknown; repeat the query without the cursor field"): ToolError {
  return new ToolError("cursor_expired", message);
}

/**
 * Pamięć migawek wyniku dla kursorów. Migawka wypchnięta limitem albo starsza niż TTL znika;
 * kursor z innej sesji jest odrzucany jak wygasły.
 */
class SnapshotStore {
  readonly #items = new Map<string, Snapshot>();
  #ttlMs: number;
  #max: number;

  /** Ustawia czas życia migawek w sekundach i ich najwyższą liczbę. */
  constructor(ttlS: number, max: number) {
    this.#ttlMs = ttlS * 1000;
    this.#max = Math.max(1, max);
  }

  /** Aktualizuje limity po ponownym odczycie ustawień. */
  configure(ttlS: number, max: number): void {
    this.#ttlMs = ttlS * 1000;
    this.#max = Math.max(1, max);
  }

  /** Usuwa migawki kursorów starsze niż czas życia. */
  #expire(now: number): void {
    for (const [key, value] of this.#items) if (now - value.created > this.#ttlMs) this.#items.delete(key);
  }

  /** Zapisuje migawkę i zwraca kursor pierwszej strony (`<id>.0`). */
  put(items: unknown[], meta: Record<string, unknown>, session: string, now: number): string {
    this.#expire(now);
    const id = randomBytes(9).toString("base64url");
    this.#items.set(id, { items: [...items], meta: { ...meta }, session, created: now });
    while (this.#items.size > this.#max) {
      const oldest = this.#items.keys().next().value;
      if (oldest === undefined) break;
      this.#items.delete(oldest);
    }
    return id + ".0";
  }

  /**
   * Rozkłada kursor na identyfikator migawki i pozycję początkową; zła postać to `cursor_expired`.
   */
  static splitCursor(cursor: unknown): [string, number] {
    const match = typeof cursor === "string" ? /^([A-Za-z0-9_-]{4,32})\.(\d{1,9})$/.exec(cursor) : null;
    if (match === null) throw cursorExpired("cursor has an invalid form; repeat the query without the cursor field");
    return [match[1]!, Number(match[2])];
  }

  /** Migawka kursora albo `cursor_expired` (brak, wygasła, inna sesja, zła postać). */
  get(cursor: string, session: string, now: number): Snapshot {
    const [id] = SnapshotStore.splitCursor(cursor);
    this.#expire(now);
    const record = this.#items.get(id);
    if (record === undefined || (record.session !== "" && session !== "" && record.session !== session)) throw cursorExpired();
    return record;
  }

  /** Liczba migawek w pamięci (do testów). */
  size(): number {
    return this.#items.size;
  }
}

// --- Mieszczenie wierszy w budżecie znaków ---
/** Ile początkowych wierszy mieści się w `maxChars` razem z separatorami; co najmniej jeden. */
function fitLines(lines: readonly string[], maxChars: number): number {
  let used = 0;
  for (let index = 0; index < lines.length; index++) {
    used += lines[index]!.length + (index > 0 ? 1 : 0);
    if (used > maxChars) return Math.max(index, 1);
  }
  return lines.length;
}

/** Wynik strony listy: pokazane wiersze, linie sterujące i kursor następnej strony. */
interface Page {
  shown: string[];
  control: string[];
  cursor: string;
}

/** Opis strony do wyliczenia: pozycje, przesunięcie, limit, etykieta narzędzia i render. */
interface PageRequest {
  items: unknown[];
  offset: number;
  limit: number;
  label: string;
  render?: ((item: unknown) => string) | undefined;
  renderMeta?: Record<string, unknown> | undefined;
  cursor?: string | undefined;
  session: string;
  now: number;
  budget: number;
}

/** Renderuje wiersze leniwie: kolejny wpis dopiero, gdy poprzednie zmieściły się w budżecie. */
function renderPage(window: unknown[], render: (item: unknown) => string, maxChars: number): string[] {
  const rows: string[] = [];
  let used = 0;
  for (const item of window) {
    const row = render(item);
    used += row.length + (rows.length > 0 ? 1 : 0);
    if (used > maxChars && rows.length > 0) break;
    rows.push(row);
  }
  return rows;
}

/**
 * Strona wyniku listowego. Kursor z poprzedniej odpowiedzi czyta migawkę bez ponownego
 * przeszukiwania; przy ucięciu powstaje migawka z kursorem i linia `…[+NL, cursor=…]`.
 */
function pageItems(store: SnapshotStore, request: PageRequest, restoreRender?: (meta: Record<string, unknown>) => (item: unknown) => string): Page {
  let { items, render } = request;
  let start = Math.max(request.offset, 0);
  let snapshotId = "";
  let meta: Record<string, unknown> = { tool: request.label };
  if (request.cursor !== undefined && request.cursor !== "") {
    const snapshot = store.get(request.cursor, request.session, request.now);
    items = snapshot.items;
    meta = snapshot.meta;
    if (restoreRender !== undefined && typeof meta["render"] === "object" && meta["render"] !== null)
      render = restoreRender(meta["render"] as Record<string, unknown>);
    [snapshotId, start] = SnapshotStore.splitCursor(request.cursor);
  }
  const window = request.limit > 0 ? items.slice(start, start + request.limit) : items.slice(start);
  const shown = render !== undefined ? renderPage(window, render, request.budget) : (window as string[]).slice(0, fitLines(window as string[], request.budget));
  const end = start + shown.length;
  if (end >= items.length) return { shown, control: [], cursor: "" };
  if (render !== undefined && request.renderMeta !== undefined) meta = { tool: request.label, render: request.renderMeta };
  const id = snapshotId !== "" ? snapshotId : store.put(items, meta, request.session, request.now).split(".")[0]!;
  const cursor = id + "." + end;
  return { shown, control: ["…[+" + (items.length - end) + "L, cursor=" + cursor + "]"], cursor };
}

export { SnapshotStore, etag, isUnchanged, sha256Hex, fitLines, pageItems, renderPage, cursorExpired };
export type { Page, PageRequest, Snapshot };
