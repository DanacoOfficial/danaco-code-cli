// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: baseline (sektor cache Danaco Code).
// Odpowiedzialność: moduł utrwala odcisk ostatniego żądania każdego toru w pliku katalogu
//   sesji oraz odczytuje go z powrotem, stanowiąc punkt odniesienia diagnozy chybień bufora po
//   wznowieniu sesji; wpisy o nieoczekiwanej strukturze są pomijane.
// Zależności: funkcje odczytu i zapisu plików ze środowiska wykonawczego, typ `Ttl` z modułu
//   konfiguracji sektora oraz typ `RequestFingerprint` z modułu diagnozy chybień.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { readFileSync, writeFileSync } from "node:fs";
import type { Ttl } from "./keys.ts";
import type { RequestFingerprint } from "./miss-diagnosis.ts";

/**
 * Zapamiętany stan toru. Pole `print` zawiera odcisk ostatniego żądania, `read` liczbę tokenów
 * odczytanych z bufora, `at` znacznik czasu utrwalenia, a `ttl` czas życia przypisany żądaniu.
 */
interface LaneState {
  print: RequestFingerprint;
  read: number;
  at: number;
  ttl: Ttl;
}

/** Nazwa pliku, w którym utrwalany jest stan torów w katalogu sesji. */
const BASELINE_FILE = "cache-baseline.json";

/**
 * Weryfikuje, czy wartość ma strukturę zapamiętanego stanu toru.
 *
 * @param value Wartość odczytana z utrwalonego pliku stanu.
 * @returns Wartość prawda, gdy struktura wartości odpowiada stanowi toru.
 */
function isLaneState(value: unknown): value is LaneState {
  if (typeof value !== "object" || value === null) return false;
  const row = value as Partial<LaneState>;
  const print = row.print as Partial<RequestFingerprint> | undefined;
  return (
    typeof row.read === "number" &&
    typeof row.at === "number" &&
    (row.ttl === "5m" || row.ttl === "1h") &&
    typeof print?.systemHash === "string" &&
    typeof print.toolsHash === "string" &&
    Array.isArray(print.messageHashes) &&
    Array.isArray(print.toolNames)
  );
}

/**
 * Odczytuje utrwalony stan torów z pliku punktu odniesienia. Wpisy o nieoczekiwanej strukturze
 * oraz niepowodzenie odczytu nie przerywają działania; w takich przypadkach wynik jest odpowiednio
 * pomniejszony albo pusty.
 *
 * @param path Ścieżka pliku punktu odniesienia.
 * @returns Odwzorowanie identyfikatora toru na zapamiętany stan toru.
 */
function readBaseline(path: string): Map<string, LaneState> {
  const lanes = new Map<string, LaneState>();
  try {
    const parsed: unknown = JSON.parse(readFileSync(path, "utf8"));
    if (typeof parsed !== "object" || parsed === null) return lanes;
    for (const [lane, state] of Object.entries(parsed as Record<string, unknown>)) if (isLaneState(state)) lanes.set(lane, state);
  } catch {
    return lanes;
  }
  return lanes;
}

/**
 * Utrwala stan torów w pliku punktu odniesienia z prawami dostępu ograniczonymi do konta pliku.
 * Niepowodzenie zapisu nie przerywa obsługi żądania.
 *
 * @param path Ścieżka pliku punktu odniesienia.
 * @param lanes Odwzorowanie identyfikatora toru na stan toru przeznaczony do utrwalenia.
 * @returns Wartość prawda, gdy zapis zakończył się powodzeniem; w przeciwnym przypadku fałsz.
 */
function writeBaseline(path: string, lanes: ReadonlyMap<string, LaneState>): boolean {
  try {
    writeFileSync(path, JSON.stringify(Object.fromEntries(lanes)), { mode: 0o600 });
    return true;
  } catch {
    return false;
  }
}

export { BASELINE_FILE, readBaseline, writeBaseline };
export type { LaneState };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------

// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe produktu Danaco Code udostępniane na warunkach licencji własnościowej;
// redystrybucja oraz modyfikacja bez pisemnej zgody podmiotu uprawnionego są zabronione.
// Wsparcie: support@danaco-group.pl.
// Koniec pliku.
