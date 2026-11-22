// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł: kontrola łańcucha skrótów dziennika audytu Code CLI.
// Odpowiedzialność: moduł sprawdza ciągłość łańcucha skrótów wpisów dziennika audytu, weryfikuje kotwicę łańcucha,
// wyodrębnia odmowy oraz wykrywa anomalie wpisów.
// Zależności: moduł korzysta z rdzenia narzędzi oraz z modułu common programu sesji.

import { AUDIT_GENESIS, auditDigest } from "../../core/index.ts";
import { isRecord, numberOf, textOf } from "./common.ts";

/** Skrót początkowy łańcucha; reguła skrótu pochodzi z rdzenia (`auditDigest`), bez własnej kopii. */
const GENESIS = AUDIT_GENESIS;
/** Stała dotyczy: dopuszczalne cofnięcie czasu między kolejnymi wpisami (zapis z kilku procesów). */
const CLOCK_TOLERANCE_MS = 2000;

/** Wpis dziennika audytu po rozbiorze; `record` jest pusty, gdy wiersz jest nieczytelny. */
interface AuditEntry {
  line: number;
  seq: number;
  at: number;
  ts: string;
  event: string;
  tool: string;
  work: string;
  hash: string;
  record: Record<string, unknown>;
}

/** Typ dotyczy: przyczyna przerwania łańcucha: wiersz nieczytelny, niezgodny skrót poprzednika albo zmieniona treść wpisu. */
type BreakReason = "unreadable" | "previous" | "content";

/** Typ dotyczy: przerwanie łańcucha skrótów: wiersz, numer wpisu i przyczyna. */
interface ChainBreak {
  line: number;
  seq: number;
  reason: BreakReason;
}

/** Typ dotyczy: rodzaj anomalii dziennika audytu, na przykład przerwanie łańcucha albo niezgodność kotwicy. */
type AnomalyKind =
  | "chain_break"
  | "anchor_mismatch"
  | "sequence_gap"
  | "time_regression"
  | "foreign_session"
  | "unfinished_work"
  | "orphan_finish"
  | "lost_work"
  | "delivery_failed"
  | "denial_burst"
  | "repeated_rejection"
  | "limits_changed";

/** Typ dotyczy: anomalia dziennika audytu: rodzaj, waga i opis. */
interface Anomaly {
  kind: AnomalyKind;
  severity: "high" | "medium" | "low";
  seq: number;
  detail: string;
}

/** Typ dotyczy: odmowa zapisana w dzienniku audytu: numer wpisu, czas i pozostałe dane odmowy. */
interface Denial {
  seq: number;
  ts: string;
  at: number;
  tool: string;
  work: string;
  /** Pole dotyczy: rodzaj odmowy: `reject` (rdzeń), `path` (strażnica ścieżek), `decision` (bramka albo hook), `alarm`. */
  kind: "reject" | "path" | "decision" | "alarm";
  code: string;
  input: string;
}

/** Zapisany stan końca dziennika; pozwala wykryć skrócenie pliku, którego sam łańcuch nie ujawnia. */
interface Anchor {
  records: number;
  seq: number;
  hash: string;
  at: string;
}

/** Typ dotyczy: wynik kontroli łańcucha skrótów: znacznik poprawności, wpisy i wykryte przerwania. */
interface ChainReport {
  ok: boolean;
  entries: AuditEntry[];
  breaks: ChainBreak[];
}

/** Typ dotyczy: opcje wykrywania anomalii: identyfikator sesji, zadania wciąż aktywne i pozostałe parametry. */
interface AnomalyOptions {
  sessionId: string;
  /** Zadania nadal działające albo oczekujące; brak ich wpisu końcowego nie jest anomalią. */
  activeWork: ReadonlySet<string>;
  anchor: Anchor | null;
  burstCount: number;
  burstWindowMs: number;
  repeatCount: number;
}

/** Stała dotyczy: etykiety przyczyn przerwania łańcucha skrótów. */
const BREAK_LABEL: Record<BreakReason, string> = {
  unreadable: "wiersz nieczytelny",
  previous: "skrót poprzednika niezgodny (wpis usunięty, wstawiony albo przestawiony)",
  content: "treść wpisu zmieniona po zapisie",
};

function entryOf(line: number, record: Record<string, unknown>): AuditEntry {
  const ts = textOf(record["ts"]);
  const at = Date.parse(ts);
  return { line, seq: numberOf(record["seq"]), at: Number.isNaN(at) ? 0 : at, ts, event: textOf(record["event"]), tool: textOf(record["tool"]), work: textOf(record["work"]), hash: textOf(record["hash"]), record };
}

