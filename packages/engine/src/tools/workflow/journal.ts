// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/tools/workflow/journal.ts
// Responsibility:   Moduł journal.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

/**
 * Moduł: tools/workflow/journal — dziennik wyników agentów workflow.
 *
 * Odpowiedzialność: moduł prowadzi dziennik wyników agentów workflow na dysku i w pamięci. Każde
 * wywołanie agenta zapisuje start, wynik albo błąd, dzięki czemu wznowienie rozpoczyna się od
 * pierwszego wywołania bez zapisanego wyniku.
 *
 * Zależności: moduł korzysta z modułu `node:fs/promises`.
 *
 * Autor: Danaco Official — Danaco Agent.
 * Wersja: 1.1.0.
 * Licencja: oprogramowanie własnościowe Danaco; wszelkie prawa zastrzeżone.
 */

import { appendFile, mkdir, readFile } from "node:fs/promises";
import { dirname } from "node:path";
import type { AgentId } from "../../agents/types.ts";
import type { JournalEntry, JournalPort } from "../../agents/shared-types.ts";

/** Stan wznowienia: wyniki zapisanych wywołań oraz wywołania zakończone błędem. */
interface ResumeState {
  results: Map<number, unknown>;
  failed: Set<number>;
}

function entryFromLine(line: string): JournalEntry | undefined {
  const trimmed = line.trim();
  if (trimmed.length === 0) return undefined;
  try {
    const parsed = JSON.parse(trimmed) as JournalEntry;
    if (typeof parsed.call === "number" && typeof parsed.status === "string") return parsed;
    return undefined;
  } catch {
    return undefined;
  }
}

/** Buduje stan wznowienia z wpisów: ostatni wpis danego wywołania rozstrzyga o jego losie. */
function resumeState(entries: JournalEntry[]): ResumeState {
  const results = new Map<number, unknown>();
  const failed = new Set<number>();
  for (const entry of entries) {
    if (entry.status === "completed") {
      results.set(entry.call, entry.result);
      failed.delete(entry.call);
    } else if (entry.status === "failed") {
      failed.add(entry.call);
      results.delete(entry.call);
    }
  }
  return { results, failed };
}

/** Journal zapisywany do pliku JSONL; dopisy są szeregowane, by wiersze się nie przeplatały. */
class FileJournal implements JournalPort {
  private chain: Promise<void> = Promise.resolve();
  constructor(private readonly path: string) {}

  appendStarted(call: number): Promise<void> {
    return this.write({ call, status: "started" });
  }

  appendResult(call: number, agentId: AgentId, result: unknown): Promise<void> {
    return this.write({ call, agentId, status: "completed", result });
  }

  appendFailed(call: number, reason: string): Promise<void> {
    return this.write({ call, status: "failed", result: reason });
  }

  async completed(): Promise<JournalEntry[]> {
    let text: string;
    try {
      text = await readFile(this.path, "utf8");
    } catch (failure) {
      if (typeof failure === "object" && failure !== null && (failure as { code?: unknown }).code === "ENOENT") return [];
      throw failure;
    }
    const entries: JournalEntry[] = [];
    for (const line of text.split("\n")) {
      const entry = entryFromLine(line);
      if (entry !== undefined) entries.push(entry);
    }
    return entries;
  }

  private write(entry: JournalEntry): Promise<void> {
    const next = this.chain.catch(() => undefined).then(() => this.appendLine(entry));
    this.chain = next;
    return next;
  }

  private async appendLine(entry: JournalEntry): Promise<void> {
    await mkdir(dirname(this.path), { recursive: true });
    await appendFile(this.path, JSON.stringify(entry) + "\n", "utf8");
  }
}

/** Journal w pamięci do testów i do uruchomień bez trwałości; ta sama semantyka co na dysku. */
class MemoryJournal implements JournalPort {
  private readonly entries: JournalEntry[] = [];

  appendStarted(call: number): Promise<void> {
    this.entries.push({ call, status: "started" });
    return Promise.resolve();
  }

  appendResult(call: number, agentId: AgentId, result: unknown): Promise<void> {
    this.entries.push({ call, agentId, status: "completed", result });
    return Promise.resolve();
  }

  appendFailed(call: number, reason: string): Promise<void> {
    this.entries.push({ call, status: "failed", result: reason });
    return Promise.resolve();
  }

  completed(): Promise<JournalEntry[]> {
    return Promise.resolve([...this.entries]);
  }
}

export { FileJournal, MemoryJournal, resumeState };
export type { ResumeState };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
