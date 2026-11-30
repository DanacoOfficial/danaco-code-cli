// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: service/chat-gate (sektor service Danaco Code).
// Odpowiedzialność: moduł obsługuje ciszę czatu sterowaną plikiem `chat-gate.json`. Gdy cisza jest
//   włączona, tekst modelu nie jest przekazywany do klienta, natomiast wywołania narzędzi przechodzą
//   bez zmian. Moduł udostępnia klasę odczytującą stan ciszy oraz filtr wierszy protokołu ukrywający
//   tekst w czasie ciszy.
// Zależności: funkcje `readFileSync` oraz `statSync` z modułu `node:fs`.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { readFileSync, statSync } from "node:fs";

/**
 * Stan ciszy czatu odczytany z pliku konfiguracyjnego. Pole `silent` włącza ciszę, a pole
 * `reply_until` wyznacza znacznik czasu w sekundach epoki, do którego cisza jest zniesiona.
 */
interface GateState {
  silent?: boolean;
  reply_until?: number;
}

/**
 * Odczyt stanu ciszy czatu z pliku konfiguracyjnego. Plik jest odczytywany ponownie dopiero po
 * upływie zadanego okresu i po zmianie czasu modyfikacji; brak pliku znosi ciszę, a nieczytelna
 * treść zachowuje poprzedni stan.
 */
class ChatGate {
  private checked = Number.NEGATIVE_INFINITY;
  private mtime: number | undefined;
  private data: GateState = {};

  /**
   * Tworzy odczyt ciszy czatu dla zadanego pliku konfiguracyjnego.
   *
   * @param path Ścieżka pliku stanu ciszy czatu.
   * @param now Funkcja zwracająca bieżący czas rzeczywisty w milisekundach.
   * @param monotonic Funkcja zwracająca monotoniczny znacznik czasu w milisekundach.
   * @param checkMs Minimalny odstęp między kolejnymi odczytami pliku w milisekundach.
   */
  constructor(
    private readonly path: string,
    private readonly now: () => number,
    private readonly monotonic: () => number,
    private readonly checkMs: number,
  ) {}

  /**
   * Odświeża stan ciszy, odczytując plik konfiguracyjny, gdy upłynął zadany odstęp oraz zmienił się
   * czas modyfikacji pliku. Brak pliku zeruje stan, a błąd odczytu lub analizy zachowuje stan
   * poprzedni.
   */
  private refresh(): void {
    const moment = this.monotonic();
    if (moment - this.checked < this.checkMs) return;
    this.checked = moment;
    let mtime: number;
    try {
      mtime = statSync(this.path).mtimeMs;
    } catch {
      this.mtime = undefined;
      this.data = {};
      return;
    }
    if (mtime === this.mtime) return;
    try {
      const parsed: unknown = JSON.parse(readFileSync(this.path, "utf8"));
      this.data = typeof parsed === "object" && parsed !== null ? (parsed as GateState) : {};
      this.mtime = mtime;
    } catch {
      return;
    }
  }

  /**
   * Informuje, czy cisza czatu jest obecnie aktywna. Okno odpowiedzi wyznaczone polem `reply_until`
   * w sekundach epoki znosi ciszę do upływu wskazanego znacznika czasu.
   *
   * @returns Wartość prawda, gdy cisza czatu jest aktywna i tekst modelu nie powinien trafić do
   *   klienta.
   */
  closed(): boolean {
    if (!this.path) return false;
    this.refresh();
    if (!this.data.silent) return false;
    const until = this.data.reply_until;
    return !(typeof until === "number" && this.now() / 1000 <= until);
  }
}

/** Wiersz protokołu w postaci rekordu pól o nazwach łańcuchowych. */
type Row = Record<string, unknown>;

/**
 * Blok tekstu rozpoczęty w ciszy pozostaje ukryty do końca, nawet gdy cisza się skończy w trakcie,
 * żeby klient nie dostał przyrostów bloku bez jego początku. Zwraca `undefined`, gdy wiersz znika.
 */
function createChatFilter(gate: ChatGate): (row: Row) => Row | undefined {
  const hidden = new Set<unknown>();
  return (row) => {
    if (row.type === "stream_event") {
      const event = (row.event ?? {}) as Row;
      const continues = event.type === "content_block_delta" || event.type === "content_block_stop";
      if (hidden.has(event.index) && continues) {
        if (event.type === "content_block_stop") hidden.delete(event.index);
        return undefined;
      }
      const block = (event.content_block ?? {}) as Row;
      if (event.type === "content_block_start" && block.type === "text" && gate.closed()) {
        hidden.add(event.index);
        return undefined;
      }
      return row;
    }
    if (row.type === "result") {
      const text = typeof row.result === "string" && row.result !== "";
      return text && gate.closed() ? { ...row, result: "" } : row;
    }
    if (row.type !== "assistant") return row;
    const message = row.message as { content?: unknown } | undefined;
    if (!Array.isArray(message?.content) || !gate.closed()) return row;
    const kept = message.content.filter((block: Row) => block?.type !== "text");
    if (kept.length === message.content.length) return row;
    return kept.length > 0 ? { ...row, message: { ...message, content: kept } } : undefined;
  };
}

export { ChatGate, createChatFilter };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