function parseLine(line: string): Record<string, unknown> | null {
  try {
    const value: unknown = JSON.parse(line);
    return isRecord(value) ? value : null;
  } catch {
    return null;
  }
}

/**
 * Sprawdza łańcuch skrótów wiersz po wierszu regułą rdzenia i nie zatrzymuje się na pierwszym
 * zerwaniu: po zerwaniu przyjmuje skrót zapisany we wpisie, aby wskazać każde kolejne miejsce.
 */
function inspectChain(text: string): ChainReport {
  const entries: AuditEntry[] = [];
  const breaks: ChainBreak[] = [];
  let previous = GENESIS;
  const lines = text.split("\n").filter((line) => line !== "");
  for (const [index, line] of lines.entries()) {
    const record = parseLine(line);
    if (record === null) {
      entries.push(entryOf(index + 1, {}));
      breaks.push({ line: index + 1, seq: 0, reason: "unreadable" });
      continue;
    }
    const entry = entryOf(index + 1, record);
    const { hash: _hash, ...body } = record;
    if (body["prev"] !== previous) breaks.push({ line: entry.line, seq: entry.seq, reason: "previous" });
    else if (entry.hash !== auditDigest(previous, JSON.stringify(body))) breaks.push({ line: entry.line, seq: entry.seq, reason: "content" });
    entries.push(entry);
    if (entry.hash !== "") previous = entry.hash;
  }
  return { ok: breaks.length === 0, entries, breaks };
}

/** Porównuje dziennik z kotwicą; zwraca opis niezgodności albo `null`. */
function anchorProblem(entries: readonly AuditEntry[], anchor: Anchor | null): string | null {
  if (anchor === null) return null;
  if (entries.length < anchor.records) return "dziennik ma " + entries.length + " wpisów, kotwica obejmuje " + anchor.records + " (skrócenie pliku)";
  const anchored = entries[anchor.records - 1];
  if (anchored === undefined || anchored.hash !== anchor.hash) return "wpis " + anchor.records + " ma inny skrót niż kotwica (dziennik przepisany)";
  return null;
}

function denialOf(entry: AuditEntry): Denial | null {
  const record = entry.record;
  const base = { seq: entry.seq, ts: entry.ts, at: entry.at, tool: entry.tool, work: entry.work, input: textOf(record["input"]) || textOf(record["path_hash"]) };
  if (entry.event === "reject") return { ...base, kind: "reject", code: textOf(record["code"], "rejected") };
  const decision = textOf(record["decision"]) || textOf(record["behavior"]);
  if (entry.event === "path") return decision === "deny" ? { ...base, kind: "path", code: textOf(record["reason"], "denied") + ":" + textOf(record["op"], "?") } : null;
  if (decision === "deny") return { ...base, kind: "decision", code: entry.event };
  if (entry.event.includes("alarm")) return { ...base, kind: "alarm", code: entry.event };
  return null;
}

/** Wyodrębnia odmowy: odrzucenia rdzenia, odmowy strażnicy ścieżek, decyzje odmowne i alarmy. */
function extractDenials(entries: readonly AuditEntry[]): Denial[] {
  return entries.flatMap((entry) => denialOf(entry) ?? []);
}

function orderAnomalies(entries: readonly AuditEntry[], sessionId: string): Anomaly[] {
  const found: Anomaly[] = [];
  let previous: AuditEntry | null = null;
  const foreign = new Set<string>();
  for (const entry of entries) {
    if (entry.seq === 0) continue;
    const session = textOf(entry.record["session"]);
    if (session !== "" && session !== sessionId && !foreign.has(session)) {
      foreign.add(session);
      found.push({ kind: "foreign_session", severity: "high", seq: entry.seq, detail: "wpis z identyfikatorem innej sesji: " + session });
    }
    if (previous !== null && entry.seq !== previous.seq + 1)
      found.push({ kind: "sequence_gap", severity: "high", seq: entry.seq, detail: "po seq " + previous.seq + " następuje " + entry.seq });
    if (previous !== null && entry.at > 0 && entry.at + CLOCK_TOLERANCE_MS < previous.at)
      found.push({ kind: "time_regression", severity: "medium", seq: entry.seq, detail: "czas " + entry.ts + " wcześniejszy niż poprzedni " + previous.ts });
    previous = entry;
  }
  return found;
}

