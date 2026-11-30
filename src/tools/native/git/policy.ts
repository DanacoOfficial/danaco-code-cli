// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: git/policy (program git, sektor narzędzi natywnych Danaco Code).
// Odpowiedzialność: moduł sprawdza zgodność komunikatu rewizji ze standardem Conventional
//   Commits oraz dopisuje stopkę autorstwa do komunikatu.
// Zależności: typ błędu `ToolError` z sektora rdzenia narzędzi oraz typ ustawień
//   `GitSettings` tego programu.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { ToolError } from "../core/index.ts";
import type { GitSettings } from "./settings.ts";

/** Stopka autorstwa dopisywana do komunikatu rewizji, gdy jeszcze jej nie zawiera. */
const FOOTER = "Co-Authored-By: Danaco Agent in Danaco Code CLI [danaco-agent-5-0] <support@danaco-group.pl>";
const FOOTER_MARKER = "co-authored-by: danaco agent in danaco code cli";
/** Stała dotyczy: dopuszczalne typy komunikatu rewizji zgodne ze specyfikacją Conventional Commits. */
const COMMIT_TYPES = ["feat", "fix", "docs", "style", "refactor", "perf", "test", "build", "ci", "chore", "revert"];
/** Stała dotyczy: wyrażenie regularne nagłówka komunikatu rewizji: typ, opcjonalny zakres, opcjonalny znacznik zmiany łamiącej i temat. */
const HEADER = new RegExp("^(" + COMMIT_TYPES.join("|") + ")(\\([^)\\s]+\\))?!?: \\S.*$");
/** Stała dotyczy: wyrażenie regularne pojedynczego wiersza stopki komunikatu rewizji w postaci „Klucz: wartość”. */
const TRAILER = /^[A-Za-z][A-Za-z-]*: \S/;
const MESSAGE_MAX_CHARS = 10_000;
/** Sprawdza komunikat rewizji: niepusty, w granicy długości i ze zgodnym nagłówkiem Conventional Commits; zwraca przycięty komunikat albo zgłasza błąd. */
function checkMessage(message: string, settings: GitSettings): string {
  const body = message.trim();
  if (body === "") throw new ToolError("invalid_argument", "Komunikat rewizji jest wymagany.");
  if (body.length > MESSAGE_MAX_CHARS) throw new ToolError("invalid_argument", "Komunikat rewizji przekracza " + String(MESSAGE_MAX_CHARS) + " znaków.");
  const header = body.split("\n")[0] ?? "";
  if (settings.conventionalCommits && !HEADER.test(header))
    throw new ToolError("invalid_argument", "Nagłówek komunikatu nie spełnia Conventional Commits: " + JSON.stringify(header.slice(0, 80)) + ".",
      "Postać: typ(zakres): opis; typy: " + COMMIT_TYPES.join(", ") + ".");
  return body;
}

/** Dopisuje stopkę autorstwa, gdy jej brak; po akapicie trailerów bez pustego wiersza. */
function ensureFooter(message: string): string {
  const body = message.replace(/\s+$/, "");
  if (body.toLowerCase().includes(FOOTER_MARKER)) return body + "\n";
  const paragraphs = body.split("\n\n");
  const last = (paragraphs[paragraphs.length - 1] ?? "").split("\n");
  const trailers = paragraphs.length > 1 && last.every((line) => TRAILER.test(line));
  return body + (trailers ? "\n" : "\n\n") + FOOTER + "\n";
}

export { FOOTER, COMMIT_TYPES, HEADER, TRAILER, checkMessage, ensureFooter };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
