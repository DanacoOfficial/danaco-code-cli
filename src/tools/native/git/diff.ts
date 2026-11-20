// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// -----------------------------------------------------------------------------
// Moduł: git/diff (program git, sektor narzędzi natywnych Danaco Code).
// Odpowiedzialność: moduł definiuje narzędzie różnicy zmian roboczych, zmian
//   indeksowanych albo zmian między rewizjami w postaci zwięzłej, z zawężeniem do
//   elementu strukturalnego, różnicą na poziomie słów i zwijaniem plików generowanych,
//   blokad zależności i binarnych; pliki chronione polityką są pomijane.
// Zależności: operacja odczytu pliku z modułu `node:fs`, procedura `join` z modułu
//   `node:path`, narzędzia rdzenia i warstwy bezpieczeństwa oraz moduły `common`,
//   `patch` i `runner` tego programu.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { ToolError, defineTool } from "../core/index.ts";
import type { ToolContext, ToolResult } from "../core/index.ts";
import { findElement, outline } from "../safety/index.ts";
import { COMMON, PATHS, REPO, finish, flag, integer, isQuiet, isVerbose, list, text } from "./common.ts";
import type { Input } from "./common.ts";
import { buildPatch, fileData, hunksInRange, parseNumstat, renderFiles, splitPatch, totals } from "./patch.ts";
import type { PatchFile } from "./patch.ts";
import { DIFF_FLAGS, Git } from "./runner.ts";

/** Zebrane pliki różnicy: pliki widoczne, liczba plików ukrytych polityką oraz pełna różnica unified plików widocznych. */
interface Collected {
  files: PatchFile[];
  hidden: number;
  /** Pełna różnica unified plików widocznych. */
  raw: string;
}

function visible(git: Git, root: string, file: PatchFile): boolean {
  return !git.isHidden(root, file.path) && (file.from === "" || !git.isHidden(root, file.from));
}

/** Dzieli tekst różnicy na pliki i odrzuca pliki ukryte polityką. */
function collectFromPatch(git: Git, root: string, patch: string): Collected {
  const all = splitPatch(patch);
  const files = all.filter((file) => visible(git, root, file));
  return { files, hidden: all.length - files.length, raw: files.map((file) => buildPatch(file, file.hunks)).join("") };
}

/** Uruchamia polecenie git zwracające różnicę i odrzuca pliki ukryte polityką. */
async function collectPatch(git: Git, root: string, args: string[]): Promise<Collected> {
  return collectFromPatch(git, root, await git.run(root, args));
}

/** Uruchamia polecenie git z opcją numstat i odrzuca pliki ukryte polityką; zwraca pliki bez treści różnicy. */
async function collectNumstat(git: Git, root: string, args: string[]): Promise<Collected> {
  const all = parseNumstat(await git.run(root, args));
  const files = all.filter((file) => visible(git, root, file));
  return { files, hidden: all.length - files.length, raw: "" };
}

/** Zapisuje pełną różnicę w katalogu sesji i zwraca ścieżkę bezwzględną albo pusty napis. */
function saveDiff(context: ToolContext, raw: string, suffix = ""): string {
  return raw === "" ? "" : context.session.write("git/diffs/" + context.call.id + suffix + ".diff", raw);
}

async function diffRevisions(git: Git, root: string, input: Input): Promise<string[]> {
  const base = text(input, "base");
  const target = text(input, "target");
  if (target !== "" && base === "") throw new ToolError("invalid_argument", "Pole target wymaga pola base.");
  if (target !== "" && flag(input, "staged")) throw new ToolError("invalid_argument", "Pole staged wyklucza pole target.");
  const revisions: string[] = [];
  if (base !== "") revisions.push(await git.commitOf(root, base, "base"));
  if (target !== "") revisions.push(await git.commitOf(root, target, "target"));
  return revisions;
}

function diffFlags(input: Input): string[] {
  const flags = [...DIFF_FLAGS, "-M"];
  if (flag(input, "staged")) flags.push("--cached");
  if (flag(input, "ignore_whitespace")) flags.push("-w");
  return flags;
}

/** Treść nowej strony różnicy jednego pliku: rewizja docelowa, indeks (`staged`) albo plik roboczy. */
async function newSide(git: Git, root: string, path: string, staged: boolean, target: string | undefined): Promise<string> {
  const absolute = git.context.guard.check("read", join(root, path), root);
  if (git.isHidden(root, path)) throw new ToolError("permission", "Plik jest chroniony polityką: " + path + ".");
  if (target !== undefined) return git.run(root, ["cat-file", "blob", target + ":" + path]);
  return staged ? git.run(root, ["cat-file", "blob", ":" + path]) : readFileSync(absolute, "utf8");
}

/** Granice elementu strukturalnego (pierwszy i ostatni wiersz) w podanej treści pliku. */
function symbolRange(path: string, content: string, symbol: string): { line: number; endLine: number } {
  const element = findElement(outline(path, content), symbol);
  return { line: element.line, endLine: element.endLine };
}

/** Wymusza dokładnie jedną ścieżkę pliku w polu paths i zwraca ją; inna liczba ścieżek albo ścieżka korzenia jest odrzucana. */
function singlePath(paths: readonly string[], field: string): string {
  const path = paths[0];
  if (paths.length !== 1 || path === undefined || path === ".") throw new ToolError("invalid_argument", "Pole " + field + " wymaga dokładnie jednego pliku w polu paths.");
  return path;
}