function workAnomalies(entries: readonly AuditEntry[], activeWork: ReadonlySet<string>): Anomaly[] {
  const found: Anomaly[] = [];
  const open = new Map<string, AuditEntry>();
  const seen = new Set<string>();
  for (const entry of entries) {
    if (entry.event === "accept") {
      open.set(entry.work, entry);
      seen.add(entry.work);
    } else if (entry.event === "finish" || entry.event === "lost") {
      if (entry.event === "finish" && !seen.has(entry.work)) found.push({ kind: "orphan_finish", severity: "high", seq: entry.seq, detail: "zakończenie " + entry.work + " bez wpisu przyjęcia" });
      if (entry.event === "lost") found.push({ kind: "lost_work", severity: "medium", seq: entry.seq, detail: "zadanie " + entry.work + " (" + entry.tool + ") utracone wraz z procesem" });
      open.delete(entry.work);
    } else if (entry.event === "delivery_failed") {
      found.push({ kind: "delivery_failed", severity: "medium", seq: entry.seq, detail: "wynik " + entry.work + " niedoręczony: " + textOf(entry.record["reason"]).slice(0, 80) });
    } else if (entry.event === "configure") {
      found.push({ kind: "limits_changed", severity: "low", seq: entry.seq, detail: "zmiana limitów rdzenia: " + String(entry.record["keys"] ?? "") });
    }
  }
  for (const [work, entry] of open)
    if (!activeWork.has(work)) found.push({ kind: "unfinished_work", severity: "medium", seq: entry.seq, detail: "zadanie " + work + " (" + entry.tool + ") przyjęte bez wpisu zakończenia" });
  return found;
}

function burstAnomalies(denials: readonly Denial[], options: AnomalyOptions): Anomaly[] {
  const found: Anomaly[] = [];
  const windows = new Map<string, Denial[]>();
  const flagged = new Set<string>();
  const repeats = new Map<string, number>();
  for (const denial of denials) {
    const recent = (windows.get(denial.tool) ?? []).filter((item) => denial.at - item.at <= options.burstWindowMs);
    recent.push(denial);
    windows.set(denial.tool, recent);
    if (recent.length >= options.burstCount && !flagged.has(denial.tool)) {
      flagged.add(denial.tool);
      found.push({ kind: "denial_burst", severity: "high", seq: denial.seq, detail: recent.length + " odmów narzędzia " + (denial.tool || "?") + " w " + Math.round(options.burstWindowMs / 1000) + " s" });
    }
    if (denial.input === "") continue;
    const key = denial.tool + "\u0000" + denial.input;
    const count = (repeats.get(key) ?? 0) + 1;
    repeats.set(key, count);
    if (count === options.repeatCount) found.push({ kind: "repeated_rejection", severity: "high", seq: denial.seq, detail: "to samo odrzucone wywołanie " + (denial.tool || "?") + " ponowione " + count + " razy (" + denial.code + ")" });
  }
  return found;
}

/** Zestawia anomalie dziennika: zerwania łańcucha, niezgodność z kotwicą, numerację, czas, zadania i serie odmów. */
function findAnomalies(chain: ChainReport, options: AnomalyOptions): Anomaly[] {
  const found: Anomaly[] = chain.breaks.map((item) => ({ kind: "chain_break" as const, severity: "high" as const, seq: item.seq, detail: "wiersz " + item.line + ": " + BREAK_LABEL[item.reason] }));
  const anchored = anchorProblem(chain.entries, options.anchor);
  if (anchored !== null) found.push({ kind: "anchor_mismatch", severity: "high", seq: options.anchor?.seq ?? 0, detail: anchored });
  found.push(...orderAnomalies(chain.entries, options.sessionId), ...workAnomalies(chain.entries, options.activeWork), ...burstAnomalies(extractDenials(chain.entries), options));
  const rank = { high: 0, medium: 1, low: 2 };
  return found.sort((left, right) => rank[left.severity] - rank[right.severity] || left.seq - right.seq);
}

export { GENESIS, BREAK_LABEL, inspectChain, anchorProblem, extractDenials, findAnomalies };
export type { AuditEntry, ChainBreak, BreakReason, Anomaly, AnomalyKind, Denial, Anchor, ChainReport, AnomalyOptions };

// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe produktu Danaco Code udostępniane na warunkach licencji własnościowej;
// redystrybucja oraz modyfikacja bez pisemnej zgody podmiotu uprawnionego są zabronione.
// Wsparcie: support@danaco-group.pl.
// Koniec pliku.
