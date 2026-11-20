// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// -----------------------------------------------------------------------------
// Moduł: git/review (program git, sektor narzędzi natywnych Danaco Code).
// Odpowiedzialność: moduł definiuje narzędzie samokontroli różnic przed rewizją oraz
//   współdzielone procedury kontroli wykorzystywane przy tworzeniu rewizji. Wykrywa sekrety
//   i poświadczenia, pliki poza zakresem zapisu, zmieniony kod bez zmienionych testów,
//   znaczniki konfliktu, końcowe białe znaki i pozostawione polecenia diagnostyczne oraz
//   sprawdza format komunikatu; narzędzie niczego nie zmienia.
// Zależności: operacje synchroniczne systemu plików z modułu `node:fs`, procedury modułu
//   `node:path`, narzędzia rdzenia (w tym maskowanie wartości wrażliwych) oraz moduły
//   `common`, `patch`, `policy`, `runner`, `settings` i `status` tego programu.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { readFileSync, statSync } from "node:fs";
import { basename, dirname, isAbsolute, join, relative } from "node:path";
import { MASK_LABELS, ToolError, defineTool, maskResult } from "../core/index.ts";
import type { ToolContext, ToolResult } from "../core/index.ts";
import { COMMON, PATHS, REPO, finish, isQuiet, list, signed, text } from "./common.ts";
import type { Input } from "./common.ts";
import { addedLines, splitPatch, totals } from "./patch.ts";
import type { PatchFile } from "./patch.ts";
import { HEADER } from "./policy.ts";
import { DIFF_FLAGS, Git } from "./runner.ts";
import type { GitSettings } from "./settings.ts";
import { changedPaths } from "./status.ts";
import type { ParsedStatus } from "./status.ts";

type Severity = "block" | "warn";
/** Rodzaj kontroli samokontroli: sekrety, zakres zapisu, testy, komunikat albo styl. */
type Check = "secrets" | "scope" | "tests" | "message" | "style";
/** Zakres zmian obejmowanych samokontrolą: indeks, zmiany robocze albo wszystko względem HEAD. */
type ReviewScope = "staged" | "working" | "all";

/** Znalezisko samokontroli: waga, rodzaj, plik, wiersz nowej wersji (0 dla całego pliku) i opis. */
interface Finding {
  severity: Severity;
  type: string;
  file: string;
  line: number;
  detail: string;
}

/** Zestaw zmian poddawanych samokontroli: pliki z fragmentami zmian oraz ścieżki ukryte polityką. */
interface Changes {
  files: PatchFile[];
  /** Zmienione pliki ukryte polityką (poświadczenia, ścieżki chronione); treść nie jest czytana. */
  hidden: string[];
}

/** Stan repozytorium odczytany wcześniej przez wywołującego. */
interface KnownState {
  head?: string;
  status?: ParsedStatus | Promise<ParsedStatus>;
}

/** Żądanie samokontroli: zmiany do sprawdzenia, zestaw kontroli, komunikat rewizji oraz zakres zapisu. */
interface ReviewRequest {
  changes: Changes;
  checks: ReadonlySet<Check>;
  message: string;
  scope: string[];
}

