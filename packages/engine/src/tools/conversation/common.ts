// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/tools/conversation/common.ts
// Responsibility:   Wspólne elementy narzędzi rozmowy: magazyn stanu w katalogu sesji, porty hosta, walidacja pól i budowa wyniku.
// Dependencies:     moduły tool, view; biblioteka standardowa (node:fs, node:path, node:crypto).
// Author:           Danaco Official
// Version:          1.1.0
// License:          see the LICENSE file or https://www.danaco-group.pl

import { randomBytes } from "node:crypto";
import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { keyValue, markdown, panel, viewModel } from "../../view/index.ts";
import type { KeyValueEntry, ViewNode } from "../../view/index.ts";
import { ToolError } from "../tool.ts";
import type { ToolContext, ToolResult } from "../tool.ts";

/** Podkatalog katalogu sesji zajmowany przez narzędzia rozmowy. */
const CONVERSATION_AREA = "conversation";

/** Wiadomość lub plik kierowany do użytkownika albo innego odbiorcy przez host. */
interface OutgoingMessage {
  id: string;
  kind: "message" | "file";
  recipient: string;
  text: string;
  /** Ścieżki kopii plików w katalogu sesji. */
  files: string[];
  proactive: boolean;
  at: number;
}

/** Powiadomienie wysyłane przez model na urządzenia użytkownika. */
interface PushRequest {
  id: string;
  title: string;
  body: string;
  priority: "low" | "normal" | "high";
  url?: string;
  at: number;
}

/** Wpis skrzynki odbiorczej sesji: powiadomienie systemowe albo wiadomość od użytkownika. */
interface InboxEntry {
  id: string;
  kind: "notification" | "message";
  from: string;
  title: string;
  text: string;
  files: string[];
  at: number;
}

/** Propozycja celu sesji złożona przez model. */
interface GoalProposal {
  id: string;
  goal: string;
  reason: string;
  criteria: string[];
  status: "pending" | "accepted" | "rejected";
  at: number;
}

/** Żądanie zakończenia rozmowy złożone przez model. */
interface EndRequest {
  reason: string;
  message: string;
  at: number;
}

/** Zgłoszenie jakości działania modelu według taksonomii regresji. */
interface FeedbackReport {
  id: string;
  category: string;
  severity: string;
  summary: string;
  details: string;
  expected: string;
  actual: string;
  evidence: string[];
  session: string;
  at: number;
}

/** Rola do wyboru w procesie wdrożenia użytkownika. */
interface OnboardingRole {
  id: string;
  label: string;
  description: string;
}

/**
 * Porty hosta; każdy jest opcjonalny. Bez portu narzędzie zapisuje stan w katalogu sesji i zwraca wynik,
 * a działanie wymagające użytkownika (decyzja, wybór roli) zwraca błąd `unavailable`.
 */
interface ConversationPorts {
  /** Pyta Operatora o przyjęcie proponowanego celu; `true` oznacza przyjęcie. */
  decideGoal?(proposal: GoalProposal, context: ToolContext): Promise<boolean>;
  /** Ustawia cel sesji (ten sam skutek co polecenie `/goal`). */
  setGoal?(goal: string, context: ToolContext): Promise<void> | void;
  /** Kończy rozmowę w hoście po bieżącej turze. */
  end?(request: EndRequest, context: ToolContext): Promise<void> | void;
  /** Doręcza powiadomienie na urządzenia użytkownika. */
  push?(notification: PushRequest, context: ToolContext): Promise<void> | void;
  /** Doręcza wiadomość albo plik odbiorcy. */
  deliver?(message: OutgoingMessage, context: ToolContext): Promise<void> | void;
  /** Przekazuje zgłoszenie jakości do bramy; zwraca identyfikator nadany przez odbiorcę. */
  feedback?(report: FeedbackReport, context: ToolContext): Promise<string | void> | string | void;
  /** Pokazuje użytkownikowi wybór roli; `null` oznacza rezygnację. */
  pickRole?(roles: readonly OnboardingRole[], context: ToolContext): Promise<string | null>;
}

/** Katalog obszaru rozmowy w katalogu sesji; tworzony przy pierwszym użyciu. */
function areaDir(context: ToolContext): string {
  const dir = join(context.session.dir, CONVERSATION_AREA);
  mkdirSync(dir, { recursive: true });
  return dir;
}

/** Odczyt stanu JSON obszaru; brak pliku albo uszkodzony plik daje wartość zapasową. */
function readState<T>(context: ToolContext, file: string, fallback: T): T {
  const path = join(areaDir(context), file);
  if (!existsSync(path)) return fallback;
  try {
    return JSON.parse(readFileSync(path, "utf8")) as T;
  } catch {
    return fallback;
  }
}

