// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł zapisu plików narzędzi Write, Edit i NotebookEdit. Odpowiada za cel zapisu po polityce
// i korzeniach dozwolonych, kontrolę „zmieniony od odczytu”, zapis atomowy z zachowaniem praw
// i atrybutów, zapis w miejscu, kopie zapasowe, blokady, bramkę uprawnień i zdarzenia zmian.

import { chmodSync, chownSync, closeSync, fstatSync, fsyncSync, ftruncateSync, linkSync, mkdirSync, openSync, readdirSync, readFileSync, renameSync, statSync, unlinkSync, writeFileSync, writeSync } from "node:fs";
import type { Stats } from "node:fs";
import { basename, dirname, join } from "node:path";
import { diff as diffNode, viewModel } from "../../view/index.ts";
import type { DiffHunk, DiffLine } from "../../view/index.ts";
import { ToolError } from "../tool.ts";
import { checkPath, isProtected, isUnder, realpathLenient } from "./guard.ts";
import type { FilesRun } from "./common.ts";
import { sha256Hex } from "./paging.ts";
import { backupDir, expandHome } from "./settings.ts";
import { stampSidecar } from "./marking.ts";
import { lineStat, readFile, unifiedDiff } from "./write-doc.ts";

// --- Cel zapisu i kontrola świeżości ---
/** Cel zapisu po `checkPath("write")` i kontroli korzeni `ROOTS_ALLOWED`. */
function resolveTarget(run: FilesRun, filePath: string): string {
  const real = checkPath(filePath, run.settings, run.cwd, run.env);
  const roots = run.settings.ROOTS_ALLOWED;
  if (roots.length > 0 && !roots.some((root) => isUnder(real, realpathLenient(expandHome(root, run.env)))))
    throw new ToolError("protected_path", "write outside the allowed directories (DANACO_TOOLS_FILES_ROOTS_ALLOWED).");
  return real;
}

/**
 * Wpis rejestru po kontroli albo `undefined`, gdy kontrola opiera się na `expect_sha256` albo jest
 * wyłączona.
 */
function checkFresh(run: FilesRun, path: string, raw: Uint8Array, expectSha: string): { partial: boolean; ranges: number[][] | null } | undefined {
  const current = sha256Hex(raw);
  if (expectSha !== "") {
    if (!current.startsWith(expectSha)) throw new ToolError("stale", "file hash differs from expect_sha256: the file was changed.", "Read the file again with Read and repeat the change.");
    return undefined;
  }
  if (!run.settings.STALE_CHECK) return undefined;
  const entry = run.registry.getRead(path);
  if (entry === undefined) throw new ToolError("stale", "file was not read in this session; writing an existing file requires a prior read.", "Read the file with Read or give expect_sha256.");
  if (entry.sha256 !== current) throw new ToolError("stale", "file was changed after the last read in this session.", "Read the file again with Read and repeat the change.");
  return { partial: entry.partial, ranges: entry.ranges };
}

/** Po własnym zapisie plik liczy się jako odczytany w nowej postaci. */
function register(run: FilesRun, path: string, data: Uint8Array, info: Stats): void {
  try {
    run.registry.recordRead(path, sha256Hex(data), info.mtimeMs / 1000, data.length, false);
  } catch {
    return;
  }
}

// --- Zapis atomowy ---
/**
 * Czy zapis musi być w miejscu: twarde dowiązania albo plik cudzego konta (proces
 * nieuprzywilejowany).
 */
function needsInPlaceWrite(existing: Stats): boolean {
  const euid = process.geteuid?.() ?? 0;
  return existing.nlink > 1 || (existing.uid !== euid && euid !== 0);
}

/** Kontrola niezmienności pliku między odczytem a podmianą (mtime, rozmiar, inode). */
function verifyUnchanged(current: Stats, existing: Stats): void {
  if (current.mtimeMs !== existing.mtimeMs || current.size !== existing.size || current.ino !== existing.ino)
    throw new ToolError("stale", "file changed during the operation; nothing was written.", "Read the file again and repeat the change.");
}

/** Błąd uprawnień jako `permission` z opisem działania, bez surowego komunikatu systemu. */
function permissionError(action: string): ToolError {
  return new ToolError("permission", "no permission: " + action + ".", "Check the file and directory permissions or use another path.");
}

/** Czy błąd systemu to brak uprawnień. */
function isPermission(failure: unknown): boolean {
  const code = (failure as NodeJS.ErrnoException).code;
  return code === "EACCES" || code === "EPERM";
}

