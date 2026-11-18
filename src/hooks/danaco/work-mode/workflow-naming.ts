// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Kontrola zleceń narzędzia Workflow (PreToolUse): nazwa `meta.name` i język treści skryptu.

import { readFileSync } from "node:fs";
import { pythonRegex } from "../python-regex.ts";
import { pythonStrip } from "../python-format.ts";
import { decodeUtf8, isOsError, translateNewlines, universalLines } from "./python-io.ts";
import { routeNotice } from "./notice.ts";
import type { NoticeDeps } from "./notice.ts";

/** Odmowa: decyzja i powód. */
type Denial = readonly ["deny", string];

/** Nazwa zlecenia w skrypcie. */
const NAME = pythonRegex("\\bname\\s*:\\s*(['\"`])([^'\"`]*)\\1");

/** Nazwa kebab-case. */
const KEBAB = /^(?:[a-z0-9]+(?:-[a-z0-9]+)*)$/;

/** Słowo skryptu. */
const WORD = /[a-z]{3,}/g;

/** Polskie litery. */
const POLISH_LETTERS = new Set("ąćęłńóśźżĄĆĘŁŃÓŚŹŻ");

/** Próg polskich słów. */
const POLISH_WORDS_MIN = 8;

/** Najkrótszy człon nazwy. */
const MEMBER_MIN = 3;

/** Kontrola zleceń Workflow ze słownikiem członów polskich. */
class WorkflowNaming {
  readonly #notice: NoticeDeps;
  readonly #dictionary: string;
  #members: ReadonlySet<string> | null = null;

  constructor(notice: NoticeDeps, dictionary: string) {
    this.#notice = notice;
    this.#dictionary = dictionary;
  }

  /** Człony polskie ze słownika. */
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

  /** Odmowa dla zlecenia z niepoprawną nazwą albo polską treścią; inaczej null. */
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
