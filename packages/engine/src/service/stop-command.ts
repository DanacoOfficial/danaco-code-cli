// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/service/stop-command.ts
// Responsibility:   moduł rozpoznaje polecenie `/STOP` przerywające trwającą turę i wyznacza tekst towarzyszący przerwaniu. Gdy polecenie nie zawiera dalszej treści, zwracany jest standardowy komunikat o zatrzymaniu bieżącego działania.
// Dependencies:     brak zależności zewnętrznych.
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

/** Wyrażenie regularne dopasowujące polecenie `/STOP` wraz z opcjonalną treścią następującą po nim. */
const STOP_COMMAND = /^\s*\/(?:[\w.-]+:)?stop(?:\s+([\s\S]*))?$/i;

/** Standardowy komunikat zwracany, gdy polecenie `/STOP` nie zawiera dalszej treści. */
const STOP_EMPTY_TEXT =
  "[DANACO_SESSION_NOTICE] Danaco Agent 5.0: Danaco Official stopped the current work with the " +
  "command `/STOP` and gave no further text. Wait for the next message of Danaco Official.\n" +
  "Danaco Official zatrzymał bieżące działanie poleceniem `/STOP` i nie podał dalszej treści. " +
  "Należy oczekiwać na kolejną wiadomość Danaco Official.";

/**
 * Rozpoznaje polecenie `/STOP` w tekście wejściowym i zwraca tekst towarzyszący przerwaniu.
 *
 * @param text Tekst wejściowy pochodzący od użytkownika.
 * @returns Treść podana po poleceniu, standardowy komunikat przy jej braku albo wartość
 *   niezdefiniowaną, gdy tekst nie jest poleceniem `/STOP`.
 */
function stopText(text: string): string | undefined {
  const match = STOP_COMMAND.exec(text);
  if (!match) return undefined;
  const rest = (match[1] ?? "").trim();
  return rest || STOP_EMPTY_TEXT;
}

export { STOP_EMPTY_TEXT, stopText };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
