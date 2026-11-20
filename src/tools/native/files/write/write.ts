// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// -----------------------------------------------------------------------------
// Moduł: files/write/write (program files, sektor narzędzi natywnych Danaco Code).
// Odpowiedzialność: moduł definiuje narzędzie atomowego zapisu plików. Obsługuje tworzenie,
//   nadpisywanie oraz dopisywanie treści, zapis wielu plików w jednej transakcji, zapis
//   strukturalny zastępujący wartość wskazanego elementu, dobór końców wierszy oraz praw
//   dostępu, a także kontrolę składni z wycofaniem i alarm przy niezamierzonym usunięciu
//   elementów pliku.
// Zależności: moduł `node:fs`, funkcje definicji narzędzia, błędu i typy z sektora rdzenia
//   narzędzi, funkcje analizy wpływu, składni i różnicy z programu bezpieczeństwa oraz moduły
//   `common`, `compute`, `steps`, `target` i `pycheck` tego podkatalogu.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { chmodSync, existsSync, readFileSync } from "node:fs";
import { ToolError, defineTool } from "../../core/index.ts";
import type { JsonSchemaProperty, ToolContext, ToolResult } from "../../core/index.ts";
import { OUTSIDE_ELEMENTS, analyzeImpact, checkSyntax, decodeText, describeProblem, diffStat, newProblems, toEol, unifiedDiff } from "../../safety/index.ts";
import type { FileEdit, OperationRecord } from "../../safety/index.ts";
import { DIFF, EXPECT_SHA, INTENDED, VALIDATE, VERBOSITY, checkFresh, commit, loadFile, okLine, outcomeResult, readWriteSettings, requireParent, requireUnraced, requireWrite, serialized, stringList, validateMode, contentFor } from "./common.ts";
import type { LoadedFile, WriteSettings } from "./common.ts";
import { leftoverReferences, removedNames } from "./compute.ts";
import { isRemoteWrite } from "./remote.ts";
import { parseSpec, runStep } from "./steps.ts";
import { TARGET } from "./target.ts";
import { syntaxRunner } from "./pycheck.ts";

/** Tryb zapisu pliku: utworzenie, nadpisanie całej treści, dopisanie na końcu albo dopisanie na początku. */
type WriteMode = "create" | "overwrite" | "append" | "prepend";

/** Zapis jednego pliku wyliczony przed transakcją. */
interface PreparedWrite {
  file: LoadedFile;
  after: string;
  target: string[] | null;
  permissions: number | null;
  /** Czy zapis zastępuje całą treść istniejącego pliku: analiza wpływu ocenia wtedy także utratę treści elementów pozostających z nazwy. */
  whole: boolean;
  /** Zapis strukturalny: elementy znikające z wnętrza celu wymagają potwierdzenia. */
  nested?: boolean;
}

const ITEM_PROPERTIES: Record<string, JsonSchemaProperty> = {
  file_path: { type: "string", minLength: 1, description: "Ścieżka pliku do zapisu. Domyślnie brak (wymagany, gdy files jest pominięty)." },
  content: { type: "string", description: "Treść do zapisania; wyklucza content_from. Domyślnie brak." },
  content_from: { type: "string", minLength: 1, description: "Ścieżka pliku z treścią do zapisania; wyklucza content. Domyślnie brak." },
  mode: { type: "string", enum: ["create", "overwrite", "append", "prepend"], description: "Tryb zapisu: create, overwrite, append albo prepend. Domyślnie overwrite." },
  expect_sha256: EXPECT_SHA,
  mkdir_parents: { type: "boolean", description: "Tworzy brakujące katalogi nadrzędne. Domyślnie false." },
  mode_octal: { type: "string", pattern: "^[0-7]{3,4}$", description: "Prawa pliku w zapisie ósemkowym (0644). Domyślnie prawa istniejącego pliku; nowy plik 0644." },
  eol: { type: "string", enum: ["keep", "lf", "crlf"], description: "Końce wierszy treści: keep, lf albo crlf. Domyślnie keep (CRLF tylko, gdy istniejący plik używa CRLF)." },
  target: { ...TARGET, description: "Zapis strukturalny: content zastępuje wartość klucza {key}, sekcję {section} albo symbol {symbol} istniejącego pliku, bez podawania całej treści. Domyślnie brak." },
};

