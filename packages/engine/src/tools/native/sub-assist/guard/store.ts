// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/tools/native/sub-assist/guard/store.ts
// Responsibility:   Moduł store.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0
// License:          see the LICENSE file or https://www.danaco-group.pl

import { appendFileSync, existsSync, readFileSync } from "node:fs";
import type { AssistantId, InterventionType } from "../shared/profile.ts";
import { AREA } from "../shared/settings.ts";
import { WindowStore, emptyWindow } from "../shared/window.ts";
import type { BaseState, StoreOptions } from "../shared/window.ts";
import type { ModeChoice } from "./modes.ts";

type InterventionOrigin = "rule" | "model" | "operator";
type InterventionState = "pending" | "done" | "failed" | "dismissed";
type VerdictStatus = "ok" | "violation" | "unclear";

/** To krok cofnięcia zmian: wywołanie narzędzia `Undo` albo `GitCheckpoint`. */
interface RollbackStep {
  tool: string;
  input: Record<string, unknown>;
}

interface Intervention {
  id: string;
  type: InterventionType;
  /** Naruszone ustalenie z rejestru albo `null`, gdy podstawą jest reguła stała albo polecenie Operatora. */
  agreement_id: string | null;
  /** Reguła stała roli z wykazu `FIXED_RULES`. */
  rule_id?: string | null;
  text: string;
  steps: RollbackStep[];
  origin: InterventionOrigin;
  state: InterventionState;
  turn: number | null;
  /** Numer zdarzenia sesji głównej, które wywołało interwencję. */
  event_seq: number | null;
  /** To numer ostatniego zdarzenia sesji głównej w chwili wykonania. */
  executed_seq: number | null;
  assessment_id: string | null;
  created_at: number;
  executed_at: number | null;
  result: string | null;
}

interface Assessment {
  id: string;
  origin: "driver" | "operator";
  turn: number | null;
  first_seq: number | null;
  last_seq: number | null;
  events: number;
  summarized: number;
  state: "running" | "done" | "failed";
  status: VerdictStatus | null;
  summary: string;
  interventions: string[];
  started_at: number;
  ended_at: number | null;
  error: string | null;
  work_id: string;
}

/** To wiadomość rozmowy bocznej Operatora z asystentem nadzorującym. */
interface GuardMessage {
  role: "operator" | "assistant";
  text: string;
  at: number;
  assessment_id: string | null;
}

interface GuardState extends BaseState {
  mode: ModeChoice;
  /** To wpis harmonogramu oceny okresowej utrzymywany przez sterownik. */
  schedule?: { id: string; name: string; every_min: number } | null;
  counters: { intervention: number; assessment: number };
  interventions: Intervention[];
  assessments: Assessment[];
  messages: GuardMessage[];
}

const JOURNAL_FILE = "interventions.jsonl";
const BACKLOG_FILE = "backlog.jsonl";

function emptyGuardState(): GuardState {
  return { version: 1, window: emptyWindow(), mode: { mode: null, autonomy: null, changed_at: null }, counters: { intervention: 0, assessment: 0 }, interventions: [], assessments: [], messages: [] };
}

/** Zostawia najnowsze pozycje; interwencje czekające na Operatora nie są usuwane. */
function trimHistory(state: GuardState, keep: number): void {
  const excess = state.interventions.length - keep;
  if (excess > 0) {
    let dropped = 0;
    state.interventions = state.interventions.filter((item) => item.state === "pending" || (dropped += 1) > excess);
  }
  state.assessments = state.assessments.slice(-keep);
  state.messages = state.messages.slice(-keep);
}

/** Trwały stan okna asystenta nadzorującego oraz dziennik interwencji. */
class GuardStore extends WindowStore<GuardState> {
  readonly journalPath: string;
  /** To dziennik zdarzeń sesji głównej czekających na ocenę. */
  readonly backlogPath: string;
  #modeCache: { text: string; mode: ModeChoice } | null = null;

  constructor(base: Pick<StoreOptions<GuardState>, "session" | "clock" | "lock">, window: AssistantId) {
    super({ ...base, window, empty: emptyGuardState, valid: (state) => Array.isArray(state.interventions) && Array.isArray(state.assessments) });
    this.journalPath = base.session.path(AREA, window, JOURNAL_FILE);
    this.backlogPath = base.session.path(AREA, window, BACKLOG_FILE);
  }

  /** Wybór trybu po weryfikacji pieczęci; bez rozbioru, gdy treść nie zmieniła się od poprzedniego odczytu. */
  modeChoice(): ModeChoice {
    const text = this.text();
    if (text === null) return emptyGuardState().mode;
    if (this.#modeCache?.text !== text) this.#modeCache = { text, mode: this.parse(text).mode };
    return this.#modeCache.mode;
  }

  /** Dopisuje wiersz dziennika interwencji: stan interwencji po każdej zmianie. */
  journal(intervention: Intervention): void {
    appendFileSync(this.journalPath, JSON.stringify({ at: this.now(), window: this.window, ...intervention }) + "\n", { mode: 0o600 });
  }

  journalRows(): Array<Record<string, unknown>> {
    if (!existsSync(this.journalPath)) return [];
    const rows = readFileSync(this.journalPath, "utf8").split("\n").filter((line) => line !== "");
    return rows.map((line) => JSON.parse(line) as Record<string, unknown>);
  }
}

export { JOURNAL_FILE, BACKLOG_FILE, GuardStore, emptyGuardState, trimHistory };
export type { InterventionOrigin, InterventionState, VerdictStatus, RollbackStep, Intervention, Assessment, GuardMessage, GuardState };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
