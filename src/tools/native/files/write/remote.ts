// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: files/write/remote (program files, sektor narzędzi natywnych Danaco Code).
// Odpowiedzialność: moduł realizuje zapis plików na celu zdalnym przez transport wykonania. Przed zmianą
//   odczytuje stan plików celu do migawki wywołania, dzięki czemu przygotowanie zmiany korzysta z tej samej
//   logiki co zapis lokalny, a następnie zapisuje treść przez transport z kontrolą składni przed zapisem.
//   Zapis zdalny nie prowadzi dziennika cofania hosta lokalnego: operacja ma identyfikator o przedrostku
//   `zdalna-`, którego narzędzie cofania nie rozpoznaje.
// Zależności: moduł `node:path`, rdzeń narzędzi natywnych, warstwa bezpieczeństwa (różnice, kontrola składni,
//   skrót, rozpoznanie końców wierszy), typy zapisu z modułu wspólnego oraz uruchamianie kontroli składni.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { posix } from "node:path";
import { ToolError } from "../../core/index.ts";
import type { ToolContext } from "../../core/index.ts";
import { checkSyntax, describeProblem, detectEol, diffStat, newProblems, sha256, unifiedDiff } from "../../safety/index.ts";
import type { ChangeOutcome, FileChange, OperationRecord } from "../../safety/index.ts";
import type { CommitRequest, CommitResult, LoadedFile, WriteSettings } from "./common.ts";
import { syntaxRunner } from "./pycheck.ts";

const BYTE_ORDER_MARK = "\uFEFF";
const REPLACEMENT = "\uFFFD";
const PREFIX = "zdalna-";

/** Typ dotyczy: stan wpisu na celu zdalnym odczytany przed przygotowaniem zmiany: istnienie, rodzaj, rozmiar, prawa i treść. */
interface RemoteEntry {
  exists: boolean;
  isDirectory: boolean;
  size: number;
  mode: number;
  /** Treść pliku; `null`, gdy plik przekracza limit rozmiaru albo nie jest zwykłym plikiem. */
  raw: string | null;
}

interface Snapshot {
  files: Map<string, RemoteEntry>;
  parents: Map<string, boolean>;
}

const SNAPSHOTS = new WeakMap<ToolContext, Snapshot>();
let operations = 0;

function snapshotOf(context: ToolContext): Snapshot {
  let found = SNAPSHOTS.get(context);
  if (found === undefined) {
    found = { files: new Map(), parents: new Map() };
    SNAPSHOTS.set(context, found);
  }
  return found;
}

/**
 * Rozstrzyga, czy wywołanie zapisuje na celu zdalnym.
 *
 * @param context Kontekst wywołania narzędzia.
 * @returns Wartość prawdziwą, gdy transport sesji nie jest hostem lokalnym.
 */
function isRemoteWrite(context: ToolContext): boolean {
  return context.transport.kind !== "local";
}

/**
 * Odczytuje stan wskazanych plików celu zdalnego do migawki wywołania. Ścieżka odrzucona przez strażnicę jest
 * pomijana; to samo sprawdzenie zgłosi błąd przy właściwym wczytaniu pliku.
 *
 * @param context Kontekst wywołania narzędzia.
 * @param rawPaths Ścieżki podane w wywołaniu; wartości inne niż napisy są pomijane.
 * @param maxBytes Najwyższy rozmiar pliku odczytywanego w całości.
 */
async function prefetchRemote(context: ToolContext, rawPaths: readonly unknown[], maxBytes: number): Promise<void> {
  const snapshot = snapshotOf(context);
  for (const raw of rawPaths) {
    if (typeof raw !== "string") continue;
    let path: string;
    try {
      path = context.guard.check("write", raw, context.cwd);
    } catch {
      continue;
    }
    const meta = await context.transport.fs.stat(path).catch(() => null);
    if (meta === null) snapshot.files.set(path, { exists: false, isDirectory: false, size: 0, mode: 0, raw: null });
    else {
      const readable = meta.isFile && meta.size <= maxBytes;
      const content = readable ? await context.transport.fs.readFile(path) : null;
      snapshot.files.set(path, { exists: true, isDirectory: meta.isDirectory, size: meta.size, mode: meta.mode, raw: content });
    }
    const parent = posix.dirname(path);
    if (!snapshot.parents.has(parent)) snapshot.parents.set(parent, await context.transport.fs.exists(parent));
  }
}