function contentOf(item: Record<string, unknown>, context: ToolContext, label: string): string {
  const direct = item["content"];
  const from = item["content_from"];
  if ((typeof direct === "string") === (typeof from === "string")) throw new ToolError("invalid_argument", label + "Podaj dokładnie jedno z pól content i content_from.");
  if (typeof direct === "string") return direct;
  if (isRemoteWrite(context)) throw new ToolError("unsupported_remote", label + "Pole content_from nie działa na celu zdalnym.", "Treść przekazuje się w polu content.");
  const source = context.guard.check("read", from, context.cwd);
  if (!existsSync(source)) throw new ToolError("not_found", label + "Plik źródłowy nie istnieje: " + source + ".");
  const text = decodeText(readFileSync(source));
  if (text === null) throw new ToolError("binary", label + "Plik źródłowy nie jest tekstem UTF-8: " + source + ".");
  return text;
}

function shapeEol(file: LoadedFile, text: string, eol: unknown): string {
  if (eol === "lf") return toEol(text, "\n");
  if (eol === "crlf" || (file.exists && file.eol === "\r\n")) return toEol(text, "\r\n");
  return text;
}

/** Łączy dwie części treści na granicy wierszy: część pierwsza bez końcowego znaku nowego wiersza dostaje go, aby wiersze się nie skleiły. */
function joinLines(first: string, second: string, eol: string): string {
  return first === "" || second === "" || /[\r\n]$/.test(first) ? first + second : first + (eol === "" ? "\n" : eol) + second;
}

/** Treść po zapisie całego pliku: tryb zapisu, końce wierszy pliku i zachowany końcowy znak nowego wiersza. */
function wholeContent(file: LoadedFile, content: string, mode: WriteMode, eol: unknown): string {
  const joined = mode === "append" ? joinLines(file.text, content, file.eol) : mode === "prepend" ? joinLines(content, file.text, file.eol) : content;
  const shaped = shapeEol(file, joined, eol);
  const ending = file.eol;
  return file.exists && file.text.endsWith("\n") && shaped !== "" && !shaped.endsWith("\n") ? shaped + ending : shaped;
}

/** Cel zapisu całego pliku: elementy zmienione są celem, elementy znikające wymagają potwierdzenia. */
function wholeTarget(file: LoadedFile, after: string): string[] | null {
  if (!file.exists) return null;
  const report = analyzeImpact({ path: file.path, before: file.text, after });
  return [OUTSIDE_ELEMENTS, ...report.touched.filter((item) => item.effect === "changed").map((item) => item.path)];
}

/**
 * Przygotowuje zapis jednego pliku: wczytuje plik, ustala tryb i treść wynikową, sprawdza warunki
 * zapisu oraz wyznacza cel ochrony przed niezamierzonym usunięciem elementów.
 *
 * @param item Pola pojedynczego zapisu.
 * @param context Kontekst wywołania narzędzia.
 * @param settings Ustawienia narzędzi zapisu.
 * @param label Przedrostek komunikatów błędu wskazujący położenie pozycji w wsadzie.
 * @returns Przygotowany zapis gotowy do transakcji.
 * @throws Błąd narzędzia, gdy warunki zapisu nie są spełnione (plik istnieje, brak pliku, nieaktualna suma).
 */
function prepareWrite(item: Record<string, unknown>, context: ToolContext, settings: WriteSettings, label: string): PreparedWrite {
  const file = loadFile(context, item["file_path"], settings);
  const content = contentOf(item, context, label);
  const mode = (item["mode"] as WriteMode | undefined) ?? "overwrite";
  if (mode === "create" && file.exists) throw new ToolError("exists", label + "Plik już istnieje: " + file.path + ".", "Użyj mode=overwrite albo narzędzia Edit.");
  requireParent(file.path, item["mkdir_parents"] === true, context);
  const permissions = typeof item["mode_octal"] === "string" ? Number.parseInt(item["mode_octal"], 8) : null;
  if (item["target"] !== undefined) {
    if (!file.exists) throw new ToolError("not_found", label + "Zapis strukturalny wymaga istniejącego pliku: " + file.path + ".");
    checkFresh(context, file, item["expect_sha256"], settings);
    const step = runStep(file.path, file.text, parseSpec({ new_string: content, target: item["target"] }, label), { allowRemoval: false });
    return { file, after: step.text, target: step.targets, permissions, whole: false, nested: true };
  }
  if (mode === "overwrite") checkFresh(context, file, item["expect_sha256"], settings);
  if (mode === "overwrite" && typeof item["expect_sha256"] !== "string") requireUnraced(context, file.path);
  const after = wholeContent(file, content, mode, item["eol"]);
  return { file, after, target: wholeTarget(file, after), permissions, whole: mode === "overwrite" && file.exists };
}

