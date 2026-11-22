// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: runner (składowa orkiestracji programu agents narzędzi natywnych Danaco Code).
// Odpowiedzialność: moduł wykonuje drzewo przebiegu pod limitem równoległości i budżetu:
//   uruchamia agentów węzłów, prowadzi wachlarze, potoki i panele sędziów, przydziela budżet,
//   podstawia wartości w zadaniach oraz utrwala stan przebiegu i jego węzłów.
// Zależności: funkcja opisu błędu i typ zegara rdzenia narzędzi natywnych oraz funkcje i typy
//   modułów `ports` i `tree`.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { errorText } from "../../core/index.ts";
import type { Clock } from "../../core/index.ts";
import { agentFinished, usd } from "./ports.ts";
import type { AgentRequest, AgentSnapshot, AgentsPort } from "./ports.ts";
import { membersOf } from "./tree.ts";
import type { AgentSpec, FanoutSpec, NodeKind, NodeSpec, PanelSpec, PipelineSpec, RawNode } from "./tree.ts";

/** Stan węzła przebiegu: oczekiwanie, praca, zakończenie, błąd, zatrzymanie albo pominięcie. */
type NodeRunState = "pending" | "running" | "done" | "failed" | "stopped" | "skipped";
/** Stan całego przebiegu: praca, zakończenie, błąd, zatrzymanie albo wyczerpanie budżetu. */
type WorkflowState = "running" | "done" | "failed" | "stopped" | "budget";

/** Rekord węzła przebiegu: identyfikator, rodzaj, głębokość, stan, numer agenta, koszt, tury, wynik i znaczniki czasu. */
interface NodeRecord {
  id: string;
  kind: NodeKind;
  depth: number;
  state: NodeRunState;
  agent: number | null;
  cost_usd: number;
  turns: number;
  result: string;
  result_path: string;
  reason: string;
  started_at: number | null;
  ended_at: number | null;
}

/** Rekord przebiegu: identyfikator, nazwa, stan, drzewo, wartości domyślne, limity, koszty, znaczniki czasu i węzły. */
interface WorkflowRecord {
  id: string;
  name: string;
  state: WorkflowState;
  work: string;
  runs: number;
  tree: unknown;
  defaults: RawNode;
  input: string;
  max_parallel: number;
  budget_usd: number;
  handoff_chars: number;
  spent_usd: number;
  carried_usd: number;
  created_at: number;
  started_at: number;
  updated_at: number;
  nodes: NodeRecord[];
}

/** Zależności wykonania przebiegu: interfejs agentów, zegar, sygnał zatrzymania, czas zwłoki, zapis stanu i emisja not. */
interface RunnerDeps {
  agents: AgentsPort;
  clock: Clock;
  signal: AbortSignal;
  graceMs: number;
  save(record: WorkflowRecord): void;
  emit(note: string): void;
}

/** Wynik węzła: `text` to część przekazywana następnemu agentowi, `full` to wynik do zapisu i doręczenia. */
interface Outcome {
  ok: boolean;
  text: string;
  full: string;
  reason: string;
}

interface PanelRun {
  spec: PanelSpec;
  approvals: number;
  rejections: number;
  decided: boolean;
  running: Set<number>;
}

const RESULT_KEEP = 8000;
const JUDGE_SUFFIX = "\n\nZakończ odpowiedź wierszem „WERDYKT: TAK” albo „WERDYKT: NIE” i jednym zdaniem uzasadnienia.";
const VERDICT_PATTERN = /^\s*(?:WERDYKT|VERDICT)\s*:\s*(TAK|NIE|APPROVE|REJECT)\b/gim;
const PLACEHOLDER_PATTERN = /\{\{\s*(input|previous|node:([a-z][a-z0-9_-]*))\s*\}\}/g;
const STOP_REASON = "zatrzymanie workflow";
const DECIDED_REASON = "werdykt panelu rozstrzygnięty";
const EMPTY: Outcome = { ok: false, text: "", full: "", reason: "" };

/**
 * Licznik wolnych miejsc równoległości; metoda `acquire` spełnia się po zwolnieniu miejsca w
 * kolejności zgłoszeń.
 */
class Slots {
  #free: number;
  readonly #queue: Array<() => void> = [];

  constructor(size: number) {
    this.#free = size;
  }

