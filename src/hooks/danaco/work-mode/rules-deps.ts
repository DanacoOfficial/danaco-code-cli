// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// Danaco Code — moduł work-mode/rules-deps.
//
// Odpowiedzialność: moduł gromadzi wspólne zależności oraz funkcje pomocnicze warstwy reguł —
// dostęp do komunikatów, odczyt pól słownika wejściowego oraz rzutowanie wartości na liczby —
// które współdzielą moduły oceny reguł.
//
// Zależności: moduł gate/python, moduł python-format (typy komunikatów), moduły work-mode notice,
// python-value, rules-parse oraz rules-text.
//
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Holding Group Sp. z o.o.

import { isDict, pyStr, pyTruthy } from "../gate/python.ts";
import type { MessageValues } from "../python-format.ts";
import { routeNotice } from "./notice.ts";
import type { NoticeDeps } from "./notice.ts";
import { PythonFloat, pyNumber } from "./python-value.ts";
import type { PyDict, PyValue } from "./python-value.ts";
import type { ParseDeps } from "./rules-parse.ts";
import { parseFloatText } from "./rules-text.ts";

/**
 * Zestaw zależności warstwy reguł obejmujący dostęp do komunikatów, katalog kodu produktu oraz
 * nazwę hosta wykorzystywaną w treści reguł.
 */
interface RulesDeps extends ParseDeps {
  readonly notice: NoticeDeps;
  readonly codeDirectory: string;
  readonly hostname: string;
}

/** Wyjątek zgłaszany przy nieudanej konwersji wartości na liczbę, odwzorowujący `ValueError`. */
class FloatConversionError extends Error {
  override name = "ValueError";
}

/**
 * Odczytuje sformatowany komunikat o zadanym kluczu z repozytorium komunikatów.
 *
 * @param deps Zależności reguł dostarczające repozytorium komunikatów.
 * @param key Klucz komunikatu.
 * @param values Wartości podstawiane w szablonie komunikatu.
 * @returns Sformatowana treść komunikatu.
 */
function msg(deps: RulesDeps, key: string, values: MessageValues = {}): string {
  return deps.notice.messages.text(key, values);
}

/**
 * Wyznacza treść powiadomienia skierowaną właściwym kanałem na podstawie klucza komunikatu.
 *
 * @param deps Zależności reguł dostarczające konfigurację powiadomień.
 * @param key Klucz komunikatu.
 * @param values Wartości podstawiane w szablonie komunikatu.
 * @returns Treść powiadomienia.
 */
function route(deps: RulesDeps, key: string, values: MessageValues = {}): string {
  return routeNotice(deps.notice, key, values);
}

/**
 * Odczytuje wartość pola słownika wejściowego o zadanym kluczu.
 *
 * @param input Słownik wejściowy albo wartość pusta.
 * @param key Klucz odczytywanego pola.
 * @returns Wartość pola albo wartość undefined, gdy pola brak lub słownik jest pusty.
 */
function field(input: PyDict | null | undefined, key: string): PyValue | undefined {
  return input !== null && input !== undefined && Object.hasOwn(input, key) ? input[key] : undefined;
}

/**
 * Odczytuje wartość pola słownika i zwraca jej reprezentację tekstową.
 *
 * @param input Słownik wejściowy albo wartość pusta.
 * @param key Klucz odczytywanego pola.
 * @returns Reprezentacja tekstowa wartości pola albo łańcuch pusty, gdy wartość jest fałszywa.
 */
function textOf(input: PyDict | null | undefined, key: string): string {
  const value = field(input, key);
  return pyTruthy(value) ? pyStr(value) : "";
}

/**
 * Odczytuje wartość pola słownika, gdy jest ona łańcuchem znaków.
 *
 * @param input Słownik wejściowy albo wartość pusta.
 * @param key Klucz odczytywanego pola.
 * @returns Wartość pola jako łańcuch znaków albo wartość null, gdy pole nie jest łańcuchem.
 */
function stringField(input: PyDict | null | undefined, key: string): string | null {
  const value = field(input, key);
  return typeof value === "string" ? value : null;
}

/**
 * Zwraca przekazaną wartość, gdy jest słownikiem, albo pusty słownik w pozostałych przypadkach.
 *
 * @param value Wartość poddawana sprawdzeniu.
 * @returns Słownik — przekazana wartość albo słownik pusty.
 */
function dictOrEmpty(value: PyValue | undefined | null): PyDict {
  return value !== undefined && value !== null && isDict(value) ? (value as PyDict) : {};
}

/**
 * Rzutuje wartość JSON na liczbę zmiennoprzecinkową zgodnie z semantyką funkcji `float()`.
 *
 * @param value Wartość wejściowa: łańcuch znaków, liczba, wartość logiczna albo liczba
 *   zmiennoprzecinkowa Python.
 * @returns Liczba zmiennoprzecinkowa będąca wynikiem rzutowania.
 * @throws FloatConversionError, gdy wartości nie da się odczytać jako liczby zmiennoprzecinkowej.
 */
function floatOf(value: PyValue | undefined): number {
  if (typeof value === "string") {
    const parsed = parseFloatText(value);
    if (parsed === null) throw new FloatConversionError(`could not convert string to float: '${value}'`);
    return parsed;
  }
  if (typeof value === "number" || typeof value === "boolean" || value instanceof PythonFloat) return pyNumber(value);
  throw new FloatConversionError("float() argument must be a string or a real number");
}

/**
 * Wyodrębnia treść zawartą między pierwszym nawiasem otwierającym a pierwszym nawiasem
 * zamykającym w przekazanym tekście.
 *
 * @param text Tekst wejściowy.
 * @returns Treść pomiędzy nawiasami; gdy nawiasu otwierającego brak, treść przed nawiasem
 *   zamykającym albo cały tekst.
 */
function innerOfParentheses(text: string): string {
  const index = text.indexOf("(");
  const rest = index < 0 ? text : text.slice(index + 1);
  return rest.split(")")[0] as string;
}

export { FloatConversionError, msg, route, field, textOf, stringField, dictOrEmpty, floatOf, innerOfParentheses };
export type { RulesDeps };

// Copyright (c) 2026 Danaco Holding Group Sp. z o.o. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe; wykorzystanie i redystrybucja wyłącznie na podstawie odrębnej licencji.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
