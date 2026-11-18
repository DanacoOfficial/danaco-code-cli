// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł ujść podsystemu cron. Odpowiada za kontrakt zdarzeń podglądu i dziennika audytu,
// ujście puste oraz ujście zbierające zdarzenia w pamięci (do testów i do widoków narzędzi).

// --- Zdarzenie podglądu ---
/** Rodzaj zdarzenia: `task` dla zmian zadania przez narzędzia, `process` dla uruchomień. */
type CronEventKind = "task" | "process";

/**
 * Zdarzenie podglądu operatora: rodzaj, nazwa narzędzia (`CronCreate`, `CronDelete`, `CronRun`),
 * stan (`ok`, `error`, `running`, `stopped`), cel (id zadania), komunikat, pola dodatkowe.
 */
interface CronEvent {
  kind: CronEventKind;
  tool: string;
  state: string;
  target: string;
  message: string;
  fields: Record<string, unknown>;
}

/** Wpis dziennika audytu: nazwa zdarzenia i pola bez treści poleceń ani plików. */
interface CronAuditRecord {
  event: string;
  [key: string]: unknown;
}

// --- Ujście ---
/** Ujście zdarzeń i audytu. Wyjątek z ujścia nigdy nie zmienia wyniku operacji podsystemu. */
interface CronSink {
  event(event: CronEvent): void;
  audit(record: CronAuditRecord): void;
}

/** Ujście puste: zdarzenia i audyt są pomijane. */
const silentSink: CronSink = {
  event() {},
  audit() {},
};

/** Ujście zbierające zdarzenia i wpisy audytu w tablicach; do testów i inspekcji. */
class MemorySink implements CronSink {
  readonly events: CronEvent[] = [];
  readonly audits: CronAuditRecord[] = [];

  /** Dopisuje zdarzenie do tablicy zdarzeń. */
  event(event: CronEvent): void {
    this.events.push(event);
  }

  /** Dopisuje wpis audytu do tablicy wpisów. */
  audit(record: CronAuditRecord): void {
    this.audits.push(record);
  }

  /** Zdarzenia danego rodzaju w kolejności zgłoszenia. */
  ofKind(kind: CronEventKind): CronEvent[] {
    return this.events.filter((event) => event.kind === kind);
  }
}

// --- Bezpieczne wywołania ujścia ---
/** Zgłasza zdarzenie, połykając wyjątek ujścia. */
function safeEvent(sink: CronSink, event: CronEvent): void {
  try {
    sink.event(event);
  } catch {
    return;
  }
}

/** Zapisuje wpis audytu, połykając wyjątek ujścia. */
function safeAudit(sink: CronSink, record: CronAuditRecord): void {
  try {
    sink.audit(record);
  } catch {
    return;
  }
}

export { MemorySink, silentSink, safeAudit, safeEvent };
export type { CronAuditRecord, CronEvent, CronEventKind, CronSink };