/**
 * Wczytuje plik z migawki celu zdalnego w tej samej postaci co odczyt lokalny.
 *
 * @param context Kontekst wywołania narzędzia z wypełnioną migawką.
 * @param rawPath Ścieżka podana w wywołaniu.
 * @param settings Ustawienia narzędzi zapisu.
 * @param access Rodzaj dostępu sprawdzany przez strażnicę.
 * @returns Wczytany plik: treść bez znacznika BOM, skrót, styl końców wierszy i prawa.
 * @throws Błąd narzędzia, gdy ścieżka jest katalogiem, plik jest zbyt duży albo nie jest tekstem UTF-8.
 */
function loadRemoteFile(context: ToolContext, rawPath: unknown, settings: WriteSettings, access: "read" | "write"): LoadedFile {
  const path = context.guard.check(access, rawPath, context.cwd);
  const entry = snapshotOf(context).files.get(path);
  if (entry === undefined) throw new ToolError("unsupported_remote", "Ta operacja zapisu nie działa na celu zdalnym: " + path + ".", "Na celu zdalnym działają Write i Edit na wskazanych plikach.");
  if (!entry.exists) return { path, exists: false, text: "", sha256: null, marked: false, eol: "\n", mode: null };
  if (entry.isDirectory) throw new ToolError("is_directory", "Ścieżka jest katalogiem: " + path + ".");
  if (entry.size > settings.maxBytes) throw new ToolError("too_large", "Plik ma " + String(entry.size) + " B, limit zmiany to " + String(settings.maxBytes) + " B: " + path + ".");
  if (entry.raw === null || entry.raw.includes(REPLACEMENT)) throw new ToolError("binary", "Plik nie jest tekstem UTF-8: " + path + ".");
  const marked = entry.raw.startsWith(BYTE_ORDER_MARK);
  const text = marked ? entry.raw.slice(1) : entry.raw;
  return { path, exists: true, text, sha256: sha256(Buffer.from(entry.raw, "utf8")), marked, eol: detectEol(text), mode: entry.mode & 0o7777 };
}

/**
 * Sprawdza z migawki, czy katalog nadrzędny pliku istnieje na celu zdalnym.
 *
 * @param context Kontekst wywołania narzędzia z wypełnioną migawką.
 * @param path Ścieżka pliku.
 * @returns Wartość prawdziwą, gdy katalog nadrzędny istnieje; nieznany w migawce uznaje się za nieistniejący.
 */
function parentExistsRemote(context: ToolContext, path: string): boolean {
  return snapshotOf(context).parents.get(posix.dirname(path)) === true;
}

/**
 * Wskazuje pliki celu zdalnego oznaczone tylko do odczytu, czyli istniejące zwykłe pliki bez żadnego bitu zapisu.
 *
 * @param context Kontekst wywołania narzędzia z wypełnioną migawką.
 * @param paths Ścieżki do sprawdzenia.
 * @returns Ścieżki plików tylko do odczytu.
 */
function readOnlyRemote(context: ToolContext, paths: readonly string[]): string[] {
  const files = snapshotOf(context).files;
  return paths.filter((path) => {
    const entry = files.get(path);
    return entry !== undefined && entry.exists && !entry.isDirectory && (entry.mode & 0o222) === 0;
  });
}

function operationOf(context: ToolContext, request: CommitRequest, files: FileChange[]): OperationRecord {
  operations += 1;
  return { id: PREFIX + String(operations), at: context.clock.now(), tool: context.call.tool, work: context.call.id, summary: request.summary, state: "committed", reason: null, undoes: [], files, diffPath: null };
}

