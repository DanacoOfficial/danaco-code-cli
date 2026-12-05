// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/tools/native/sub-assist/guard/ledger.ts
// Responsibility:   Moduł ledger.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0
// License:          see the LICENSE file or https://www.danaco-group.pl

import { mkdirSync } from "node:fs";
import { ToolError, sealedFile } from "../../core/index.ts";
import type { Clock, SealedFile, SessionAccess } from "../../core/index.ts";
import { unblocked, withFileLock } from "../shared/lock.ts";
import type { LockOptions, RetryOptions } from "../shared/lock.ts";
import type { InterventionType } from "../shared/profile.ts";
import { AREA } from "../shared/settings.ts";
import type { RollbackStep } from "./store.ts";

type AgreementKind = "decision" | "scope" | "prohibition" | "obligation" | "procedure" | "acceptance";
/** `pending` oznacza pozycję niejednoznaczną, czekającą na potwierdzenie Operatora. */
type AgreementState = "active" | "pending" | "revoked";
type LedgerActor = "operator" | "coordinator" | "verifier" | "agent";

interface Matcher {
  tools?: string[];
  /** To wyrażenie regularne dopasowywane do tekstu `Narzędzie.polecenie {wejście JSON}`. */
  pattern?: string;
}

type LedgerRule =
  | { type: "write_scope"; allow: string[] }
  | { type: "forbid"; tools?: string[]; pattern?: string }
  | { type: "require_before"; step: Matcher; before: Matcher; per: "turn" | "session" };

/** To źródło pozycji: wiadomość Operatora w sesji głównej. */
interface AgreementSource {
  type: "operator_message";
  seq: number | null;
  quote: string;
}

interface Agreement {
  id: string;
  kind: AgreementKind;
  text: string;
  source: AgreementSource;
  author: "operator" | "coordinator";
  state: AgreementState;
  created_at: number;
  updated_at: number;
  /** Reguła deterministyczna sprawdzana na każdym zdarzeniu albo `null`, gdy pozycję ocenia model. */
  rule: LedgerRule | null;
  /** To interwencje po naruszeniu reguły, w kolejności wykonania. */
  reaction: InterventionType[];
  /** Kroki cofnięcia dla reakcji `rollback`; bez nich cofnięcie staje się eskalacją do Operatora. */
  rollback: RollbackStep[];
  revoke_reason: string | null;
}

interface LedgerState {
  version: 1;
  counter: number;
  agreements: Agreement[];
}

interface AgreementDraft {
  kind: AgreementKind;
  text: string;
  quote?: string;
  source_seq?: number | null;
  uncertain?: boolean;
  rule?: LedgerRule | null;
  reaction?: InterventionType[];
  rollback?: RollbackStep[];
}

/** To odczyt rejestru; jedyny interfejs dostępny asystentowi bez prawa zapisu. */
interface LedgerReader {
  read(): LedgerState;
  active(): Agreement[];
}

