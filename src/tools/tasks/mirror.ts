// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł kopii zadań w układzie katalogu zadań Code CLI. Odpowiada za pliki `<numer>.json`,
// znacznik `.highwatermark`, plik `.lock`, wykrywanie cudzych plików i zapis atomowy.

import { createHash, randomBytes } from "node:crypto";
import { closeSync, existsSync, fsyncSync, mkdirSync, openSync, readdirSync, readFileSync, renameSync, unlinkSync, writeSync } from "node:fs";
import { dirname, join } from "node:path";
import { blocksMap } from "./graph.ts";
import { ASSIGNEE } from "./validation.ts";
import type { TaskMap, TaskRecord } from "./graph.ts";

// --- Skrót i zapis atomowy ---
/** Wykonuje działanie porządkowe i pomija jego błąd (deskryptor albo plik mogą już nie istnieć). */
function discard(action: () => void): void {
  try {
    action();
  } catch {
    return;
  }
}

/** Osiem pierwszych znaków szesnastkowych SHA-256 tekstu. */
function sha8(text: string): string {
  return createHash("sha256").update(text, "utf8").digest("hex").slice(0, 8);
}

/**
 * Zapisuje tekst przez plik tymczasowy w tym samym katalogu, `fsync` i `rename`; błąd nie zostawia
 * pliku częściowego ani tymczasowego.
 */
function atomicWrite(path: string, text: string, mode = 0o660): void {
  mkdirSync(dirname(path), { recursive: true, mode: 0o770 });
  const temp = path + "." + randomBytes(4).toString("hex") + ".tmp";
  const fd = openSync(temp, "wx", mode);
  try {
    writeSync(fd, text, null, "utf8");
    fsyncSync(fd);
    closeSync(fd);
    renameSync(temp, path);
  } catch (failure) {
    discard(() => closeSync(fd));
    discard(() => unlinkSync(temp));
    throw failure;
  }
}

// --- Kopia w układzie Code CLI ---
/** Wynik próby zapisu pliku kopii: bez zmian, zapisany albo konflikt z cudzą treścią. */
type WriteOutcome = "same" | "written" | "conflict";

/**
 * Kopia zadań w katalogu Code CLI. Zapamiętane skróty (`recorded`) pozwalają odróżnić plik
 * własny od cudzego; cudzy plik nie jest nadpisywany ani usuwany.
 */
class NativeMirror {
  readonly #directory: string;

  /** Tworzy kopię dla podanego katalogu sesji Code CLI. */
  constructor(directory: string) {
    this.#directory = directory;
  }

  /** Zawartość pliku Code CLI albo `null` dla zadania anulowanego. */
  static view(task: TaskRecord, blocks: string[]): Record<string, unknown> | null {
    if (task.status === "cancelled") return null;
    const out: Record<string, unknown> = { id: task.id, subject: task.subject, description: task.description };
    if (task.activeForm) out["activeForm"] = task.activeForm;
    out["status"] = task.status === "blocked" ? "pending" : task.status;
    out["blocks"] = blocks;
    out["blockedBy"] = task.blockedBy;
    if (task[ASSIGNEE]) out[ASSIGNEE] = task[ASSIGNEE];
    const meta: Record<string, unknown> = { ...(task.metadata ?? {}) };
    if (task.progress !== undefined && task.progress !== null) meta["progress"] = task.progress;
    if (task.status === "blocked" && !("danacoStatus" in meta)) meta["danacoStatus"] = "blocked";
    if (Object.keys(meta).length > 0) out["metadata"] = meta;
    return out;
  }

  /** Najwyższy numer zajęty w katalogu: max(`.highwatermark`, numery plików); 0 bez katalogu. */
  floor(): number {
    let top = 0;
    try {
      top = Number.parseInt(readFileSync(join(this.#directory, ".highwatermark"), "utf8").trim() || "0", 10) || 0;
    } catch {
      top = 0;
    }
    let names: string[];
    try {
      names = readdirSync(this.#directory);
    } catch {
      return top;
    }
    for (const name of names) if (/^\d+\.json$/.test(name)) top = Math.max(top, Number.parseInt(name.slice(0, -5), 10));
    return top;
  }

  /**
   * Dopisuje zmienione pliki i usuwa własne pliki zadań, których już nie ma. Zwraca nowe skróty
   * i ostrzeżenia o cudzych plikach zadań zmienionych w tej zmianie.
   */
  sync(tasks: TaskMap, recorded: Record<string, string>, changed: Set<string>): { recorded: Record<string, string>; warnings: string[] } {
    const blocks = blocksMap(tasks);
    const result: Record<string, string> = {};
    const warnings: string[] = [];
    mkdirSync(this.#directory, { recursive: true, mode: 0o770 });
    for (const [id, task] of Object.entries(tasks)) {
      const body = NativeMirror.view(task, blocks[id] ?? []);
      if (body === null) continue;
      const text = JSON.stringify(body, null, 2) + "\n";
      const outcome = this.#write(id, text, recorded[id]);
      if (outcome === "conflict") {
        if (changed.has(id)) warnings.push("task " + id + ": the file in the Code CLI store has foreign content, the mirror did not overwrite it");
        if (id in recorded) result[id] = recorded[id]!;
      } else {
        result[id] = sha8(text);
      }
    }
    for (const id of Object.keys(recorded)) if (!(id in result)) this.#remove(id, recorded[id]!);
    this.#housekeeping(tasks);
    return { recorded: result, warnings };
  }

  /** Ścieżka pliku zadania o podanym numerze. */
  #path(id: string): string {
    return join(this.#directory, id + ".json");
  }

  /** Zapisuje plik zadania; treść bez zmian i treść cudzą zgłasza wynikiem bez zapisu. */
  #write(id: string, text: string, last: string | undefined): WriteOutcome {
    const path = this.#path(id);
    let existing: string | null = null;
    try {
      existing = readFileSync(path, "utf8");
    } catch {
      existing = null;
    }
    if (existing !== null) {
      if (sha8(existing) === sha8(text)) return "same";
      if (sha8(existing) !== last) return "conflict";
    }
    atomicWrite(path, text, 0o644);
    return "written";
  }

  /** Usuwa plik zadania, gdy jego treść ma zapamiętany skrót. */
  #remove(id: string, last: string): void {
    const path = this.#path(id);
    try {
      if (sha8(readFileSync(path, "utf8")) !== last) return;
      unlinkSync(path);
    } catch {
      return;
    }
  }

  /** Utrzymuje pliki `.lock` i `.highwatermark` katalogu kopii. */
  #housekeeping(tasks: TaskMap): void {
    const lock = join(this.#directory, ".lock");
    if (!existsSync(lock)) discard(() => closeSync(openSync(lock, "a")));
    const mark = join(this.#directory, ".highwatermark");
    const top = Object.keys(tasks).reduce((best, id) => Math.max(best, Number(id)), 0);
    let current = 0;
    try {
      current = Number.parseInt(readFileSync(mark, "utf8").trim() || "0", 10) || 0;
    } catch {
      current = 0;
    }
    if (top > current) atomicWrite(mark, String(top), 0o644);
  }
}

export { NativeMirror, atomicWrite, sha8 };