/** Zapis stanu JSON obszaru przez plik tymczasowy i zmianę nazwy. */
function writeState(context: ToolContext, file: string, value: unknown): string {
  const path = join(areaDir(context), file);
  const temporary = path + "." + randomBytes(4).toString("hex") + ".tmp";
  writeFileSync(temporary, JSON.stringify(value, null, 2) + "\n");
  renameSync(temporary, path);
  return path;
}

/** Dopisuje rekord do dziennika JSON Lines obszaru. */
function appendRecord(context: ToolContext, file: string, record: unknown): string {
  const path = join(areaDir(context), file);
  appendFileSync(path, JSON.stringify(record) + "\n");
  return path;
}

/** Zapisuje cel sesji (`conversation/goal.json`) i dopisuje go do dziennika celów; zwraca ścieżkę pliku celu. */
function setSessionGoal(sessionDir: string, goal: string, at: number): string {
  const dir = join(sessionDir, CONVERSATION_AREA);
  mkdirSync(dir, { recursive: true });
  const path = join(dir, "goal.json");
  const temporary = path + "." + randomBytes(4).toString("hex") + ".tmp";
  writeFileSync(temporary, JSON.stringify({ goal, at }, null, 2) + "\n");
  renameSync(temporary, path);
  appendFileSync(join(dir, "goals.jsonl"), JSON.stringify({ kind: "set", goal, at }) + "\n");
  return path;
}

/** Rekordy dziennika JSON Lines obszaru; wiersze uszkodzone są pomijane. */
function readRecords<T>(context: ToolContext, file: string): T[] {
  const path = join(areaDir(context), file);
  if (!existsSync(path)) return [];
  const records: T[] = [];
  for (const line of readFileSync(path, "utf8").split("\n")) {
    if (line.trim() === "") continue;
    try {
      records.push(JSON.parse(line) as T);
    } catch {
      // Wiersz uszkodzony (przerwany zapis) nie blokuje odczytu pozostałych.
    }
  }
  return records;
}

/** Kolejny identyfikator z przedrostkiem na podstawie licznika w stanie obszaru. */
function nextId(context: ToolContext, prefix: string): string {
  const counters = readState<Record<string, number>>(context, "counters.json", {});
  const value = (counters[prefix] ?? 0) + 1;
  writeState(context, "counters.json", { ...counters, [prefix]: value });
  return prefix + "-" + String(value);
}

/** Pole tekstowe wejścia: przycięte; puste pole wymagane albo przekroczenie długości daje błąd. */
function textField(input: Record<string, unknown>, field: string, options: { required?: boolean; max?: number } = {}): string {
  const raw = input[field];
  if (raw !== undefined && raw !== null && typeof raw !== "string") throw new ToolError("invalid_argument", field + " must be a string.");
  const value = typeof raw === "string" ? raw.trim() : "";
  if (options.required === true && value === "") throw new ToolError("invalid_argument", field + " is required.");
  if (options.max !== undefined && value.length > options.max) throw new ToolError("invalid_argument", field + " exceeds " + String(options.max) + " characters.");
  return value;
}

/** Lista napisów wejścia: elementy przycięte, puste pominięte. */
function listField(input: Record<string, unknown>, field: string, options: { max?: number } = {}): string[] {
  const raw = input[field];
  if (raw === undefined || raw === null) return [];
  if (!Array.isArray(raw) || raw.some((item) => typeof item !== "string")) throw new ToolError("invalid_argument", field + " must be an array of strings.");
  const values = (raw as string[]).map((item) => item.trim()).filter((item) => item !== "");
  if (options.max !== undefined && values.length > options.max) throw new ToolError("invalid_argument", field + " accepts at most " + String(options.max) + " items.");
  return values;
}

/** Wartość z wyliczenia albo wartość domyślna; spoza wyliczenia daje błąd. */
function enumField<T extends string>(input: Record<string, unknown>, field: string, allowed: readonly T[], fallback?: T): T {
  const raw = input[field];
  if (raw === undefined || raw === null || raw === "") {
    if (fallback !== undefined) return fallback;
    throw new ToolError("invalid_argument", field + " is required; allowed: " + allowed.join(", ") + ".");
  }
  if (typeof raw !== "string" || !allowed.includes(raw as T)) throw new ToolError("invalid_argument", field + " must be one of: " + allowed.join(", ") + ".");
  return raw as T;
}

/** Wynik narzędzia: panel z parami klucz–wartość, opcjonalna treść Markdown, tekst dla modelu i dane. */
function conversationResult(title: string, entries: KeyValueEntry[], text: string, data: unknown, body?: string): ToolResult {
  const children: ViewNode[] = [keyValue(entries)];
  if (body !== undefined && body !== "") children.push(markdown(body));
  return { view: viewModel({ ...panel(title), children }), data, text };
}

export { CONVERSATION_AREA, setSessionGoal, appendRecord, areaDir, conversationResult, enumField, listField, nextId, readRecords, readState, textField, writeState };
export type { ConversationPorts, EndRequest, FeedbackReport, GoalProposal, InboxEntry, OnboardingRole, OutgoingMessage, PushRequest };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
