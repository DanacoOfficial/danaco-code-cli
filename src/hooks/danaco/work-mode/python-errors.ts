// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// Danaco Code — moduł work-mode/python-errors.
//
// Odpowiedzialność: moduł definiuje klasy wyjątków odwzorowujące wybrane wyjątki środowiska
// wykonawczego Python oraz predykaty rozpoznające rodzinę wyjątków ValueError i OSError, dzięki
// czemu komunikaty o błędach konfiguracji zachowują jednolite nazewnictwo w obrębie Code CLI.
//
// Zależności: moduł python-os dostarczający klasę PythonValueError.
//
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Holding Group Sp. z o.o.

import { PythonValueError } from "../python-os.ts";

/** Klasa dotyczy: wyjątek odwzorowujący `RuntimeError`, zgłaszany przy błędzie wykonania bez dedykowanej klasy. */
class PythonRuntimeError extends Error {
  override name = "RuntimeError";
}

/** Klasa dotyczy: wyjątek odwzorowujący `IndexError`, zgłaszany przy odwołaniu do indeksu spoza zakresu sekwencji. */
class PythonIndexError extends Error {
  override name = "IndexError";
}

/** Klasa dotyczy: wyjątek odwzorowujący `KeyError`, zgłaszany przy odwołaniu do nieobecnego klucza słownika. */
class PythonKeyError extends Error {
  override name = "KeyError";
}

/** Klasa dotyczy: wyjątek odwzorowujący `AttributeError`, zgłaszany przy odwołaniu do nieobecnego atrybutu obiektu. */
class PythonAttributeError extends Error {
  override name = "AttributeError";
}

const VALUE_ERROR_NAMES: ReadonlySet<string> = new Set(["ValueError", "JSONDecodeError", "UnicodeDecodeError", "UnicodeEncodeError"]);

/**
 * Rozstrzyga, czy przekazany wyjątek należy do rodziny `ValueError`.
 *
 * @param failure Dowolna wartość przechwycona w bloku obsługi wyjątku.
 * @returns Wartość prawda, gdy wyjątek jest instancją PythonValueError albo błędem o nazwie
 *   Funkcja dotyczy: należącej do zbioru nazw rodziny ValueError; w przeciwnym razie wartość fałsz.
 */
function isValueErrorKind(failure: unknown): boolean {
  return failure instanceof PythonValueError || (failure instanceof Error && VALUE_ERROR_NAMES.has(failure.name));
}

/**
 * Rozstrzyga, czy przekazany wyjątek reprezentuje błąd systemu operacyjnego `OSError`.
 *
 * @param failure Dowolna wartość przechwycona w bloku obsługi wyjątku.
 * @returns Wartość prawda, gdy wartość jest obiektem posiadającym tekstowy kod błędu systemowego
 *   Funkcja dotyczy: W formacie wielkich liter; w przeciwnym razie wartość fałsz.
 */
function isOsErrorKind(failure: unknown): boolean {
  if (typeof failure !== "object" || failure === null) return false;
  const code = (failure as NodeJS.ErrnoException).code;
  return typeof code === "string" && /^E[A-Z0-9]+$/.test(code);
}

export { PythonRuntimeError, PythonIndexError, PythonKeyError, PythonAttributeError, isValueErrorKind, isOsErrorKind };

// Copyright (c) 2026 Danaco Holding Group Sp. z o.o. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe; wykorzystanie i redystrybucja wyłącznie na podstawie odrębnej licencji.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