function writeItems(input: Record<string, unknown>): Record<string, unknown>[] {
  const files = input["files"];
  if (Array.isArray(files)) {
    if (input["file_path"] !== undefined || input["content"] !== undefined) throw new ToolError("invalid_argument", "Lista files wyklucza pola file_path i content.");
    return files as Record<string, unknown>[];
  }
  if (typeof input["file_path"] !== "string") throw new ToolError("invalid_argument", "Podaj file_path albo listę files.");
  return [input];
}

async function previewRows(input: Record<string, unknown>, context: ToolContext, prepared: readonly PreparedWrite[]): Promise<string[]> {
  const runner = syntaxRunner(context);
  const rows: string[] = [];
  for (const item of prepared) {
    const stat = diffStat(item.file.text, item.after);
    const fresh = newProblems(item.file.exists ? await checkSyntax(item.file.path, item.file.text, runner) : [], await checkSyntax(item.file.path, item.after, runner));
    const syntax = fresh.length === 0 ? "składnia OK" : "BŁĄD SKŁADNI " + fresh.map((problem) => describeProblem(item.file.path, problem)).join("; ");
    rows.push("PODGLĄD " + item.file.path + " +" + String(stat.added) + " -" + String(stat.removed) + " " + String(Buffer.byteLength(item.after)) + " B, " + syntax + " (nic nie zapisano)");
    if (input["diff"] !== "none" && input["diff"] !== "stat") rows.push(unifiedDiff(item.file.text, item.after, item.file.path).trimEnd());
  }
  return rows.filter((row) => row !== "");
}

/** Nadaje prawa istniejącemu plikowi: na hoście lokalnym wywołaniem systemowym, na celu zdalnym programem `chmod`. */
async function setMode(context: ToolContext, path: string, mode: number): Promise<void> {
  if (!isRemoteWrite(context)) {
    chmodSync(path, mode);
    return;
  }
  const outcome = await context.spawn({ argv: ["chmod", mode.toString(8), "--", path], timeoutMs: 15_000 });
  if (outcome.exitCode !== 0) throw new ToolError("chmod_failed", "Nie udało się nadać praw plikowi na celu zdalnym: " + path + ".");
}

async function appliedRows(input: Record<string, unknown>, prepared: readonly PreparedWrite[], operation: OperationRecord | null, context: ToolContext): Promise<string[]> {
  const rows: string[] = [];
  for (const item of prepared) {
    const record = operation?.files.find((file) => file.path === item.file.path);
    if (record === undefined || operation === null) {
      rows.push("OK " + item.file.path + " bez zmian");
      continue;
    }
    if (item.permissions !== null && item.file.exists) await setMode(context, item.file.path, item.permissions);
    rows.push(okLine(record, operation));
    if (input["diff"] === "unified") rows.push(unifiedDiff(item.file.text, item.after, item.file.path).trimEnd());
  }
  return rows;
}

/** Zapis jednego albo wielu plików jedną transakcją: alarm przy znikających elementach, kontrola składni z wycofaniem. */
async function runWrite(input: Record<string, unknown>, context: ToolContext): Promise<ToolResult> {
  const settings = readWriteSettings(context.env);
  const items = writeItems(input);
  return serialized(context, items.map((item) => item["file_path"]), () => writeFiles(input, context, settings, items));
}

/**
 * Przygotowuje i zapisuje jeden lub wiele plików w jednej transakcji albo zwraca podgląd zmian,
 * z kontrolą składni, samoczynnym wycofaniem oraz wykryciem pozostawionych odwołań.
 *
 * @param input Wartości wejściowe wywołania narzędzia.
 * @param context Kontekst wywołania narzędzia.
 * @param settings Ustawienia narzędzi zapisu.
 * @param items Lista pozycji zapisu.
 * @returns Obietnica rozwiązywana wynikiem narzędzia opisującym rezultat zapisu.
 * @throws Błąd argumentu, gdy wsad wymienia ten sam plik więcej niż raz.
 */