/** Pełny zestaw kontroli samokontroli wykonywanych domyślnie, gdy wywołanie nie wybiera kontroli. */
const CHECKS: readonly Check[] = ["secrets", "scope", "tests", "message", "style"];
const MESSAGE_FILE = "(komunikat)";
const UNTRACKED_MAX_BYTES = 512 * 1024;
const UNTRACKED_MAX_FILES = 300;
const CODE = /\.(ts|tsx|js|jsx|mjs|cjs|py|go|rs|java|kt|cs|php|rb|swift|c|cc|cpp)$/;
const TEST_PATH = /(^|\/)(tests?|__tests__|specs?)\/|[._](test|spec)\.[a-z]+$|(^|\/)test_[^/]+$|\.d\.ts$/;
const GENERIC_STEMS = new Set(["index", "main", "mod", "lib", "__init__", "utils", "common"]);
const DIAGNOSTIC = /\bconsole\.(log|debug)\(|\bdebugger\b|\bdbg!\(|\bpdb\.set_trace\(|\bbreakpoint\(\)/;
const CONFLICT = /^(<{7}|>{7}) /;
const NO_NEWLINE = "\\ No newline at end of file";

/** Klucz potwierdzenia znaleziska: ścieżka z numerem wiersza albo sama ścieżka, gdy znalezisko dotyczy całego pliku. */
function findingKey(finding: Finding): string {
  return finding.line > 0 ? finding.file + ":" + String(finding.line) : finding.file;
}

function untrackedFile(root: string, path: string): PatchFile | null {
  const absolute = join(root, path);
  try {
    if (statSync(absolute).size > UNTRACKED_MAX_BYTES) return { path, from: "", status: "A", binary: true, header: [], hunks: [], added: 0, removed: 0 };
    const content = readFileSync(absolute, "utf8");
    if (content.includes("\0")) return { path, from: "", status: "A", binary: true, header: [], hunks: [], added: 0, removed: 0 };
    const lines = content.split("\n");
    const complete = lines[lines.length - 1] === "";
    if (complete) lines.pop();
    const body = lines.map((line) => "+" + line);
    if (!complete && lines.length > 0) body.push(NO_NEWLINE);
    const hunk = { header: "@@ -0,0 +1," + String(lines.length) + " @@", oldStart: 0, oldCount: 0, newStart: 1, newCount: lines.length, lines: body, added: lines.length, removed: 0 };
    return { path, from: "", status: "A", binary: false, header: [], hunks: [hunk], added: lines.length, removed: 0 };
  } catch {
    return null;
  }
}

const HIDDEN_FILE = { from: "", status: "A" as const, binary: true, header: [], hunks: [], added: 0, removed: 0 };

/** Dopisuje pliki nieśledzone jako pliki dodane; treści plików ukrytych polityką nie czyta. */
function addUntracked(git: Git, root: string, parsed: PatchFile[], untracked: readonly string[]): void {
  const known = new Set(parsed.map((file) => file.path));
  for (const path of untracked.slice(0, UNTRACKED_MAX_FILES)) {
    if (known.has(path)) continue;
    const file = git.isHidden(root, path) ? { path, ...HIDDEN_FILE } : untrackedFile(root, path);
    if (file !== null) parsed.push(file);
  }
}

function diffRange(scope: ReviewScope, revisions: string[], hasHead: boolean): string[] {
  if (revisions.length > 0) return revisions;
  if (scope === "staged" || (scope === "all" && !hasHead)) return ["--cached"];
  return scope === "all" ? ["HEAD"] : [];
}

/** Zbiera zmiany do samokontroli: różnicę git bez kontekstu oraz treść plików nieśledzonych; pliki ukryte polityką trafiają do osobnego wykazu. Rewizja HEAD i stan podane w `known` nie są odczytywane ponownie. */
async function gatherChanges(git: Git, root: string, scope: ReviewScope, revisions: string[], paths: string[], known: KnownState = {}): Promise<Changes> {
  const specs = git.specs(paths);
  const head = known.head ?? (revisions.length > 0 ? "" : await git.head(root));
  const withUntracked = revisions.length === 0 && scope !== "staged";
  const [patch, status] = await Promise.all([
    git.run(root, ["diff", ...DIFF_FLAGS, "-M", "-U0", ...diffRange(scope, revisions, head !== ""), "--", ...specs]),
    withUntracked ? known.status ?? changedPaths(git, root, specs).then((found) => found.status) : null,
  ]);
  const parsed = splitPatch(patch);
  if (status !== null) addUntracked(git, root, parsed, status.untracked);
  const hidden = parsed.filter((file) => git.isHidden(root, file.path)).map((file) => file.path);
  return { files: parsed.filter((file) => !hidden.includes(file.path)), hidden };
}

function secretFindings(changes: Changes, context: ToolContext): Finding[] {
  const findings: Finding[] = changes.hidden.map((file) => ({ severity: "block", type: "poświadczenia", file, line: 0, detail: "plik z poświadczeniami albo ścieżka chroniona" }));
  for (const file of changes.files) {
    for (const added of file.hunks.flatMap(addedLines)) {
      if (added.text.length < 8) continue;
      const [, kinds] = maskResult(added.text, context.settings);
      const labels = [...new Set(kinds)].map((kind) => (MASK_LABELS as Record<string, string>)[kind] ?? kind).sort();
      if (labels.length > 0) findings.push({ severity: "block", type: "sekret", file: file.path, line: added.line, detail: labels.join(", ") });
    }
  }
  return findings;
}

/** Zakres zapisu jako ścieżki względem korzenia repozytorium. */
function resolveScope(root: string, entries: readonly string[]): string[] {
  return entries.map((entry) => (isAbsolute(entry) ? relative(root, entry) : entry).replace(/\/+$/, "")).map((entry) => (entry === "" ? "." : entry));
}

function inScope(path: string, scope: readonly string[]): boolean {
  return scope.some((entry) => entry === "." || path === entry || path.startsWith(entry + "/"));
}

function scopeFindings(changes: Changes, scope: readonly string[]): Finding[] {
  if (scope.length === 0) return [];
  const names = [...changes.files.map((file) => file.path), ...changes.hidden];
  return names.filter((path) => !inScope(path, scope)).map((file) => ({ severity: "block", type: "zakres", file, line: 0, detail: "poza zakresem zapisu: " + scope.join(", ") }));
}

function styleOfFile(file: PatchFile): Finding[] {
  const findings: Finding[] = [];
  const added = file.hunks.flatMap(addedLines);
  for (const entry of added) if (CONFLICT.test(entry.text)) findings.push({ severity: "block", type: "konflikt", file: file.path, line: entry.line, detail: "znacznik konfliktu scalania" });
  const trailing = file.path.endsWith(".md") ? [] : added.filter((entry) => /[ \t]+$/.test(entry.text));
  const first = trailing[0];
  if (first !== undefined) findings.push({ severity: "warn", type: "białe-znaki", file: file.path, line: first.line, detail: "końcowe białe znaki w wierszach: " + String(trailing.length) });
  const debug = CODE.test(file.path) ? added.filter((entry) => DIAGNOSTIC.test(entry.text)) : [];
  const leftover = debug[0];
  if (leftover !== undefined) findings.push({ severity: "warn", type: "diagnostyka", file: file.path, line: leftover.line, detail: "pozostawione polecenia diagnostyczne: " + String(debug.length) });
  const lastHunk = file.hunks[file.hunks.length - 1];
  const tail = lastHunk?.lines ?? [];
  if (tail[tail.length - 1] === NO_NEWLINE && (tail[tail.length - 2] ?? "").startsWith("+")) findings.push({ severity: "warn", type: "koniec-pliku", file: file.path, line: 0, detail: "brak znaku nowego wiersza na końcu pliku" });
  return findings;
}

function stemOf(path: string): string {
  const stem = basename(path).replace(/\.[^.]+$/, "").toLowerCase();
  return GENERIC_STEMS.has(stem) ? basename(dirname(path)).toLowerCase() : stem;
}

function covers(testPath: string, stem: string): boolean {
  return stem.length >= 2 && basename(testPath).toLowerCase().includes(stem);
}

async function testFindings(git: Git, root: string, changes: Changes): Promise<Finding[]> {
  const changedTests = changes.files.filter((file) => TEST_PATH.test(file.path)).map((file) => file.path);
  const uncovered = changes.files.filter((file) => file.status !== "D" && CODE.test(file.path) && !TEST_PATH.test(file.path) && !changedTests.some((test) => covers(test, stemOf(file.path))));
  if (uncovered.length === 0) return [];
  const tracked = (await git.run(root, ["ls-files", "-z"])).split("\0").filter((path) => TEST_PATH.test(path) && !path.endsWith(".d.ts"));
  return uncovered.map((file) => {
    const existing = tracked.find((test) => covers(test, stemOf(file.path)));
    return { severity: "warn", type: "testy", file: file.path, line: 0, detail: existing === undefined ? "brak testów do zmienionego kodu" : "testy niezmienione: " + existing };
  });
}

/** Znaleziska formatu komunikatu rewizji wobec standardu Conventional Commits oraz reguł tematu. */
function messageFindings(message: string, settings: GitSettings): Finding[] {
  const lines = message.trim().split("\n");
  const header = lines[0] ?? "";
  const note = (severity: Severity, detail: string): Finding => ({ severity, type: "komunikat", file: MESSAGE_FILE, line: 1, detail });
  if (!HEADER.test(header)) return [note("block", "nagłówek niezgodny z Conventional Commits: typ(zakres): temat")];
  const subject = header.slice(header.indexOf(": ") + 2);
  const findings: Finding[] = [];
  if (!/^[a-z]+\(/.test(header)) findings.push(note("warn", "brak zakresu w nagłówku"));
  if (header.length > settings.subjectMax) findings.push(note("warn", "nagłówek ma " + String(header.length) + " znaków (limit " + String(settings.subjectMax) + ")"));
  if (subject.endsWith(".")) findings.push(note("warn", "temat zakończony kropką"));
  if (/^\p{Lu}/u.test(subject)) findings.push(note("warn", "temat zaczyna się wielką literą"));
  if ((lines[1] ?? "") !== "") findings.push(note("warn", "brak pustego wiersza po nagłówku"));
  return findings;
}

/** Wykonuje wybrane kontrole i zwraca znaleziska: blokujące przed uwagami, w kolejności plików. */
async function review(git: Git, root: string, request: ReviewRequest): Promise<Finding[]> {
  const findings: Finding[] = [];
  if (request.checks.has("secrets")) findings.push(...secretFindings(request.changes, git.context));
  if (request.checks.has("scope")) findings.push(...scopeFindings(request.changes, request.scope));
  if (request.checks.has("style")) findings.push(...request.changes.files.flatMap(styleOfFile));
  if (request.checks.has("tests")) findings.push(...(await testFindings(git, root, request.changes)));
  if (request.checks.has("message") && request.message !== "") findings.push(...messageFindings(request.message, git.settings));
  return [...findings.filter((finding) => finding.severity === "block"), ...findings.filter((finding) => finding.severity === "warn")];
}

/** Wiersz tekstowy znaleziska: znacznik wagi, klucz, rodzaj oraz opis. */
function findingLine(finding: Finding): string {
  return (finding.severity === "block" ? "B " : "U ") + findingKey(finding) + " " + finding.type + ": " + finding.detail;
}

/** Werdykt samokontroli: BLOKADA przy znaleziskach blokujących, UWAGI przy samych uwagach, inaczej CZYSTO. */
function verdictOf(findings: readonly Finding[]): string {
  if (findings.some((finding) => finding.severity === "block")) return "BLOKADA";
  return findings.length > 0 ? "UWAGI" : "CZYSTO";
}

async function runReview(input: Input, context: ToolContext): Promise<ToolResult> {
  const git = new Git(context);
  const root = await git.resolve(input["repo"]);
  const paths = git.relativePaths(root, list(input, "paths"));
  const base = text(input, "base");
  const target = text(input, "target");
  const revisions: string[] = [];
  if (target !== "" && base === "") throw new ToolError("invalid_argument", "Pole target wymaga pola base.");
  if (base !== "") revisions.push(await git.commitOf(root, base, "base"));
  if (target !== "") revisions.push(await git.commitOf(root, target, "target"));
  const scope = (text(input, "scope") || "all") as ReviewScope;
  const changes = await gatherChanges(git, root, scope, revisions, paths);
  const selected = list(input, "checks").filter((name): name is Check => (CHECKS as readonly string[]).includes(name));
  const writeScope = list(input, "write_scope");
  const findings = await review(git, root, {
    changes,
    checks: new Set(selected.length > 0 ? selected : CHECKS),
    message: text(input, "message"),
    scope: resolveScope(root, writeScope.length > 0 ? writeScope : git.settings.writeScope),
  });
  const blocking = findings.filter((finding) => finding.severity === "block").length;
  const sum = totals(changes.files);
  const verdict = verdictOf(findings);
  const head = verdict + ": blokujące " + String(blocking) + ", uwagi " + String(findings.length - blocking) + " | pliki " + String(changes.files.length + changes.hidden.length) + " " + signed(sum.added, sum.removed);
  const body = isQuiet(input) ? head : [head, ...findings.map(findingLine)].join("\n");
  return finish(input, body, { root, verdict, blocked: blocking > 0, blocking, warnings: findings.length - blocking, findings, files: changes.files.length + changes.hidden.length, added: sum.added, removed: sum.removed });
}

/**
 * Definicja narzędzia GitReview, które wykonuje samokontrolę różnic przed rewizją: wykrywa
 * sekrety i poświadczenia bez ujawniania wartości, pliki poza zakresem zapisu, zmieniony kod bez
 * zmienionych testów, znaczniki konfliktu, końcowe białe znaki i pozostawione polecenia
 * diagnostyczne oraz sprawdza format komunikatu. Pierwszy wiersz wyniku zawiera werdykt: BLOKADA,
 * UWAGI albo CZYSTO. Narzędzie niczego nie zmienia; błędy repozytorium są zgłaszane jako `ToolError`.
 */
const gitReview = defineTool<Input>({
  name: "GitReview",
  description:
    "Samokontrola różnic przed rewizją. Wykrywa sekrety i poświadczenia (plik, wiersz, rodzaj; bez wypisywania wartości), pliki poza zakresem zapisu, zmieniony kod bez zmienionych testów, znaczniki konfliktu, końcowe białe znaki i pozostawione polecenia diagnostyczne oraz sprawdza format komunikatu. Pierwszy wiersz to werdykt: BLOKADA, UWAGI albo CZYSTO. Domyślnie obejmuje wszystkie zmiany względem HEAD wraz z plikami nieśledzonymi; narzędzie niczego nie zmienia.",
  sideEffects: "read",
  annotations: { readOnlyHint: true },
  inputSchema: {
    type: "object",
    properties: {
      ...REPO,
      ...PATHS,
      scope: { type: "string", enum: ["all", "staged", "working"], description: "Zakres zmian: all (HEAD do stanu roboczego z plikami nieśledzonymi), staged (indeks) albo working (zmiany nieindeksowane). Domyślnie all." },
      base: { type: "string", description: "Rewizja wyjściowa; kontrola różnicy rewizji zamiast zmian roboczych. Domyślnie brak." },
      target: { type: "string", description: "Rewizja docelowa (wymaga base). Domyślnie brak." },
      message: { type: "string", description: "Komunikat planowanej rewizji do sprawdzenia formatu. Domyślnie brak." },
      write_scope: { type: "array", items: { type: "string", minLength: 1 }, maxItems: 50, description: "Katalogi i pliki dozwolonego zakresu zapisu; plik spoza zakresu blokuje. Domyślnie zakres z ustawień Operatora (bez ustawienia brak kontroli)." },
      checks: { type: "array", items: { type: "string", enum: ["secrets", "scope", "tests", "message", "style"] }, maxItems: 5, description: "Wykonywane kontrole. Domyślnie wszystkie." },
      ...COMMON,
    },
    additionalProperties: false,
  },
  run: runReview,
});

export { gitReview, gatherChanges, review, resolveScope, findingKey, findingLine, verdictOf, messageFindings, CHECKS };
export type { KnownState, Finding, Changes, Check, ReviewScope, ReviewRequest };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