  acquire(): Promise<void> {
    if (this.#free > 0) {
      this.#free -= 1;
      return Promise.resolve();
    }
    return new Promise((resolve) => this.#queue.push(resolve));
  }

  release(): void {
    const next = this.#queue.shift();
    if (next === undefined) this.#free += 1;
    else next();
  }
}

/**
 * Odczytuje ostatni werdykt sędziego z tekstu wyniku.
 *
 * @param text Tekst wyniku sędziego.
 * @returns Wartość prawda przy zatwierdzeniu, wartość fałsz przy odrzuceniu albo `null` przy braku werdyktu.
 */
function readVerdict(text: string): boolean | null {
  const last = [...text.matchAll(VERDICT_PATTERN)].at(-1)?.[1]?.toUpperCase();
  if (last === undefined) return null;
  return last === "TAK" || last === "APPROVE";
}

/**
 * Wydobywa z treści zadania identyfikatory węzłów wskazane znacznikami zastępczymi.
 *
 * @param task Treść zadania.
 * @returns Tablica identyfikatorów węzłów.
 */
function placeholders(task: string): string[] {
  return [...task.matchAll(PLACEHOLDER_PATTERN)].map((match) => match[2]).filter((id): id is string => id !== undefined);
}

function finalState(snapshot: AgentSnapshot): NodeRunState {
  if (snapshot.state === "done") return "done";
  return snapshot.state === "error" || snapshot.state === "lost" ? "failed" : "stopped";
}

/**
 * Wyznacza koszt łączny przebiegu, obejmujący koszt węzłów bieżących oraz koszt przebiegów węzłów
 * uruchomionych ponownie.
 *
 * @param record Rekord przebiegu.
 * @returns Koszt łączny przebiegu.
 */
function spentOf(record: WorkflowRecord): number {
  return record.carried_usd + record.nodes.reduce((sum, node) => sum + node.cost_usd, 0);
}

/**
 * Wykonuje drzewo przebiegu, prowadząc wachlarze, potoki i panele sędziów pod limitem równoległości
 * i budżetu oraz utrwalając stan przebiegu.
 */
class WorkflowRunner {
  readonly #record: WorkflowRecord;
  readonly #deps: RunnerDeps;
  readonly #slots: Slots;
  readonly #reserved = new Map<string, number>();
  #budgetHit = false;

  constructor(record: WorkflowRecord, deps: RunnerDeps) {
    this.#record = record;
    this.#deps = deps;
    this.#slots = new Slots(record.max_parallel);
  }

  /**
   * Wykonuje przebieg od węzła korzenia i utrwala jego stan końcowy.
   *
   * @param root Węzeł korzenia drzewa przebiegu.
   * @returns Stan końcowy przebiegu.
   */
  async run(root: NodeSpec): Promise<WorkflowState> {
    const outcome = await this.#run(root, this.#record.input);
    const state: WorkflowState = this.#deps.signal.aborted ? "stopped" : outcome.ok ? "done" : this.#budgetHit ? "budget" : "failed";
    this.#record.state = state;
    this.#save();
    return state;
  }

  #node(id: string): NodeRecord {
    const found = this.#record.nodes.find((node) => node.id === id);
    if (found === undefined) throw new Error("Brak stanu węzła " + id + ".");
    return found;
  }