/** Zawęża różnicę do fragmentów obejmujących element strukturalny; granice pochodzą z nowej strony różnicy. */
function narrowToSymbol(files: PatchFile[], range: { line: number; endLine: number }): void {
  for (const file of files) {
    file.hunks = hunksInRange(file, range.line, range.endLine);
    file.added = file.hunks.reduce((sum, hunk) => sum + hunk.added, 0);
    file.removed = file.hunks.reduce((sum, hunk) => sum + hunk.removed, 0);
  }
}

function countWords(files: PatchFile[]): void {
  for (const file of files) {
    const body = file.hunks.flatMap((hunk) => hunk.lines).join("\n");
    file.added = body.split("{+").length - 1;
    file.removed = body.split("[-").length - 1;
  }
}

async function runDiff(input: Input, context: ToolContext): Promise<ToolResult> {
  const git = new Git(context);
  const root = await git.resolve(input["repo"]);
  const paths = git.relativePaths(root, list(input, "paths"));
  const revisions = await diffRevisions(git, root, input);
  const tail = [...revisions, "--", ...git.specs(paths)];
  const statOnly = flag(input, "stat");
  const symbol = text(input, "symbol");
  const wordDiff = flag(input, "word_diff");
  let collected: Collected;
  if (statOnly && symbol === "") collected = await collectNumstat(git, root, ["diff", ...diffFlags(input), "--raw", "--numstat", "-z", ...tail]);
  else {
    const shape = ["-U" + String(integer(input, "context", 3)), ...(flag(input, "function_context") ? ["-W"] : []), ...(wordDiff ? ["--word-diff=plain"] : [])];
    collected = await collectPatch(git, root, ["diff", ...diffFlags(input), ...shape, ...tail]);
  }
  if (symbol !== "") {
    const path = singlePath(paths, "symbol");
    narrowToSymbol(collected.files, symbolRange(join(root, path), await newSide(git, root, path, flag(input, "staged"), revisions[1]), symbol));
  }
  if (wordDiff) countWords(collected.files);
  const diffPath = saveDiff(context, collected.raw);
  const sum = totals(collected.files);
  const data = { root, unit: wordDiff ? "words" : "lines", files: collected.files.map(fileData), added: sum.added, removed: sum.removed, hidden_by_policy: collected.hidden, diff_path: diffPath };
  const body = renderFiles(collected.files, { statOnly, hidden: collected.hidden, moved: flag(input, "ignore_moved") && !wordDiff, quiet: isQuiet(input), unit: wordDiff ? "słowa " : "" });
  return finish(input, body + (isVerbose(input) && diffPath !== "" ? "\npełna różnica: " + diffPath : ""), data);
}

/**
 * Definicja narzędzia GitDiff, które zwraca różnicę zmian roboczych, indeksowanych albo między
 * rewizjami w postaci zwięzłej: wiersz sumy, zestawienie plików i fragmenty bez nagłówków git.
 * Pliki generowane, blokady zależności i pliki binarne są zwijane do jednego wiersza, a pliki
 * chronione polityką są pomijane z licznikiem. Pełna różnica w formacie unified trafia do pliku
 * sesji. Narzędzie jest tylko do odczytu; błędy repozytorium są zgłaszane jako `ToolError`.
 */
const gitDiff = defineTool<Input>({
  name: "GitDiff",
  description:
    "Zwraca różnicę zmian roboczych, indeksowanych albo między rewizjami w postaci zwięzłej: wiersz sumy, zestawienie plików i fragmenty bez nagłówków git; pliki generowane, blokady zależności i binarne są zwijane do jednego wiersza, pliki chronione polityką pomijane z licznikiem. Bez pól dodatkowych: zmiany robocze względem indeksu; staged: indeks względem HEAD; base i target: różnica rewizji. Pełna różnica unified trafia do pliku sesji. Historię pokazuje GitLog, pojedynczą rewizję GitShow.",
  sideEffects: "read",
  annotations: { readOnlyHint: true },
  inputSchema: {
    type: "object",
    properties: {
      ...REPO,
      ...PATHS,
      staged: { type: "boolean", description: "Różnica indeksu (zmiany zaindeksowane). Domyślnie false." },
      base: { type: "string", description: "Rewizja wyjściowa. Domyślnie brak." },
      target: { type: "string", description: "Rewizja docelowa (wymaga base). Domyślnie brak." },
      stat: { type: "boolean", description: "Tylko zestawienie zmian zamiast fragmentów. Domyślnie false." },
      context: { type: "integer", minimum: 0, maximum: 200, description: "Liczba wierszy kontekstu. Domyślnie 3." },
      function_context: { type: "boolean", description: "Rozszerza fragmenty do całych funkcji. Domyślnie false." },
      symbol: { type: "string", description: "Nazwa albo ścieżka elementu (funkcja, klasa, klucz); zostają fragmenty w jego granicach wyznaczonych w nowej stronie różnicy (rewizja target, indeks albo plik roboczy), wymaga jednego pliku w paths. Domyślnie brak." },
      word_diff: { type: "boolean", description: "Różnica na poziomie słów ([-stare-]{+nowe+}) dla dokumentów i długich wierszy; suma liczy zmienione segmenty słów. Domyślnie false." },
      ignore_whitespace: { type: "boolean", description: "Pomija zmiany samych białych znaków. Domyślnie false." },
      ignore_moved: { type: "boolean", description: "Bloki przeniesione oznacza jednym wierszem zamiast wypisywać je dwa razy. Domyślnie false." },
      ...COMMON,
    },
    additionalProperties: false,
  },
  run: runDiff,
});

export { gitDiff, newSide, symbolRange, singlePath, collectPatch, collectFromPatch, collectNumstat, saveDiff };
export type { Collected };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