async function writeFiles(input: Record<string, unknown>, context: ToolContext, settings: WriteSettings, items: Record<string, unknown>[]): Promise<ToolResult> {
  const prepared = items.map((item, index) => prepareWrite(item, context, settings, Array.isArray(input["files"]) ? "files[" + String(index) + "]: " : ""));
  const paths = prepared.map((item) => item.file.path);
  if (new Set(paths).size !== paths.length) throw new ToolError("invalid_argument", "Lista files wymienia ten sam plik więcej niż raz.");
  const preview = input["dry_run"] === true;
  const edits: FileEdit[] = prepared.map((item) => ({ path: item.file.path, content: contentFor(item.file, item.after), target: item.target, ...(item.whole ? { whole: true } : {}), ...(item.nested === true ? { nested: true } : {}), ...(item.permissions === null || item.file.exists ? {} : { mode: item.permissions }) }));
  if (!preview) await requireWrite(context, paths, settings);
  const result = await commit(context, {
    summary: "zapis plików: " + String(paths.length),
    edits,
    before: new Map(prepared.map((item) => [item.file.path, item.file.exists ? item.file.text : null])),
    intended: stringList(input["intended"]),
    validate: validateMode(input, settings),
    preview,
    targetLabel: "zapis treści; elementy znikające z pliku wymagają potwierdzenia",
  });
  const status = result.outcome.status;
  if (status === "blocked" || status === "rolled_back") return outcomeResult(result, paths.join(", "));
  if (status === "preview") return { text: (await previewRows(input, context, prepared)).join("\n"), data: { status } };
  const rows = await appliedRows(input, prepared, result.outcome.operation, context);
  rows.push(...(await leftoverReferences(context, prepared.flatMap((item) => (item.file.exists ? removedNames(item.file.path, item.file.text, item.after) : [])), paths)));
  if (result.warnings.length > 0) rows.push("UWAGA składnia: " + result.warnings.join("; "));
  const operation = result.outcome.operation;
  return { text: rows.join("\n"), data: { status, operation: operation?.id ?? null, files: operation?.files.map((file) => ({ path: file.path, sha256: file.afterHash, added: file.added, removed: file.removed })) ?? [] } };
}

/** Definicja narzędzia `Write` udostępniającego atomowy zapis plików z ochroną przed niezamierzonym usunięciem treści. */
const write = defineTool({
  name: "Write",
  description:
    "Zapisuje plik atomowo: tworzy, nadpisuje albo dopisuje treść; wiele plików (files) jako jedna transakcja; zapis strukturalny (target) zastępuje wartość klucza, sekcję albo symbol. Nadpisanie, po którym z pliku znikają funkcje, klucze albo sekcje, wstrzymuje zapis alarmem; nowy błąd składni wycofuje zapis. Wynik: OK ścieżka +N -M sha=… op=op-N.",
  sideEffects: "write",
  annotations: { destructiveHint: true },
  inputSchema: {
    type: "object",
    properties: {
      ...ITEM_PROPERTIES,
      files: {
        type: "array",
        minItems: 1,
        maxItems: 100,
        items: { type: "object", properties: ITEM_PROPERTIES, required: ["file_path"], additionalProperties: false },
        description: "Wsad plików zapisywanych jedną transakcją (wszystkie albo żaden); pozycja ma pola jak pojedynczy zapis. Domyślnie brak.",
      },
      skip_if_identical: { type: "boolean", description: "Treść identyczna z plikiem nie tworzy operacji; wartość false jest przyjmowana dla zgodności i nie wymusza zapisu. Domyślnie true." },
      diff: DIFF,
      validate: VALIDATE,
      dry_run: { type: "boolean", description: "Zwraca różnicę, wynik kontroli składni i rozmiar bez zapisu. Domyślnie false." },
      intended: INTENDED,
      verbosity: VERBOSITY,
    },
    additionalProperties: false,
  },
  run: runWrite,
});

export { write };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