function outcomeOf(status: ChangeOutcome["status"], text: string, extra: Partial<ChangeOutcome> = {}): ChangeOutcome {
  return { status, operation: null, impact: [], problems: [], diff: "", text, ...extra };
}

/** Typ dotyczy: zmiana jednego pliku do zapisu: ścieżka, treść przed i po, prawa nowego pliku. */
interface Pending {
  path: string;
  before: string | null;
  after: string | null;
  mode: number | undefined;
}

async function applyPending(context: ToolContext, item: Pending, parentKnown: boolean): Promise<FileChange> {
  const fs = context.transport.fs;
  const existed = item.before !== null;
  if (item.after === null) {
    await fs.remove(item.path);
  } else {
    if (!parentKnown) await fs.mkdir(posix.dirname(item.path), { recursive: true });
    await fs.writeFile(item.path, item.after);
    if (!existed && item.mode !== undefined) {
      const outcome = await context.spawn({ argv: ["chmod", item.mode.toString(8), "--", item.path], timeoutMs: 15_000 });
      if (outcome.exitCode !== 0) throw new ToolError("chmod_failed", "Nie udało się nadać praw nowemu plikowi na celu zdalnym: " + item.path + ".");
    }
  }
  const stat = diffStat(item.before ?? "", item.after ?? "");
  const action = item.after === null ? "delete" : existed ? "modify" : "create";
  return { path: item.path, action, directory: false, beforeHash: item.before === null ? null : sha256(Buffer.from(item.before, "utf8")), afterHash: item.after === null ? null : sha256(Buffer.from(item.after, "utf8")), mode: item.mode ?? null, snapshot: null, trash: null, revived: null, added: stat.added, removed: stat.removed, undoneBy: null };
}

/**
 * Zapisuje zmiany plików na celu zdalnym: kontrola składni przed zapisem (nowy błąd odrzuca zmianę w całości),
 * podgląd bez zapisu, zapis przez transport i zapis operacji o identyfikatorze `zdalna-N`.
 *
 * @param context Kontekst wywołania narzędzia.
 * @param request Żądanie zapisu: zmiany plików, treść sprzed zmiany i poziom kontroli składni.
 * @returns Wynik zapisu w postaci zgodnej z zapisem lokalnym.
 */
async function remoteCommit(context: ToolContext, request: CommitRequest): Promise<CommitResult> {
  const pending: Pending[] = request.edits.map((edit) => ({ path: edit.path, before: request.before.get(edit.path) ?? null, after: edit.content, mode: edit.mode }));
  const changed = pending.filter((item) => item.before !== item.after);
  if (changed.length === 0) return { outcome: outcomeOf("unchanged", "bez zmian"), warnings: [] };
  const runner = syntaxRunner(context);
  const problems: string[] = [];
  for (const item of changed) {
    if (item.after === null) continue;
    const known = item.before === null ? [] : await checkSyntax(item.path, item.before, runner);
    for (const problem of newProblems(known, await checkSyntax(item.path, item.after, runner))) problems.push(describeProblem(item.path, problem));
  }
  const diff = changed.map((item) => unifiedDiff(item.before ?? "", item.after ?? "", item.path).trimEnd()).join("\n");
  if (request.preview) return { outcome: outcomeOf("preview", "", { diff }), warnings: [] };
  if (problems.length > 0 && request.validate === "reject") return { outcome: outcomeOf("rolled_back", "ODRZUCONO przed zapisem: zmiana wprowadza nowy błąd, pliki bez zmian.\n" + problems.map((row) => "  " + row).join("\n")), warnings: [] };
  const files: FileChange[] = [];
  const parents = snapshotOf(context).parents;
  for (const item of changed) files.push(await applyPending(context, item, parents.get(posix.dirname(item.path)) === true));
  const operation = operationOf(context, request, files);
  return { outcome: outcomeOf("applied", "", { operation, diff }), warnings: request.validate === "warn" ? problems : [] };
}

export { isRemoteWrite, loadRemoteFile, parentExistsRemote, prefetchRemote, readOnlyRemote, remoteCommit };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