/** Zapis w istniejącym pliku: kontrola niezmienności, zmiana praw, zapis od zera i skrócenie. */
function writeInPlace(path: string, data: Uint8Array, existing: Stats, mode: number | undefined): Stats {
  let fd: number;
  try {
    fd = openSync(path, "r+");
  } catch (failure) {
    if (isPermission(failure)) throw permissionError("writing to the file");
    throw failure;
  }
  try {
    verifyUnchanged(fstatSync(fd), existing);
    if (mode !== undefined) {
      try {
        chmodSync(path, mode);
      } catch (failure) {
        if (isPermission(failure)) throw permissionError("changing file permissions");
        throw failure;
      }
    }
    let offset = 0;
    while (offset < data.length) offset += writeSync(fd, data, offset, data.length - offset, offset);
    ftruncateSync(fd, data.length);
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
  return statSync(path);
}

/** Kopiuje atrybuty rozszerzone (brak w Bun → pominięte). */
function copyXattrs(_source: string, _target: string): void {
  return;
}

/**
 * Publikacja nowego pliku przez twarde dowiązanie; istniejący cel to `stale`; brak obsługi →
 * rename.
 */
function publishNewFile(temporary: string, path: string): void {
  try {
    linkSync(temporary, path);
  } catch (failure) {
    const code = (failure as NodeJS.ErrnoException).code;
    if (code === "EEXIST") throw new ToolError("stale", "file was created concurrently; nothing was written.", "Read the file and repeat the change.");
    if (!["EPERM", "ENOTSUP", "EOPNOTSUPP", "ENOSYS", "EMLINK"].includes(code ?? "")) throw failure;
    let exists = false;
    try {
      statSync(path);
      exists = true;
    } catch {
      exists = false;
    }
    if (exists) throw new ToolError("stale", "file was created concurrently; nothing was written.", "Read the file and repeat the change.");
    renameSync(temporary, path);
    return;
  }
  unlinkSync(temporary);
}

/** Maska tworzenia plików procesu. */
function processUmask(): number {
  try {
    const status = readFileSync("/proc/self/status", "ascii");
    const match = /^Umask:\s+(\d+)/m.exec(status);
    if (match !== null) return parseInt(match[1]!, 8);
  } catch {
    return 0o022;
  }
  return 0o022;
}

/**
 * Zapis przez plik tymczasowy w katalogu docelowym; zwraca `[stat nowego pliku, czy atomowy]`.
 * Istniejący plik jest podmieniany po kontroli niezmienności z zachowaniem praw, konta i grupy;
 * nowy publikowany przez `link`; twarde dowiązania, cudze konto i katalog bez prawa zapisu dają
 * zapis w miejscu.
 */
function writeFile(path: string, data: Uint8Array, existing: Stats | undefined, mode: number | undefined): [Stats, boolean] {
  if (existing !== undefined && needsInPlaceWrite(existing)) return [writeInPlace(path, data, existing, mode), false];
  const directory = dirname(path) || ".";
  const temporary = join(directory, ".dcc-tmp-" + process.pid + "-" + Math.random().toString(36).slice(2, 10));
  let fd: number;
  try {
    fd = openSync(temporary, "wx", 0o600);
  } catch (failure) {
    if (isPermission(failure)) {
      if (existing === undefined) throw permissionError("writing a file in this directory");
      try {
        return [writeInPlace(path, data, existing, mode), false];
      } catch (inner) {
        if (isPermission(inner)) throw permissionError("writing to the file");
        throw inner;
      }
    }
    throw failure;
  }
  try {
    try {
      writeSync(fd, data);
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
    if (existing !== undefined) {
      copyXattrs(path, temporary);
      try {
        chownSync(temporary, existing.uid, existing.gid);
      } catch {
        void 0;
      }
      chmodSync(temporary, existing.mode & 0o7777);
    } else chmodSync(temporary, 0o666 & ~processUmask());
    if (mode !== undefined) chmodSync(temporary, mode);
    if (existing === undefined) publishNewFile(temporary, path);
    else {
      try {
        verifyUnchanged(statSync(path), existing);
      } catch (failure) {
        if ((failure as NodeJS.ErrnoException).code === "ENOENT") throw new ToolError("stale", "file changed during the operation; nothing was written.", "Read the file again and repeat the change.");
        throw failure;
      }
      renameSync(temporary, path);
    }
  } catch (failure) {
    try {
      unlinkSync(temporary);
    } catch {
      void 0;
    }
    throw failure;
  }
  return [statSync(path), true];
}

/** Zapis atomowy z przekształceniem braku uprawnień na `permission`. */
function atomicWrite(path: string, data: Uint8Array, existing: Stats | undefined, mode?: number): [Stats, boolean] {
  try {
    return writeFile(path, data, existing, mode);
  } catch (failure) {
    if (failure instanceof ToolError) throw failure;
    if (isPermission(failure)) throw permissionError("writing a file in this directory");
    throw failure;
  }
}

// --- Kopie zapasowe ---
/** Kopia `.bak` (0600) przed zmianą; pusty napis, gdy zapis się nie powiódł. */
function backupFile(run: FilesRun, path: string, data: Uint8Array): string {
  const directory = backupDir(run.settings, run.env);
  try {
    mkdirSync(directory, { recursive: true, mode: 0o700 });
    const stamp = new Date(run.ctx.clock.now()).toISOString().replace(/[-:]/g, "").replace(/\.\d{3}Z$/, "").replace("T", "T");
    const target = join(directory, basename(path) + "." + stamp + "." + sha256Hex(data).slice(0, 8) + ".bak");
    writeFileSync(target, data, { mode: 0o600, flag: "w" });
    chmodSync(target, 0o600);
    return target;
  } catch {
    return "";
  }
}

/** Czy kopia jest żądana: pole `backup`, a bez niego ustawienie `BACKUP`. */
function backupRequested(run: FilesRun, arg: Record<string, unknown>): boolean {
  return arg["backup"] === undefined || arg["backup"] === null ? run.settings.BACKUP : arg["backup"] === true;
}

/** Najnowsza kopia `.bak` pliku zrobiona z bajtów `source`; pusty napis, gdy brak. */
function backupPathFor(run: FilesRun, path: string, source: Uint8Array | undefined): string {
  if (source === undefined) return "";
  const directory = backupDir(run.settings, run.env);
  const prefix = basename(path) + ".";
  const suffix = "." + sha256Hex(source).slice(0, 8) + ".bak";
  try {
    const found = readdirSync(directory).filter((name) => name.startsWith(prefix) && name.endsWith(suffix)).map((name) => join(directory, name));
    found.sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs || (a < b ? 1 : -1));
    return found[0] ?? "";
  } catch {
    return "";
  }
}

// --- Zatwierdzenie zapisu i zdarzenie zmiany ---
/** Cel zapisu: ścieżka, dotychczasowa treść i stat (brak dla nowego pliku). */
interface WriteTarget {
  path: string;
  raw: Uint8Array | undefined;
  existing: Stats | undefined;
}

/** Kopia (gdy żądana), zapis atomowy i rejestracja odczytu; zwraca ostrzeżenia dla wyniku. */
function commitWrite(run: FilesRun, target: WriteTarget, data: Uint8Array, backup: boolean, mode?: number): string[] {
  if (backup && target.raw !== undefined && backupFile(run, target.path, target.raw) === "")
    throw new ToolError("invalid_argument", "backup copy was not created; write aborted.", "Check the DANACO_TOOLS_FILES_BACKUP_DIR directory.");
  const [written, atomic] = atomicWrite(target.path, data, target.existing, mode);
  register(run, target.path, data, written);
  const warnings = atomic ? [] : ["warn: non-atomic write (hard links, foreign file account or directory without write permission)"];
  return [...warnings, ...stampSidecar(target.path, data)];
}

/** Wzorce nazw plików z sekretami; dla nich podgląd bez treści. */
const SECRET_NAME_PATTERNS = [/^\.env$/, /^\.env\..*/, /\.env$/, /credentials/, /secret/, /\.pem$/, /\.key$/, /\.p12$/, /\.pfx$/, /\.jks$/, /\.keystore$/, /^id_rsa/, /^id_dsa/, /^id_ecdsa/, /^id_ed25519/, /^\.netrc$/, /^\.npmrc$/, /^\.pgpass$/];

/** Powód pominięcia diffu w podglądzie albo pusty napis. */
function previewWithheld(run: FilesRun, path: string, oldText: string, newText: string): string {
  const name = basename(path).toLowerCase();
  if (SECRET_NAME_PATTERNS.some((pattern) => pattern.test(name)) || isProtected(path, run.settings, run.cwd, run.env)) return "diff withheld: protected file";
  const lines = oldText.split("\n").length + newText.split("\n").length;
  if (oldText.length + newText.length > run.settings.DIFF_MAX_CHARS || lines > run.settings.DIFF_MAX_LINES || oldText.slice(0, 8192).includes("\0") || newText.slice(0, 8192).includes("\0")) return "diff withheld: size";
  return "";
}

/** Sekcje diffu widoku z tekstu unified. */
function diffHunks(text: string): DiffHunk[] {
  const hunks: DiffHunk[] = [];
  let current: DiffHunk | undefined;
  for (const line of text.split("\n")) {
    if (line.startsWith("@@")) {
      current = { header: line, lines: [] };
      hunks.push(current);
    } else if (current !== undefined && !line.startsWith("---") && !line.startsWith("+++")) {
      const kind: DiffLine["kind"] = line.startsWith("+") ? "add" : line.startsWith("-") ? "del" : "ctx";
      current.lines.push({ kind, text: line.slice(1) });
    }
  }
  return hunks;
}

/**
 * Zdarzenie podglądu po zmianie pliku: diff unified albo samo podsumowanie (chroniony, duży,
 * binarny).
 */
function emitChange(run: FilesRun, tool: string, path: string, oldText: string, newText: string, dryRun: boolean, binarySize?: number, statHint?: [number, number]): void {
  if (dryRun) return;
  if (binarySize !== undefined) {
    run.ctx.emit(viewModel({ kind: "keyvalue", title: "change", props: { entries: [{ key: "tool", value: tool }, { key: "target", value: path }, { key: "summary", value: "+0 -0, binary: " + binarySize + " B" }] } }));
    return;
  }
  if (oldText === newText) return;
  const [added, removed] = statHint ?? lineStat(oldText, newText, run.settings.STAT_EXACT_LINES);
  const reason = previewWithheld(run, path, oldText, newText);
  const summary = "+" + added + " -" + removed + (reason !== "" ? ", " + reason : "");
  const node = reason !== "" ? diffNode([], path) : diffNode(diffHunks(unifiedDiff(oldText, newText, path)), path);
  node.title = "change";
  node.children = [{ kind: "keyvalue", props: { entries: [{ key: "tool", value: tool }, { key: "target", value: path }, { key: "summary", value: summary }, { key: "added", value: String(added) }, { key: "removed", value: String(removed) }] } }];
  run.ctx.emit(viewModel(node));
}

// --- Blokada zapisu per ścieżka i bramka uprawnień ---
/** Kolejki operacji zapisu na plik (jedna naraz w procesie). */
const LOCKS = new Map<string, Promise<void>>();

/** Wykonuje `work` wyłącznie, gdy żadna inna operacja na tej ścieżce nie trwa. */
async function withPathLock<T>(path: string, work: () => Promise<T>): Promise<T> {
  const previous = LOCKS.get(path) ?? Promise.resolve();
  let release!: () => void;
  const current = new Promise<void>((resolve) => {
    release = resolve;
  });
  LOCKS.set(path, previous.then(() => current));
  await previous;
  try {
    return await work();
  } finally {
    release();
    if (LOCKS.get(path) === current) LOCKS.delete(path);
  }
}

/** Pyta bramkę uprawnień o zgodę na zapis; odmowa albo wymóg pytania operatora to `permission`. */
async function requireWritePermission(run: FilesRun, tool: string, input: Record<string, unknown>, target: string): Promise<void> {
  const decision = await run.ctx.permission({ tool, sideEffects: "write", input, target });
  if (decision.behavior === "deny") throw new ToolError("permission", "write refused by the permission gate" + (decision.reason !== undefined ? ": " + decision.reason : "") + ".", "Ask the operator to allow writes to this path.");
  if (decision.behavior === "ask") throw new ToolError("permission", "write requires operator confirmation" + (decision.reason !== undefined ? ": " + decision.reason : "") + ".", "Repeat the call after the operator confirms.");
}

/**
 * Przygotowuje katalog nadrzędny: istniejący zostaje, brakujący powstaje tylko z `mkdir_parents`.
 */
function prepareParent(path: string, makeParents: boolean): void {
  const parent = dirname(path);
  try {
    if (statSync(parent).isDirectory()) return;
  } catch {
    void 0;
  }
  if (!makeParents) throw new ToolError("not_found", "parent directory does not exist.", "Set mkdir_parents=true.");
  try {
    mkdirSync(parent, { recursive: true });
  } catch (failure) {
    if (isPermission(failure)) throw permissionError("creating the directory");
    throw failure;
  }
}

export {
  atomicWrite, backupFile, backupPathFor, backupRequested, checkFresh, commitWrite, diffHunks, emitChange, needsInPlaceWrite, prepareParent,
  previewWithheld, readFile, register, requireWritePermission, resolveTarget, withPathLock, writeInPlace,
};
export type { WriteTarget };
