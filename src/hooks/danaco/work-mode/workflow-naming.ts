// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// Danaco Code — moduł work-mode/workflow-naming.
//
// Odpowiedzialność: moduł kontroluje zlecenia narzędzia Workflow przed jego uruchomieniem,
// sprawdzając poprawność nazwy zlecenia oraz język treści skryptu, i zwraca odmowę, gdy nazwa
// nie spełnia wymagań albo treść wskazuje na język polski bez znaków diakrytycznych.
//
// Zależności: biblioteka standardowa node:fs, moduły python-regex i python-format oraz moduły
// work-mode python-io i notice.
//
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Holding Group Sp. z o.o.

import { readFileSync } from "node:fs";
import { pythonRegex } from "../python-regex.ts";
import { pythonStrip } from "../python-format.ts";
import { decodeUtf8, isOsError, translateNewlines, universalLines } from "./python-io.ts";
import { routeNotice } from "./notice.ts";
import type { NoticeDeps } from "./notice.ts";

/** Odmowa zlecenia złożona ze stałej decyzji odmownej oraz uzasadnienia. */
type Denial = readonly ["deny", string];

/** Wyrażenie regularne wyodrębniające nazwę zlecenia z treści skryptu. */
const NAME = pythonRegex("\\bname\\s*:\\s*(['\"`])([^'\"`]*)\\1");

/** Wyrażenie regularne sprawdzające, czy nazwa ma postać kebab-case. */
const KEBAB = /^(?:[a-z0-9]+(?:-[a-z0-9]+)*)$/;

/** Wyrażenie regularne wyodrębniające słowa treści skryptu o długości co najmniej trzech liter. */
const WORD = /[a-z]{3,}/g;

/** Zbiór polskich liter diakrytycznych wykorzystywany do wykrycia języka treści. */
const POLISH_LETTERS = new Set("ąćęłńóśźżĄĆĘŁŃÓŚŹŻ");

/** Próg liczby rozpoznanych polskich słów, po przekroczeniu którego treść uznaje się za polską. */
const POLISH_WORDS_MIN = 8;

/** Najmniejsza długość członu nazwy brana pod uwagę przy wykrywaniu polskich członów. */
const MEMBER_MIN = 3;

/**
 * Kontrola zleceń narzędzia Workflow wykorzystująca słownik polskich członów nazw do oceny nazwy
 * zlecenia oraz języka treści skryptu.
 */
class WorkflowNaming {
  readonly #notice: NoticeDeps;
  readonly #dictionary: string;
  #members: ReadonlySet<string> | null = null;

  /**
   * Tworzy kontrolę zleceń Workflow.
   *
   * @param notice Zależności powiadomień wykorzystywane do złożenia treści odmowy.
   * @param dictionary Ścieżka pliku słownika polskich członów nazw.
   */
  constructor(notice: NoticeDeps, dictionary: string) {
    this.#notice = notice;
    this.#dictionary = dictionary;
  }

  /**
   * Wczytuje i zapamiętuje zbiór polskich członów nazw ze słownika.
   *
   * @param path Ścieżka pliku słownika; domyślnie ścieżka przekazana w konstruktorze.
   * @returns Zbiór polskich członów nazw; zbiór pusty, gdy pliku nie da się odczytać.
   */
  polishMembers(path: string = this.#dictionary): ReadonlySet<string> {
    if (this.#members !== null) return this.#members;
    try {
      const lines = universalLines(translateNewlines(decodeUtf8(readFileSync(path))));
      const words = lines.filter((line) => pythonStrip(line) !== "" && !line.startsWith("#"));
      this.#members = new Set(words.map((line) => pythonStrip(line.split("\t", 1)[0] as string)));
    } catch (failure) {
      if (!isOsError(failure)) throw failure;
      this.#members = new Set();
    }
    return this.#members;
  }

  /**
   * Ocenia zlecenie narzędzia Workflow pod kątem poprawności nazwy oraz języka treści skryptu.
   *
   * @param tool Nazwa narzędzia objętego kontrolą.
   * @param toolInput Dane wejściowe zlecenia zawierające treść skryptu.
   * @returns Odmowa, gdy nazwa jest niepoprawna albo treść wskazuje język polski bez znaków
   *   diakrytycznych; w pozostałych przypadkach wartość null.
   */
  check(tool: string, toolInput: unknown): Denial | null {
    if (tool !== "Workflow" || typeof toolInput !== "object" || toolInput === null || Array.isArray(toolInput)) return null;
    const script = (toolInput as Record<string, unknown>)["script"];
    if (typeof script !== "string") return null;
    const dictionary = this.polishMembers();
    const name = NAME.exec(script)?.[2] ?? "";
    const polish = name.split("-").filter((part) => Array.from(part).length >= MEMBER_MIN && dictionary.has(part));
    if (!KEBAB.test(name) || polish.length > 0) {
      return ["deny", routeNotice(this.#notice, "work_mode.workflow_naming.name_denied", { name, members: polish.join(", ") || "-" })];
    }
    const words = (script.toLowerCase().match(WORD) ?? []).filter((word) => dictionary.has(word)).length;
    const hasLetters = Array.from(script).some((character) => POLISH_LETTERS.has(character));
    if (words >= POLISH_WORDS_MIN && !hasLetters) {
      return ["deny", routeNotice(this.#notice, "work_mode.workflow_naming.text_denied", { count: words })];
    }
    return null;
  }
}

export { WorkflowNaming, NAME, KEBAB, WORD, POLISH_LETTERS, POLISH_WORDS_MIN, MEMBER_MIN };
export type { Denial };

// Copyright (c) 2026 Danaco Holding Group Sp. z o.o. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe; wykorzystanie i redystrybucja wyłącznie na podstawie odrębnej licencji.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
