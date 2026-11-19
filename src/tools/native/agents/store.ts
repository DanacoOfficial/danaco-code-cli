// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0

import { appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { ToolError } from "../core/index.ts";
import type { JsonSchemaObject, SessionAccess } from "../core/index.ts";
import { publishChange, subscribeChanges } from "./changes.ts";

/** Obszar programu w katalogu sesji: `$DANACO_SESSION/native/agents`. */
const AREA = "agents";

type AgentState = "working" | "finished" | "failed" | "stopped";

/** Wpis agenta w tle; treść wyniku i dziennik kroków leżą w osobnych plikach katalogu agenta. */
interface AgentRecord {
  number: number;
  id: string;
  type: string;
  role: string;
  model: string;
  effort: string;
  description: string;
  task: string;
  state: AgentState;
  startedAt: number;
  endedAt: number | null;
  updatedAt: number;
  directory: string;
  baseDirectory: string;
  branch: string;
  baseCommit: string;
  writeScope: string[];
  maxTurns: number;
  budgetUsd: number;
  costUsd: number;
  turns: number;
  runs: number;
  steps: number;
  lastStep: string;
  error: string;
  cliSession: string;
  works: string[];
  currentWork: string | null;
  host: number;
  generation: number;
  resultSchema: JsonSchemaObject | null;
  tasks: string[];
  resultPath: string;
}

function processAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

function parseRecord(text: string | null): AgentRecord | null {
  if (text === null) return null;
  try {
    const parsed: unknown = JSON.parse(text);
    return typeof parsed === "object" && parsed !== null && typeof (parsed as AgentRecord).number === "number" ? (parsed as AgentRecord) : null;
  } catch {
    return null;
  }
}

function readText(path: string): string | null {
  return existsSync(path) ? readFileSync(path, "utf8") : null;
}

/** Magazyn agentów sesji: wpisy, wyniki, kroki i wiadomości w obszarze programu katalogu sesji. */
class AgentStore {
  readonly #session: SessionAccess;
  readonly root: string;

  constructor(session: SessionAccess) {
    this.#session = session;
    this.root = session.area(AREA);
  }

  directory(number: number): string {
    return join(this.root, "agent-" + String(number));
  }

  resultPath(number: number): string {
    return join(this.directory(number), "result.txt");
  }

  stepsPath(number: number): string {
    return join(this.directory(number), "steps.log");
  }

  /** Przydziela kolejny numer agenta; utworzenie katalogu rozstrzyga wyścig z innym procesem. */
  allocate(): number {
    let number = (this.numbers().at(-1) ?? 0) + 1;
    for (;;) {
      try {
        mkdirSync(this.directory(number), { mode: 0o700 });
        return number;
      } catch (failure) {
        if ((failure as NodeJS.ErrnoException).code !== "EEXIST") throw failure;
        number += 1;
      }
    }
  }

  numbers(): number[] {
    const found: number[] = [];
    for (const name of readdirSync(this.root)) {
      const match = /^agent-(\d+)$/.exec(name);
      if (match !== null) found.push(Number(match[1]));
    }
    return found.sort((left, right) => left - right);
  }

  save(record: AgentRecord): void {
    this.#session.write(join(AREA, "agent-" + String(record.number), "record.json"), JSON.stringify(record));
    publishChange(this.root, record);
  }

  /** Zgłasza każdą zmianę wpisu agenta tej sesji zapisaną w tym procesie; zwraca funkcję wyrejestrowania. */
  subscribe(listener: (record: AgentRecord) => void): () => void {
    return subscribeChanges(this.root, listener);
  }

  /** Wpis agenta albo `null`; pracujący agent procesu, który już nie istnieje, przechodzi w stan `failed`. */
  find(number: number): AgentRecord | null {
    const record = parseRecord(readText(join(this.directory(number), "record.json")));
    if (record === null) return null;
    if (record.state === "working" && record.host !== process.pid && !processAlive(record.host)) {
      const lost: AgentRecord = { ...record, state: "failed", error: "proces prowadzący agenta zakończył pracę", currentWork: null, endedAt: record.updatedAt };
      this.save(lost);
      return lost;
    }
    return record;
  }

  load(number: number): AgentRecord {
    const record = this.find(number);
    if (record === null) throw new ToolError("not_found", "Brak agenta #" + String(number) + " w tej sesji.", "Numery podaje AgentList.");
    return record;
  }

  all(): AgentRecord[] {
    const records: AgentRecord[] = [];
    for (const number of this.numbers()) {
      const record = this.find(number);
      if (record !== null) records.push(record);
    }
    return records;
  }

  /** Agent, którego turę prowadziło zadanie `work-N`. */
  byWork(workId: string): AgentRecord | null {
    return this.all().find((record) => record.works.includes(workId)) ?? null;
  }

  writeResult(number: number, text: string): string {
    return this.#session.write(join(AREA, "agent-" + String(number), "result.txt"), text);
  }

  readResult(number: number): string {
    return readText(this.resultPath(number)) ?? "";
  }

  appendStep(number: number, line: string): void {
    appendFileSync(this.stepsPath(number), line + "\n", { mode: 0o600 });
  }

  /** Ostatnie wiersze dziennika kroków agenta. */
  readSteps(number: number, count: number): string[] {
    const lines = (readText(this.stepsPath(number)) ?? "").split("\n").filter((line) => line !== "");
    return lines.slice(-count);
  }

  appendMessage(number: number, at: number, text: string): void {
    appendFileSync(join(this.directory(number), "messages.jsonl"), JSON.stringify({ at, text }) + "\n", { mode: 0o600 });
  }

  /** Znaczniki `updatedAt` agentów z poprzedniego wykazu; służą do zwijania wpisów bez zmian. */
  readSeen(): Record<string, number> {
    try {
      return JSON.parse(readText(join(this.root, "list-seen.json")) ?? "{}") as Record<string, number>;
    } catch {
      return {};
    }
  }

  writeSeen(seen: Record<string, number>): void {
    this.#session.write(join(AREA, "list-seen.json"), JSON.stringify(seen));
  }
}

export { AREA, AgentStore, processAlive };
export type { AgentRecord, AgentState };