  #save(): void {
    this.#record.spent_usd = spentOf(this.#record);
    this.#record.updated_at = this.#deps.clock.now();
    this.#deps.save(this.#record);
  }

  #progress(): void {
    const agents = this.#record.nodes.filter((node) => node.kind === "agent");
    const closed = agents.filter((node) => node.state !== "pending" && node.state !== "running").length;
    const running = agents.filter((node) => node.state === "running").map((node) => node.id);
    this.#deps.emit(this.#record.id + ": " + closed + "/" + agents.length + " agentów, działa: " + (running.join(", ") || "—") + "; " + usd(this.#record.spent_usd));
  }

  #close(node: NodeRecord, state: NodeRunState, reason: string): void {
    node.state = state;
    node.reason = reason;
    node.ended_at = this.#deps.clock.now();
    this.#save();
    this.#progress();
  }

  #clip(text: string, path: string): string {
    const limit = this.#record.handoff_chars;
    if (text.length <= limit) return text;
    return text.slice(0, limit) + "\n[skrócono " + (text.length - limit) + " zn." + (path === "" ? "" : "; pełny wynik: " + path) + "]";
  }

  #render(task: string, previous: string): string {
    return task.replace(PLACEHOLDER_PATTERN, (_match, key: string, id: string | undefined) => {
      if (key === "input") return this.#record.input;
      if (key === "previous") return previous;
      const node = this.#record.nodes.find((item) => item.id === id);
      return node === undefined ? "" : this.#clip(node.result, node.result_path);
    });
  }

  /** Przydział budżetu agenta: własny albo równa część wolnej kwoty; `null` oznacza wyczerpanie budżetu. */
  #grant(spec: AgentSpec): number | null {
    const own = spec.request.budget_usd;
    const total = this.#record.budget_usd;
    if (total === 0) return own ?? 0;
    const reserved = [...this.#reserved.values()].reduce((sum, amount) => sum + amount, 0);
    const spent = spentOf(this.#record);
    const available = total - spent - reserved;
    if (available < 0.0001) return null;
    const waiting = this.#record.nodes.filter((node) => node.kind === "agent" && node.state === "pending" && !this.#reserved.has(node.id)).length;
    const amount = Math.floor(Math.min(own ?? available / Math.max(waiting, 1), available) * 10000) / 10000;
    this.#reserved.set(spec.id, amount);
    return amount;
  }

  #request(spec: AgentSpec, previous: string, grant: number, judge: boolean): AgentRequest {
    const request: AgentRequest = { ...spec.request, task: this.#render(spec.request.task, previous) + (judge ? JUDGE_SUFFIX : "") };
    if (request.description === undefined) request.description = this.#record.id + "/" + spec.id;
    if (grant > 0) request.budget_usd = grant;
    return request;
  }

  #skip(node: NodeRecord, reason: string): Outcome {
    this.#close(node, "skipped", reason);
    return { ok: false, text: "", full: "", reason };
  }

  #skipTree(spec: NodeSpec, reason: string): void {
    const node = this.#node(spec.id);
    if (node.state === "pending") this.#close(node, "skipped", reason);
    for (const member of membersOf(spec)) this.#skipTree(member, reason);
  }

  /** Numer agenta działającego od poprzedniego przebiegu, o ile usługa agentów nadal go zna. */
  #reattached(node: NodeRecord): number | null {
    if (node.state !== "running" || node.agent === null) return null;
    return this.#deps.agents.get(node.agent) === undefined ? null : node.agent;
  }

  async #start(spec: AgentSpec, node: NodeRecord, previous: string, judge: boolean): Promise<number | Outcome> {
    const known = this.#reattached(node);
    if (known !== null) return known;
    const grant = this.#grant(spec);
    if (grant === null) {
      this.#budgetHit = true;
      return this.#skip(node, "budżet workflow wyczerpany");
    }
    try {
      return (await this.#deps.agents.start(this.#request(spec, previous, grant, judge))).number;
    } catch (failure) {
      this.#reserved.delete(spec.id);
      this.#close(node, "failed", errorText(failure));
      return { ok: false, text: "", full: "", reason: node.reason };
    }
  }

  /** Rozstrzyga panel, gdy dalsze głosy nie zmienią werdyktu, i zatrzymuje pozostałych sędziów. */
  #decide(panel: PanelRun, voter: number | null): void {
    const { spec } = panel;
    const settled = panel.approvals >= spec.quorum || panel.rejections > spec.judges.length - spec.quorum;
    if (!spec.earlyStop || panel.decided || !settled) return;
    panel.decided = true;
    for (const number of panel.running) if (number !== voter) this.#deps.agents.stop(number, DECIDED_REASON);
  }

  #vote(panel: PanelRun, node: NodeRecord, snapshot: AgentSnapshot): string {
    const finished = snapshot.state === "done";
    const verdict = finished ? readVerdict(snapshot.result) : null;
    if (verdict === true) panel.approvals += 1;
    else if (finished || !panel.decided) panel.rejections += 1;
    this.#decide(panel, node.agent);
    if (!finished) return panel.decided ? DECIDED_REASON : snapshot.state;
    if (verdict === null) return "brak werdyktu";
    return verdict ? "TAK" : "NIE";
  }

  #settle(node: NodeRecord, snapshot: AgentSnapshot | undefined, panel: PanelRun | null): Outcome {
    if (snapshot === undefined) {
      this.#close(node, "failed", "agent nieznany usłudze agentów");
      return { ok: false, text: "", full: "", reason: node.reason };
    }
    node.cost_usd = snapshot.cost_usd;
    node.turns = snapshot.turns;
    node.result = snapshot.result.slice(0, RESULT_KEEP);
    node.result_path = snapshot.result_path;
    const state = finalState(snapshot);
    const reason = panel === null ? (state === "done" ? "" : snapshot.state) : this.#vote(panel, node, snapshot);
    this.#close(node, state, reason);
    return { ok: state === "done", text: this.#clip(snapshot.result, snapshot.result_path), full: node.result, reason };
  }

  async #launch(spec: AgentSpec, node: NodeRecord, previous: string, panel: PanelRun | null): Promise<Outcome> {
    if (this.#deps.signal.aborted) return this.#skip(node, STOP_REASON);
    if (panel?.decided === true) return this.#skip(node, DECIDED_REASON);
    const started = await this.#start(spec, node, previous, panel !== null);
    if (typeof started !== "number") return started;
    node.state = "running";
    node.agent = started;
    node.started_at = this.#deps.clock.now();
    this.#save();
    this.#progress();
    panel?.running.add(started);
    const { signal, clock, graceMs } = this.#deps;
    const snapshot = await agentFinished(this.#deps.agents, started, { signal, clock, graceMs, reason: STOP_REASON });
    panel?.running.delete(started);
    this.#reserved.delete(spec.id);
    return this.#settle(node, snapshot, panel);
  }

  async #agent(spec: AgentSpec, previous: string, panel: PanelRun | null): Promise<Outcome> {
    const node = this.#node(spec.id);
    if (node.state === "done") return { ok: true, text: this.#clip(node.result, node.result_path), full: node.result, reason: node.reason };
    await this.#slots.acquire();
    try {
      return await this.#launch(spec, node, previous, panel);
    } finally {
      this.#slots.release();
    }
  }

  async #pipeline(spec: PipelineSpec, previous: string): Promise<Outcome> {
    let carried = previous;
    let full = "";
    for (const [index, step] of spec.steps.entries()) {
      const outcome = await this.#run(step, carried);
      if (!outcome.ok) {
        for (const rest of spec.steps.slice(index + 1)) this.#skipTree(rest, "nieudany krok " + step.id);
        return { ok: false, text: outcome.text, full: outcome.full, reason: "krok " + step.id + ": " + (outcome.reason || "nieudany") };
      }
      carried = outcome.text;
      full = outcome.full;
    }
    return { ok: true, text: carried, full, reason: "" };
  }

  async #fanout(spec: FanoutSpec, previous: string): Promise<Outcome> {
    const gate = spec.maxParallel > 0 ? new Slots(spec.maxParallel) : null;
    const outcomes = await Promise.all(
      spec.children.map(async (child) => {
        await gate?.acquire();
        try {
          return await this.#run(child, previous);
        } finally {
          gate?.release();
        }
      }),
    );
    const passed = outcomes.filter((outcome) => outcome.ok).length;
    const join = (pick: (outcome: Outcome) => string): string => spec.children.map((child, index) => "[" + child.id + "] " + pick(outcomes[index] ?? EMPTY)).join("\n\n");
    return { ok: passed >= spec.minSuccess, text: join((outcome) => outcome.text), full: join((outcome) => outcome.full), reason: "udane " + passed + "/" + spec.children.length + ", wymagane " + spec.minSuccess };
  }

  async #panel(spec: PanelSpec, previous: string): Promise<Outcome> {
    const panel: PanelRun = { spec, approvals: 0, rejections: 0, decided: false, running: new Set() };
    for (const judge of spec.judges.map((item) => this.#node(item.id)).filter((node) => node.state === "done")) {
      if (readVerdict(judge.result) === true) panel.approvals += 1;
      else panel.rejections += 1;
    }
    const outcomes = await Promise.all(spec.judges.map((judge) => this.#agent(judge, previous, panel)));
    const approved = panel.approvals >= spec.quorum;
    const reason = "WERDYKT: " + (approved ? "TAK" : "NIE") + " (" + panel.approvals + "/" + spec.judges.length + ", kworum " + spec.quorum + ")";
    const votes = (pick: (outcome: Outcome) => string): string => [reason, ...spec.judges.map((judge, index) => "[" + judge.id + "] " + pick(outcomes[index] ?? EMPTY))].join("\n\n");
    return { ok: approved, text: votes((outcome) => outcome.text), full: votes((outcome) => outcome.full), reason };
  }

  async #group(spec: Exclude<NodeSpec, AgentSpec>, previous: string): Promise<Outcome> {
    if (spec.kind === "pipeline") return this.#pipeline(spec, previous);
    return spec.kind === "fanout" ? this.#fanout(spec, previous) : this.#panel(spec, previous);
  }

  async #run(spec: NodeSpec, previous: string): Promise<Outcome> {
    if (spec.kind === "agent") return this.#agent(spec, previous, null);
    const node = this.#node(spec.id);
    if (node.state === "done") return { ok: true, text: this.#clip(node.result, ""), full: node.result, reason: node.reason };
    node.state = "running";
    node.started_at = this.#deps.clock.now();
    const outcome = await this.#group(spec, previous);
    node.result = outcome.full.slice(0, RESULT_KEEP);
    this.#close(node, outcome.ok ? "done" : this.#deps.signal.aborted ? "stopped" : "failed", outcome.reason);
    return outcome;
  }
}

export { WorkflowRunner, Slots, readVerdict, placeholders, spentOf };
export type { NodeRunState, WorkflowState, NodeRecord, WorkflowRecord, RunnerDeps, Outcome };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
