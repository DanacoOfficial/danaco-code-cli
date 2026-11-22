// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: service/commands (sektor service Danaco Code).
// Odpowiedzialność: moduł rozpoznaje i wykonuje polecenia lokalne rozpoczynające się znakiem ukośnika.
//   Polecenie lokalne jest wykonywane bez uruchamiania tury modelu, natomiast tekst nierozpoznany
//   jako polecenie jest przekazywany do modelu bez zmian.
// Zależności: typy `Command`, `CommandContext` oraz `CommandEffect` z modułu poleceń.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import type { Command, CommandContext, CommandEffect } from "../commands/index.ts";

/**
 * Rejestr poleceń lokalnych. Metoda `list` zwraca pełną listę zarejestrowanych poleceń, a metoda
 * `parse` rozdziela tekst wejściowy na dopasowane polecenie i jego argumenty albo zwraca wartość
 * niezdefiniowaną, gdy tekst nie odpowiada żadnemu poleceniu.
 */
interface CommandRegistry {
  list(): Command[];
  parse(input: string): { command: Command; args: string } | undefined;
}

/**
 * Wynik wykonania polecenia lokalnego. Wariant `output` zawiera tekst wyniku, opcjonalny efekt
 * polecenia oraz opcjonalny model widoku; wariant `prompt` zawiera tekst, który zostaje przekazany
 * do modelu jako treść tury.
 */
type CommandOutcome =
  | { kind: "output"; text: string; effect: CommandEffect | undefined; view?: unknown }
  | { kind: "prompt"; text: string };

/**
 * Rozpoznaje i wykonuje polecenie lokalne zawarte w tekście wejściowym.
 *
 * Tekst, który po usunięciu początkowych białych znaków nie rozpoczyna się znakiem ukośnika albo nie
 * odpowiada żadnemu zarejestrowanemu poleceniu, nie jest obsługiwany i funkcja zwraca wartość
 * niezdefiniowaną. Polecenie o rodzaju `prompt` zwraca tekst przeznaczony do przekazania modelowi,
 * a pozostałe polecenia zwracają tekst wyniku wraz z opcjonalnym efektem i modelem widoku.
 *
 * @param registry Rejestr poleceń lokalnych użyty do dopasowania tekstu.
 * @param text Tekst wejściowy pochodzący od użytkownika.
 * @param context Kontekst wykonania przekazywany do obsługi polecenia.
 * @returns Wynik wykonania polecenia albo wartość niezdefiniowaną, gdy tekst nie jest poleceniem.
 */
async function runCommand(
  registry: CommandRegistry,
  text: string,
  context: CommandContext,
): Promise<CommandOutcome | undefined> {
  if (!text.trimStart().startsWith("/")) return undefined;
  const parsed = registry.parse(text);
  if (!parsed) return undefined;
  const result = await parsed.command.run(parsed.args, context);
  if (parsed.command.kind === "prompt") return { kind: "prompt", text: result.text };
  return { kind: "output", text: result.text, effect: result.effect, ...(result.view === undefined ? {} : { view: result.view }) };
}

export { runCommand };
export type { CommandRegistry, CommandOutcome };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
