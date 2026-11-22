// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: service/side-question (sektor service Danaco Code).
// Odpowiedzialność: moduł obsługuje pytanie poboczne rozstrzygane w osobnym rozwidleniu sesji, aby
//   nie naruszać głównej rozmowy. Przygotowuje argumenty wywołania rozwidlenia, wydobywa tekst
//   odpowiedzi z jego wyniku oraz obsługuje żądanie sterujące `side_question`.
// Zależności: typ `ControlResult` z modułu sterowania sektora service.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import type { ControlResult } from "./control.ts";

/** Domyślny limit tur rozwidlenia obsługującego pytanie poboczne. */
const MAX_TURNS = 40;

/**
 * Flagi wiersza poleceń pomijane w rozwidleniu wraz z liczbą ich argumentów wartościowych. Wartość
 * zero oznacza flagę bez argumentu, a wartość jeden flagę z jednym argumentem następującym po niej.
 */
const DROPPED_FLAGS: Record<string, number> = {
  "--output-format": 1,
  "--input-format": 1,
  "--permission-prompt-tool": 1,
  "--session-id": 1,
  "--name": 1,
  "--thinking-display": 1,
  "--max-turns": 1,
  "--resume": 1,
  "-r": 1,
  "--verbose": 0,
  "--include-partial-messages": 0,
  "--replay-user-messages": 0,
  "--print": 0,
  "-p": 0,
  "--continue": 0,
  "-c": 0,
  "--fork-session": 0,
};

/**
 * Buduje listę argumentów wywołania rozwidlenia obsługującego pytanie poboczne.
 *
 * Flagi strumienia oraz tożsamości sesji są pomijane, a do pozostałych argumentów dołączane są
 * flagi wymuszające tryb jednorazowego wyniku, wznowienie wskazanej sesji w rozwidleniu oraz limit
 * tur. Pytanie jest przekazywane do rozwidlenia na wejściu, a nie w argumentach.
 *
 * @param args Argumenty wiersza poleceń sesji głównej.
 * @param session Identyfikator sesji wznawianej w rozwidleniu.
 * @param maxTurns Limit tur rozwidlenia; domyślnie wartość `MAX_TURNS`.
 * @returns Lista argumentów wywołania rozwidlenia.
 */
function sideQuestionArguments(
  args: readonly string[],
  session: string,
  maxTurns = MAX_TURNS,
): string[] {
  const kept: string[] = [];
  for (let index = 0; index < args.length; index++) {
    const argument = args[index] ?? "";
    const name = argument.split("=", 1)[0] ?? "";
    const drop = Object.hasOwn(DROPPED_FLAGS, name) ? DROPPED_FLAGS[name] : undefined;
    if (drop !== undefined) {
      index += argument.includes("=") ? 0 : drop;
      continue;
    }
    kept.push(argument);
  }
  return [
    ...kept,
    "--print",
    "--resume",
    session,
    "--fork-session",
    "--output-format",
    "json",
    `--max-turns=${maxTurns}`,
  ];
}

/**
 * Wydobywa tekst odpowiedzi z wyjścia standardowego rozwidlenia.
 *
 * Wyjście jest przeglądane od ostatniego wiersza; pierwszy poprawny wiersz wyniku dostarcza tekst
 * odpowiedzi. Brak wyniku skutkuje pustym łańcuchem znaków.
 *
 * @param stdout Wyjście standardowe rozwidlenia w formacie wierszów JSON.
 * @returns Tekst odpowiedzi albo pusty łańcuch znaków, gdy wynik nie zawiera tekstu.
 */
function sideQuestionAnswer(stdout: string): string {
  const lines = stdout.trim().split("\n");
  for (let index = lines.length - 1; index >= 0; index--) {
    try {
      const row = JSON.parse(lines[index] ?? "") as { type?: string; result?: unknown };
      if (row.type === "result") return typeof row.result === "string" ? row.result : "";
    } catch {
      continue;
    }
  }
  return "";
}

/**
 * Wynik wykonania rozwidlenia. Pole `stdout` zawiera wyjście standardowe, a opcjonalne pole
 * `failure` opis niepowodzenia wykonania.
 */
interface ForkOutcome {
  stdout: string;
  failure?: string;
}

/** Wykonawca rozwidlenia przyjmujący treść wejścia i argumenty oraz zwracający wynik wykonania. */
type ForkRunner = (input: string, args: readonly string[]) => Promise<ForkOutcome>;

/**
 * Obsługuje żądanie sterujące `side_question`.
 *
 * Brak wykonawcy rozwidlenia skutkuje wynikiem negatywnym z kodem `unsupported_request`, a puste
 * pytanie wynikiem negatywnym z komunikatem. Odpowiedź pozbawiona tekstu jest zgłaszana jako błąd
 * z opisem niepowodzenia.
 *
 * @param body Treść żądania sterującego w postaci rekordu pól.
 * @param session Identyfikator sesji wznawianej w rozwidleniu.
 * @param args Argumenty wiersza poleceń sesji głównej.
 * @param run Opcjonalny wykonawca rozwidlenia.
 * @returns Wynik sterowania zawierający odpowiedź albo opis błędu.
 */
async function handleSideQuestion(
  body: Record<string, unknown>,
  session: string,
  args: readonly string[],
  run: ForkRunner | undefined,
): Promise<ControlResult> {
  if (!run) {
    const error = "Unsupported control request subtype: side_question";
    return { ok: false, error, code: "unsupported_request" };
  }
  const question = typeof body.question === "string" ? body.question.trim() : "";
  if (!question) return { ok: false, error: "side_question: question must be a non-empty string" };
  const result = await run(question, sideQuestionArguments(args, session));
  const answer = sideQuestionAnswer(result.stdout);
  if (answer) return { ok: true, response: { response: answer, synthetic: false } };
  const failure = result.failure ?? "no result";
  return { ok: false, error: `The side question got no answer (${failure}).` };
}

export { MAX_TURNS, sideQuestionArguments, sideQuestionAnswer, handleSideQuestion };
export type { ForkRunner };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