const KINDS: readonly AgreementKind[] = ["decision", "scope", "prohibition", "obligation", "procedure", "acceptance"];
const WRITERS: readonly LedgerActor[] = ["operator", "coordinator"];
const REACTIONS: readonly InterventionType[] = ["stop", "rollback", "correction", "escalation"];
const DEFAULT_REACTION: readonly InterventionType[] = ["stop", "correction"];
/** To granice wzorca reguły: długość oraz grupa z powtórzeniem objęta kolejnym powtórzeniem. */
const PATTERN_MAX = 300;
const NESTED_REPEAT = /\([^()]*[+*][^()]*\)[+*{]/;
const LEDGER_DIRECTORY = "ledger";
const LEDGER_FILE = "ledger.json";

function isRow(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function stringList(value: unknown): string[] | null {
  return Array.isArray(value) && value.length > 0 && value.every((item) => typeof item === "string" && item !== "") ? (value as string[]) : null;
}

function checkPattern(pattern: unknown): string | undefined {
  if (pattern === undefined) return undefined;
  if (typeof pattern !== "string" || pattern === "") throw new ToolError("invalid_argument", "Pole pattern reguły musi być niepustym wyrażeniem regularnym.");
  if (pattern.length > PATTERN_MAX || NESTED_REPEAT.test(pattern)) throw new ToolError("invalid_argument", "Pole pattern reguły przekracza " + PATTERN_MAX + " znaków albo zawiera powtórzenie zagnieżdżone w powtórzeniu.", "Wzorzec jest sprawdzany na każdym zdarzeniu sesji głównej i nie może go spowalniać.");
  try {
    new RegExp(pattern);
  } catch {
    throw new ToolError("invalid_argument", "Pole pattern reguły nie jest poprawnym wyrażeniem regularnym: " + pattern + ".");
  }
  return pattern;
}

function matcherOf(value: unknown, field: string): Matcher {
  if (!isRow(value)) throw new ToolError("invalid_argument", "Reguła wymaga pola " + field + " z polem tools albo pattern.");
  const tools = value["tools"] === undefined ? undefined : stringList(value["tools"]);
  const pattern = checkPattern(value["pattern"]);
  if (tools === null || (tools === undefined && pattern === undefined)) throw new ToolError("invalid_argument", "Pole " + field + " reguły wymaga niepustej listy tools albo pola pattern.");
  return { ...(tools === undefined ? {} : { tools }), ...(pattern === undefined ? {} : { pattern }) };
}

/** Sprawdza regułę podaną przez Operatora albo model; reguła błędna jest odrzucana w całości. */
function parseRule(value: unknown): LedgerRule | null {
  if (value === undefined || value === null) return null;
  if (!isRow(value)) throw new ToolError("invalid_argument", "Reguła musi być obiektem z polem type.");
  if (value["type"] === "write_scope") {
    const allow = stringList(value["allow"]);
    if (allow === null || allow.some((entry) => !entry.startsWith("/"))) throw new ToolError("invalid_argument", "Reguła write_scope wymaga listy allow ze ścieżkami bezwzględnymi.");
    return { type: "write_scope", allow };
  }
  if (value["type"] === "forbid") {
    const matcher = matcherOf(value, "forbid");
    return { type: "forbid", ...matcher };
  }
  if (value["type"] === "require_before") return { type: "require_before", step: matcherOf(value["step"], "step"), before: matcherOf(value["before"], "before"), per: value["per"] === "session" ? "session" : "turn" };
  throw new ToolError("invalid_argument", "Nieznany typ reguły: " + String(value["type"]) + ".", "Typy: write_scope, forbid, require_before.");
}

function parseReaction(value: unknown): InterventionType[] {
  if (value === undefined || value === null) return [...DEFAULT_REACTION];
  const list = stringList(value);
  if (list === null || list.some((item) => !REACTIONS.includes(item as InterventionType))) throw new ToolError("invalid_argument", "Pole reaction przyjmuje niepustą listę z wartości: " + REACTIONS.join(", ") + ".");
  return REACTIONS.filter((item) => list.includes(item));
}

function parseSteps(value: unknown): RollbackStep[] {
  if (!Array.isArray(value)) return [];
  return value.filter(isRow).map((step) => ({ tool: String(step["tool"] ?? ""), input: isRow(step["input"]) ? step["input"] : {} }));
}

function emptyLedger(): LedgerState {
  return { version: 1, counter: 0, agreements: [] };
}

/** To rejestr ustaleń sesji: wspólny plik danych obu asystentów nadzorujących; zapis atomowy pod blokadą. */
class LedgerStore implements LedgerReader {
  readonly path: string;
  readonly #clock: Clock;
  readonly #lock: RetryOptions;
  readonly #lockPath: string;
  readonly #sealed: SealedFile;
  #cache: { text: string; state: LedgerState } | null = null;

  constructor(session: SessionAccess, clock: Clock, lock: Pick<LockOptions, "timeoutMs" | "staleMs">) {
    this.#clock = clock;
    mkdirSync(session.path(AREA, LEDGER_DIRECTORY), { recursive: true, mode: 0o700 });
    this.path = session.path(AREA, LEDGER_DIRECTORY, LEDGER_FILE);
    this.#lockPath = session.path(AREA, LEDGER_DIRECTORY, "ledger.lock");
    this.#lock = { ...lock, now: () => clock.now(), clock };
    this.#sealed = sealedFile(session, AREA + "/" + LEDGER_DIRECTORY + "/" + LEDGER_FILE);
  }

  /** Zmiana rejestru z ponawianiem asynchronicznym, gdy blokadę trzyma inny proces. */
  soon<T>(change: (ledger: LedgerStore) => T): Promise<T> {
    return unblocked(this.#lock, () => change(this));
  }

  /** Rejestr po weryfikacji pieczęci; plik zmieniony poza uprawnionym kodem jest zastępowany wersją zapieczętowaną. */
  read(): LedgerState {
    const text = this.#sealed.read();
    if (text === null) return emptyLedger();
    if (this.#cache?.text === text) return structuredClone(this.#cache.state);
    let state: LedgerState;
    try {
      state = JSON.parse(text) as LedgerState;
      if (state.version !== 1 || !Array.isArray(state.agreements)) throw new Error("wersja");
    } catch {
      throw new ToolError("state_corrupt", "Plik rejestru ustaleń jest uszkodzony: " + this.path + ".", "Przenieś plik w inne miejsce, aby rozpocząć od rejestru pustego.");
    }
    this.#cache = { text, state };
    return structuredClone(state);
  }

  /** Pozycje obowiązujące; pozycje do potwierdzenia i uchylone nie są podstawą reguł. */
  active(): Agreement[] {
    return this.read().agreements.filter((item) => item.state === "active");
  }

  #write<T>(actor: LedgerActor, change: (state: LedgerState, now: number) => T): T {
    if (!WRITERS.includes(actor)) throw new ToolError("ledger_denied", "Rejestr ustaleń zmienia wyłącznie Operator i koordynator.");
    return withFileLock(this.#lockPath, this.#lock, () => {
      const state = this.read();
      const outcome = change(state, this.#clock.now());
      this.#sealed.write(JSON.stringify(state, null, 1) + "\n");
      this.#cache = null;
      return outcome;
    });
  }

  /** Dodaje pozycję; propozycja koordynatora oznaczona jako niepewna czeka na potwierdzenie Operatora. */
  add(actor: LedgerActor, draft: AgreementDraft): Agreement {
    const text = draft.text.trim();
    if (text === "" || !KINDS.includes(draft.kind)) throw new ToolError("invalid_argument", "Pozycja rejestru wymaga niepustej treści i rodzaju z listy: " + KINDS.join(", ") + ".");
    const rule = parseRule(draft.rule);
    const reaction = parseReaction(draft.reaction);
    return this.#write(actor, (state, now) => {
      state.counter += 1;
      const item: Agreement = {
        id: "agreement-" + state.counter,
        kind: draft.kind,
        text,
        source: { type: "operator_message", seq: draft.source_seq ?? null, quote: (draft.quote ?? "").trim() },
        author: actor === "operator" ? "operator" : "coordinator",
        state: actor !== "operator" && draft.uncertain === true ? "pending" : "active",
        created_at: now,
        updated_at: now,
        rule,
        reaction,
        rollback: parseSteps(draft.rollback),
        revoke_reason: null,
      };
      state.agreements.push(item);
      return item;
    });
  }

  #change(actor: LedgerActor, id: string, change: (item: Agreement) => void): Agreement {
    return this.#write(actor, (state, now) => {
      const item = state.agreements.find((entry) => entry.id === id);
      if (item === undefined) throw new ToolError("not_found", "Nie ma pozycji rejestru " + id + ".", "Wykaz zwraca polecenie ledger.");
      change(item);
      item.updated_at = now;
      return item;
    });
  }

  edit(actor: LedgerActor, id: string, patch: { text?: string; kind?: AgreementKind; rule?: unknown; reaction?: unknown; rollback?: unknown }): Agreement {
    const rule = patch.rule === undefined ? undefined : parseRule(patch.rule);
    const reaction = patch.reaction === undefined ? undefined : parseReaction(patch.reaction);
    if (patch.kind !== undefined && !KINDS.includes(patch.kind)) throw new ToolError("invalid_argument", "Nieznany rodzaj pozycji: " + String(patch.kind) + ".");
    return this.#change(actor, id, (item) => {
      if (patch.text !== undefined && patch.text.trim() !== "") item.text = patch.text.trim();
      if (patch.kind !== undefined) item.kind = patch.kind;
      if (rule !== undefined) item.rule = rule;
      if (reaction !== undefined) item.reaction = reaction;
      if (patch.rollback !== undefined) item.rollback = parseSteps(patch.rollback);
    });
  }

  /** To potwierdzenie pozycji niejednoznacznej; wyłącznie Operator. */
  confirm(actor: LedgerActor, id: string): Agreement {
    if (actor !== "operator") throw new ToolError("ledger_denied", "Pozycję rejestru potwierdza wyłącznie Operator.");
    return this.#change(actor, id, (item) => {
      if (item.state !== "pending") throw new ToolError("invalid_state", "Pozycja " + id + " nie czeka na potwierdzenie.");
      item.state = "active";
    });
  }

  /** Oznaczenie pozycji obowiązującej jako czekającej na potwierdzenie Operatora; jej reguła przestaje działać do decyzji. */
  flag(actor: LedgerActor, id: string): Agreement {
    return this.#change(actor, id, (item) => {
      if (item.state !== "active") throw new ToolError("invalid_state", "Pozycja " + id + " nie jest pozycją obowiązującą.");
      if (actor !== "operator" && item.author === "operator") throw new ToolError("ledger_denied", "Pozycję Operatora oznacza do potwierdzenia wyłącznie Operator.");
      item.state = "pending";
    });
  }

  /** To uchylenie pozycji; wyłącznie Operator. */
  revoke(actor: LedgerActor, id: string, reason: string): Agreement {
    if (actor !== "operator") throw new ToolError("ledger_denied", "Pozycję rejestru uchyla wyłącznie Operator.");
    return this.#change(actor, id, (item) => {
      item.state = "revoked";
      item.revoke_reason = reason.trim();
    });
  }
}

