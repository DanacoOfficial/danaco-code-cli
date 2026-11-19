// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0

type CronEventKind = "task" | "process";

/** Zdarzenie podglądu operatora: rodzaj (`task` albo `process`), narzędzie, stan, cel i komunikat. */
interface CronEvent {
  kind: CronEventKind;
  tool: string;
  state: string;
  target: string;
  message: string;
  fields: Record<string, unknown>;
}

interface CronAuditRecord {
  event: string;
  [key: string]: unknown;
}

/** Ujście zdarzeń i audytu. Wyjątek z ujścia nigdy nie zmienia wyniku operacji podsystemu. */
interface CronSink {
  event(event: CronEvent): void;
  audit(record: CronAuditRecord): void;
}

const silentSink: CronSink = {
  event() {},
  audit() {},
};

class MemorySink implements CronSink {
  readonly events: CronEvent[] = [];
  readonly audits: CronAuditRecord[] = [];

  event(event: CronEvent): void {
    this.events.push(event);
  }

  audit(record: CronAuditRecord): void {
    this.audits.push(record);
  }

  ofKind(kind: CronEventKind): CronEvent[] {
    return this.events.filter((event) => event.kind === kind);
  }
}

function safeEvent(sink: CronSink, event: CronEvent): void {
  try {
    sink.event(event);
  } catch {
    return;
  }
}

function safeAudit(sink: CronSink, record: CronAuditRecord): void {
  try {
    sink.audit(record);
  } catch {
    return;
  }
}

export { MemorySink, silentSink, safeAudit, safeEvent };
export type { CronAuditRecord, CronEvent, CronEventKind, CronSink };
