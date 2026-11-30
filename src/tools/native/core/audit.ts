// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: audit (sektor narzędzi natywnych Danaco Code).
// Odpowiedzialność: moduł prowadzi dziennik audytu sesji w formacie JSON Lines, wyłącznie dopisywany i
//   zabezpieczony łańcuchem skrótów kryptograficznych, w którym każdy wiersz wskazuje skrót wiersza
//   poprzedniego. Maskuje dane wrażliwe w zapisywanych zdarzeniach oraz udostępnia weryfikację
//   nienaruszalności łańcucha skrótów.
// Zależności: moduły środowiska uruchomieniowego `node:crypto` i `node:fs`, funkcja znacznika czasu i
//   kontrakt zegara, maskowanie danych wrażliwych z modułu maskowania oraz magazyn plików sesji.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { createHash } from "node:crypto";
import { statSync } from "node:fs";
import { isoStamp } from "./clock.ts";
import type { Clock } from "./clock.ts";
import { mask } from "./mask.ts";
import type { MaskSettings } from "./mask.ts";
import type { SessionStore } from "./session.ts";

/** Nazwa pliku dziennika audytu w obszarze sesji narzędzi natywnych. */
const AUDIT_FILE = "audit.jsonl";
/** Skrót początkowy łańcucha audytu, wskazywany przez pierwszy zapisany wiersz dziennika. */
const GENESIS = "0".repeat(64);

/** Orzeczenie weryfikacji dziennika: poprawność łańcucha, liczba wierszy oraz położenie pierwszego naruszenia. */
interface AuditVerdict {
  ok: boolean;
  records: number;
  /** Numer pierwszego wiersza (od 1) z zerwanym łańcuchem albo `null`. */
  brokenAt: number | null;
}

/** Skrót wiersza dziennika: SHA-256 z poprzedniego skrótu i treści wiersza bez pola `hash`. */
function digest(previous: string, body: string): string {
  return createHash("sha256").update(previous + "\n" + body, "utf8").digest("hex");
}

function maskStrings(value: unknown, settings: MaskSettings): unknown {
  if (typeof value === "string") return mask(value, settings);
  if (Array.isArray(value)) return value.map((item) => maskStrings(item, settings));
  if (typeof value === "object" && value !== null)
    return Object.fromEntries(Object.entries(value as Record<string, unknown>).map(([key, item]) => [key, maskStrings(item, settings)]));
  return value;
}

function sizeOf(path: string): number {
  try {
    return statSync(path).size;
  } catch {
    return 0;
  }
}

/** Sprawdza łańcuch skrótów dziennika: każdy wiersz wskazuje skrót poprzedniego. */
function verifyAudit(text: string): AuditVerdict {
  let previous = GENESIS;
  const lines = text.split("\n").filter((line) => line !== "");
  for (const [index, line] of lines.entries()) {
    try {
      const record = JSON.parse(line) as Record<string, unknown>;
      const { hash, ...body } = record;
      if (body["prev"] !== previous || hash !== digest(previous, JSON.stringify(body))) return { ok: false, records: lines.length, brokenAt: index + 1 };
      previous = hash;
    } catch {
      return { ok: false, records: lines.length, brokenAt: index + 1 };
    }
  }
  return { ok: true, records: lines.length, brokenAt: null };
}

/** Dziennik audytu sesji: wyłącznie dopisywany, z łańcuchem skrótów; zapis nie zgłasza wyjątku. */
class AuditLog {
  readonly #store: SessionStore;
  readonly #clock: Clock;
  readonly #settings: MaskSettings;
  #previous = GENESIS;
  #sequence = 0;
  #size = -1;

  constructor(store: SessionStore, clock: Clock, settings: MaskSettings) {
    this.#store = store;
    this.#clock = clock;
    this.#settings = settings;
  }

  /** Zwraca bezwzględną ścieżkę pliku dziennika audytu w obszarze sesji. */
  get path(): string {
    return this.#store.path(AUDIT_FILE);
  }

  /**
   * Dopisuje zdarzenie do dziennika audytu, uzupełniając je o numer kolejny, znacznik czasu i
   * identyfikator sesji, maskując dane wrażliwe oraz dowiązując wiersz do skrótu wiersza poprzedniego.
   *
   * @param event Zdarzenie audytu w postaci mapy właściwości.
   * @remarks Niepowodzenie zapisu jest pochłaniane, aby dziennik audytu nie przerywał obsługi wywołania.
   */
  append(event: Record<string, unknown>): void {
    try {
      this.#synchronize();
      this.#sequence += 1;
      const body = { seq: this.#sequence, ts: isoStamp(this.#clock.now()), session: this.#store.id, ...(maskStrings(event, this.#settings) as object), prev: this.#previous };
      const hash = digest(this.#previous, JSON.stringify(body));
      const target = this.#store.append(AUDIT_FILE, JSON.stringify({ ...body, hash }) + "\n");
      this.#previous = hash;
      this.#size = sizeOf(target);
    } catch {
      return;
    }
  }

  /** Dociąga koniec łańcucha, gdy plik zmienił inny proces albo dziennik jest otwierany. */
  #synchronize(): void {
    const size = sizeOf(this.path);
    if (size === this.#size) return;
    const lines = (this.#store.read(AUDIT_FILE) ?? "").split("\n").filter((line) => line !== "");
    const last = lines.at(-1);
    if (last === undefined) return;
    const record = JSON.parse(last) as { hash?: unknown; seq?: unknown };
    if (typeof record.hash === "string") this.#previous = record.hash;
    if (typeof record.seq === "number") this.#sequence = record.seq;
  }
}

export { AUDIT_FILE, GENESIS as AUDIT_GENESIS, digest as auditDigest, AuditLog, verifyAudit };
export type { AuditVerdict };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