function ruleLabel(rule: LedgerRule | null): string {
  if (rule === null) return "";
  if (rule.type === "write_scope") return " [reguła: zapis wyłącznie w " + rule.allow.join(", ") + "]";
  if (rule.type === "forbid") return " [reguła: zakaz " + [rule.tools?.join(", "), rule.pattern].filter((part) => part !== undefined).join(" / ") + "]";
  return " [reguła: wymagany krok przed czynnością]";
}

function agreementLine(item: Agreement): string {
  const state = item.state === "active" ? "" : item.state === "pending" ? " (do potwierdzenia)" : " (uchylona)";
  return item.id + " " + item.kind + state + ": " + item.text + ruleLabel(item.rule);
}

/** To tekst rejestru dla modelu i wyniku polecenia. */
function ledgerText(items: readonly Agreement[]): string {
  return items.length === 0 ? "rejestr ustaleń jest pusty" : items.map(agreementLine).join("\n");
}

export { KINDS, REACTIONS, DEFAULT_REACTION, PATTERN_MAX, LEDGER_DIRECTORY, LEDGER_FILE, LedgerStore, parseRule, parseReaction, parseSteps, emptyLedger, agreementLine, ledgerText };
export type { AgreementKind, AgreementState, LedgerActor, Matcher, LedgerRule, AgreementSource, Agreement, LedgerState, AgreementDraft, LedgerReader };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
