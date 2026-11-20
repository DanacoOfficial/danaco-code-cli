// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// -----------------------------------------------------------------------------
// Moduł: git/policy (program git, sektor narzędzi natywnych Danaco Code).
// Odpowiedzialność: moduł egzekwuje politykę zapisu repozytorium: rozpoznaje gałęzie
//   chronione i pliki z poświadczeniami, sprawdza zgodność komunikatu rewizji ze
//   standardem Conventional Commits oraz dopisuje stopkę autorstwa do komunikatu.
// Zależności: procedura `basename` z modułu `node:path`, typ błędu `ToolError` z sektora
//   rdzenia narzędzi oraz typ ustawień `GitSettings` tego programu.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { basename } from "node:path";
import { ToolError } from "../core/index.ts";
import type { GitSettings } from "./settings.ts";

/** Stopka autorstwa dopisywana do komunikatu rewizji, gdy jeszcze jej nie zawiera. */
const FOOTER = "Co-Authored-By: Danaco Agent in Danaco Code CLI [danaco-agent-5-0] <support@danaco-group.pl>";
const FOOTER_MARKER = "co-authored-by: danaco agent in danaco code cli";
/** Dopuszczalne typy komunikatu rewizji zgodne ze specyfikacją Conventional Commits. */
const COMMIT_TYPES = ["feat", "fix", "docs", "style", "refactor", "perf", "test", "build", "ci", "chore", "revert"];
/** Wyrażenie regularne nagłówka komunikatu rewizji: typ, opcjonalny zakres, opcjonalny znacznik zmiany łamiącej i temat. */
const HEADER = new RegExp("^(" + COMMIT_TYPES.join("|") + ")(\\([^)\\s]+\\))?!?: \\S.*$");
/** Wyrażenie regularne pojedynczego wiersza stopki komunikatu rewizji w postaci „Klucz: wartość”. */
const TRAILER = /^[A-Za-z][A-Za-z-]*: \S/;
const MESSAGE_MAX_CHARS = 10_000;
const SENSITIVE = [".env", ".env.*", "*.env", "*.pem", "*.key", "*.p12", "*.pfx", "id_rsa*", "id_ed25519*", "id_ecdsa*", ".netrc", ".pgpass", "*.kdbx",
  "credentials", "credentials.*", "secrets.*", ".credentials.json", ".credentials.json.*", "*oauth*.json", "*oauth*.json.*"];
const SENSITIVE_EXEMPT = ["*.example", "*.sample", "*.template", "*.pub"];

/** Zamienia wzorzec glob (znaki `*` oraz `?`) na równoważne wyrażenie regularne zakotwiczone na obu końcach. */
function globToRegExp(pattern: string): RegExp {
  const escaped = pattern.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*").replace(/\?/g, ".");
  return new RegExp("^" + escaped + "$");
}

/** Czy nazwa pasuje do wzorca glob. */
function fnmatch(name: string, pattern: string): boolean {
  return globToRegExp(pattern).test(name);
}

/** Czy nazwa gałęzi odpowiada któremukolwiek ze wzorców gałęzi chronionych w ustawieniach. */
function isProtectedBranch(name: string, settings: GitSettings): boolean {
  return name !== "" && settings.protectedBranches.some((pattern) => fnmatch(name, pattern));
}

/** Odmawia zapisu na gałęzi chronionej; zmiany na takiej gałęzi przechodzą przez przegląd. */
function checkBranch(branch: string, settings: GitSettings): void {
  if (isProtectedBranch(branch, settings))
    throw new ToolError("permission", "Gałąź " + branch + " jest chroniona polityką repozytorium.",
      "Utwórz gałąź roboczą: GitBranch action=create switch=true; wykaz gałęzi chronionych ustawia DANACO_TOOLS_GIT_PROTECTED_BRANCHES.");
}

/** Czy nazwa pliku wskazuje poświadczenia; szablony i klucze publiczne są wyłączone. */
function isSensitive(path: string): boolean {
  const base = basename(path).toLowerCase();
  if (SENSITIVE_EXEMPT.some((pattern) => fnmatch(base, pattern))) return false;
  return SENSITIVE.some((pattern) => fnmatch(base, pattern));
}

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

export { FOOTER, COMMIT_TYPES, HEADER, TRAILER, fnmatch, isProtectedBranch, checkBranch, isSensitive, checkMessage, ensureFooter };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
