// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł migawek undo narzędzia Edit. Odpowiada za zapis migawki sprzed zmiany z limitem liczby
// na sesję oraz jej odczyt z kontrolą identyfikatora.

import { mkdirSync, readdirSync, readFileSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { ToolError } from "../tool.ts";
import type { FilesRun } from "./common.ts";
import { sha256Hex } from "./paging.ts";

// --- Migawki undo ---
/** Katalog migawek undo sesji. */
function undoDir(run: FilesRun): string {
  return join(run.registry.sessionDir(), "undo");
}

/** Zapisuje migawkę sprzed zmiany; zwraca `undo_id` albo pusty napis (wyłączone albo błąd). */
function undoSave(run: FilesRun, path: string, before: Uint8Array | undefined, after: Uint8Array): string {
  const keep = run.settings.EDIT_UNDO_KEEP;
  if (keep <= 0) return "";
  const directory = undoDir(run);
  const undoId = Array.from(crypto.getRandomValues(new Uint8Array(4))).map((byte) => byte.toString(16).padStart(2, "0")).join("");
  try {
    mkdirSync(directory, { recursive: true, mode: 0o700 });
    if (before !== undefined) writeFileSync(join(directory, undoId + ".bin"), before, { mode: 0o600, flag: "wx" });
    const meta = { path, existed: before !== undefined, before_sha: before !== undefined ? sha256Hex(before) : "", after_sha: sha256Hex(after), time: run.ctx.clock.now() / 1000 };
    writeFileSync(join(directory, undoId + ".json"), JSON.stringify(meta), { mode: 0o600, flag: "wx" });
    const entries = readdirSync(directory).filter((name) => name.endsWith(".json")).map((name) => [statSync(join(directory, name)).mtimeMs, name.slice(0, -5)] as [number, string]).sort((a, b) => a[0] - b[0]);
    for (const [, old] of entries.slice(0, Math.max(0, entries.length - keep)))
      for (const suffix of [".json", ".bin"]) {
        try {
          unlinkSync(join(directory, old + suffix));
        } catch {
          continue;
        }
      }
  } catch {
    return "";
  }
  return undoId;
}

/** Metadane migawki undo. */
interface UndoMeta {
  path: string;
  existed: boolean;
  before_sha: string;
  after_sha: string;
}

/** Wczytuje migawkę undo; zły identyfikator to `invalid_argument`, brak migawki `not_found`. */
function undoLoad(run: FilesRun, undoId: string): [UndoMeta, Uint8Array | undefined] {
  if (!/^[0-9a-f]{8}$/.test(undoId)) throw new ToolError("invalid_argument", "field undo must be the identifier from the previous edit result (8 hexadecimal characters).");
  const directory = undoDir(run);
  try {
    const meta = JSON.parse(readFileSync(join(directory, undoId + ".json"), "utf-8")) as UndoMeta;
    const before = meta.existed ? readFileSync(join(directory, undoId + ".bin")) : undefined;
    return [meta, before];
  } catch {
    throw new ToolError("not_found", "no snapshot with this undo_id (expired or from another session).", "Snapshots are kept in the number DANACO_TOOLS_FILES_EDIT_UNDO_KEEP per session.");
  }
}

export { undoLoad, undoSave };
export type { UndoMeta };
