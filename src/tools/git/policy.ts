// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł polityki zapisów w repozytorium. Odpowiada za gałęzie chronione, konwencję komunikatów
// Conventional Commits, stopkę autorstwa Danaco Agent oraz rozpoznanie plików z poświadczeniami.

import { basename, join } from "node:path";
import { ToolError } from "../tool.ts";
import { isProtected } from "./guard.ts";
import type { GitSettings } from "./settings.ts";

// --- Stałe polityki ---
/** Stopka autorstwa dopisywana do komunikatu rewizji. */
const FOOTER = "Co-Authored-By: Danaco Agent in Danaco Code CLI [danaco-agent-5-0] <support@danaco-group.pl>";
/** Fragment stopki (małymi literami) rozpoznający już obecną stopkę. */
const FOOTER_MARKER = "co-authored-by: danaco agent in danaco code cli";
/** Typy nagłówka Conventional Commits. */
const COMMIT_TYPES = ["feat", "fix", "docs", "style", "refactor", "perf", "test", "build", "ci", "chore", "revert"];
/** Wzorzec nagłówka `typ(zakres)!: opis`. */
const HEADER = new RegExp("^(" + COMMIT_TYPES.join("|") + ")(\\([^)\\s]+\\))?!?: \\S.*$");
/** Wzorzec wiersza trailera `Klucz: wartość`. */
const TRAILER = /^[A-Za-z][A-Za-z-]*: \S/;
/** Wzorce nazw plików z poświadczeniami (dopasowanie bez rozróżniania wielkości liter). */
const SENSITIVE = [".env", ".env.*", "*.pem", "*.key", "*.p12", "*.pfx", "id_rsa*", "id_ed25519*", "id_ecdsa*", ".netrc", "*.kdbx",
  "credentials", "credentials.*", "secrets.*", ".credentials.json", ".credentials.json.*", "*oauth*.json", "*oauth*.json.*"];
/** Wzorce nazw wyłączonych z listy wrażliwych (szablony i klucze publiczne). */
const SENSITIVE_EXEMPT = ["*.example", "*.sample", "*.template", "*.pub"];

// --- Dopasowanie wzorców w stylu fnmatch ---
/** Zamienia wzorzec fnmatch (`*`, `?`) na wyrażenie regularne dopasowujące cały napis. */
function globToRegExp(pattern: string): RegExp {
  const escaped = pattern.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*").replace(/\?/g, ".");
  return new RegExp("^" + escaped + "$");
}

/** Czy napis pasuje do wzorca fnmatch z rozróżnianiem wielkości liter. */
function fnmatch(name: string, pattern: string): boolean {
  return globToRegExp(pattern).test(name);
}

// --- Gałęzie chronione ---
/** Czy nazwa gałęzi pasuje do któregoś wzorca chronionego z ustawień. */
function isProtectedBranch(name: string, settings: GitSettings): boolean {
  return settings.protectedBranches.some((pattern) => fnmatch(name, pattern));
}

/** Odmawia (`permission`) rewizji na gałęzi chronionej z podpowiedzią o GitBranch. */
function checkBranch(branch: string, settings: GitSettings): void {
  if (isProtectedBranch(branch, settings))
    throw new ToolError("permission", "branch " + branch + " is protected by repository policy (changes go through review, not directly)",
      "Create a working branch with GitBranch; the protected list is the variable DANACO_TOOLS_GIT_PROTECTED_BRANCHES.");
}

// --- Pliki z poświadczeniami ---
/** Czy nazwa pliku wskazuje poświadczenia; porównanie bez rozróżniania wielkości liter. */
function isSensitive(path: string): boolean {
  const base = basename(path).toLowerCase();
  if (SENSITIVE_EXEMPT.some((pattern) => fnmatch(base, pattern))) return false;
  return SENSITIVE.some((pattern) => fnmatch(base, pattern));
}

/**
 * Odmawia (`permission`), gdy którakolwiek ścieżka to plik z poświadczeniami albo ścieżka
 * chroniona.
 */
function checkFiles(paths: string[], settings: GitSettings, root?: string): void {
  const blocked = paths.filter((path) => isSensitive(path) || (root !== undefined && isProtected(join(root, path), root, settings)));
  if (blocked.length > 0)
    throw new ToolError("permission", "policy forbids committing credential files: " + blocked.slice(0, settings.blockedFilesShown).join(", "),
      "Remove the file from the list or add it to .gitignore.");
}

// --- Komunikat rewizji ---
/** Obcina białe znaki; odrzuca pusty komunikat i nagłówek niezgodny z konwencją (gdy wymagana). */
function checkMessage(message: string, settings: GitSettings): string {
  const text = (message ?? "").trim();
  if (!text) throw new ToolError("invalid_argument", "commit message is required");
  const header = text.split("\n")[0] ?? "";
  if (settings.conventionalCommits && !HEADER.test(header))
    throw new ToolError("invalid_argument", "commit header does not follow Conventional Commits: " + JSON.stringify(header.slice(0, settings.headerPreviewChars)),
      "Use the form type(scope): description, where type is one of " + COMMIT_TYPES.join(", ") + ".");
  return text;
}

/** Dopisuje stopkę autorstwa, gdy jej brak; po akapicie trailerów bez pustego wiersza. */
function ensureFooter(message: string): string {
  const text = message.replace(/\s+$/, "");
  if (text.toLowerCase().includes(FOOTER_MARKER)) return text + "\n";
  const paragraphs = text.split("\n\n");
  const last = (paragraphs[paragraphs.length - 1] ?? "").split("\n");
  const trailers = paragraphs.length > 1 && last.length > 0 && last.every((line) => TRAILER.test(line));
  return text + (trailers ? "\n" : "\n\n") + FOOTER + "\n";
}

export { FOOTER, FOOTER_MARKER, COMMIT_TYPES, HEADER, TRAILER, SENSITIVE, SENSITIVE_EXEMPT, fnmatch, isProtectedBranch, checkBranch, isSensitive, checkFiles, checkMessage, ensureFooter };
