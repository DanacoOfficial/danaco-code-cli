// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/tools/native/sub-assist/guard/guardian.ts
// Responsibility:   Moduł guardian.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0
// License:          see the LICENSE file or https://www.danaco-group.pl

import { AuditLog, SessionStore, ToolError, readSettings } from "../../core/index.ts";
import type { Clock, EnvSource, Receipt, SessionAccess } from "../../core/index.ts";
import type { AssistantTools } from "../shared/checks.ts";
import { guardOf } from "../shared/profile.ts";
import type { AssistantProfile } from "../shared/profile.ts";
import { AREA, readAssistSettings } from "../shared/settings.ts";
import type { WindowSink } from "../shared/window.ts";
import { Backlog } from "./backlog.ts";
import { ParallelDriver, PeriodicDriver, TurnEndDriver } from "./drivers.ts";
import type { Assignment, Driver } from "./drivers.ts";
import { isChangingEvent, trimmed } from "./events.ts";
import type { MainEvent, MainSessionStream } from "./events.ts";
import { Interventions } from "./intervention.ts";
import type { InterventionPlan, MainControl } from "./intervention.ts";
import { LedgerStore } from "./ledger.ts";
import type { Agreement } from "./ledger.ts";
import { PERIODIC, effectiveModes, effectiveTrigger, readGuardSettings } from "./modes.ts";
import type { EffectiveModes, EffectiveTrigger, ModeChoice } from "./modes.ts";
import { checkRules, emptyMemory } from "./rules.ts";
import type { RuleMemory, Violation } from "./rules.ts";
import { MISSING_CODE, ScheduleKeeper, missingSchedule } from "./schedule.ts";
import type { GuardSchedule, ScheduleEntry } from "./schedule.ts";
import { GuardStore } from "./store.ts";

/** Połączenie narzędzia asystenta z działającym sterownikiem; integrator podłącza je pod nazwą `guardService(id)`. */
interface GuardPort {
  /** To materiał oceny zleconej biletem sterownika albo, dla `null`, oceny na żądanie Operatora. */
  claim(ticket: string | null): Assignment | null;
  /** Koniec oceny zleconej biletem; zwalnia sterownik dla następnej partii albo tury. */
  settle(ticket: string, error?: unknown): void;
  lastSeq(): number | null;
  /** Wznawia sterownik po zmianie trybu i dopasowuje wpis harmonogramu. */
  refresh(): void;
  /** Dopasowuje wpis harmonogramu do obowiązującego sposobu uruchamiania; błąd zostawia wpis dotychczasowy. */
  reschedule(): Promise<ScheduleEntry | null>;
  status(): { busy: boolean; pending: number };
}

/** To dane sesji dla reguł dodatkowych: katalog stanu okien bocznych i rejestru ustaleń. */
interface RuleScope {
  stateRoot: string;
  /** To katalog sesji: podstawa rozwiązywania ścieżek względnych. */
  sessionRoot?: string;
}

/** To dodatkowe reguły deterministyczne asystenta, sprawdzane na każdym zdarzeniu obok reguł rejestru. */
type ExtraRules = (event: MainEvent, agreements: readonly Agreement[], scope?: RuleScope) => InterventionPlan[];

interface GuardianOptions {
  profile: AssistantProfile;
  env: EnvSource;
  clock: Clock;
  session: SessionAccess;
  stream: MainSessionStream;
  control: MainControl;
  /** Wywołanie narzędzia asystenta w roli Operatora; wraca od razu z potwierdzeniem. */
  launch(input: Record<string, unknown>): Receipt;
  audit(event: Record<string, unknown>): void;
  tools?: AssistantTools | null;
  sink?: WindowSink | null;
  rules?: ExtraRules;
  /** Harmonogram native; bez niego ocena okresowa jest niedostępna. */
  schedule?: GuardSchedule | null;
  /** Pamięć reguł wspólna dla asystentów: naruszenie zgłasza pierwszy czuwający. */
  memory?: RuleMemory;
}

interface Ticket {
  assignment: Assignment;
  claimed: boolean;
  finish(error?: unknown): void;
}

const RULE_WORK = "rule";
/** Limit oczekiwania na blokadę stanu w obsłudze zdarzenia; strumień sesji głównej nie czeka dłużej. */
const EVENT_LOCK_MS = 50;
const INTERRUPTED = "ocena przerwana restartem; zdarzenia wróciły do kolejki";

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function corrupt(error: unknown): boolean {
  return error instanceof ToolError && error.code === "state_corrupt";
}

/** Zakres zdarzeń partii albo tury, której ocena nie powiodła się. */
function spanText(assignment: Assignment): string {
  const { events } = assignment.batch;
  const changing = events.filter(isChangingEvent).length;
  const turn = assignment.turn === null ? "" : "tura " + assignment.turn + ", ";
  return " [nieocenione: " + turn + "zdarzenia #" + (events[0]?.seq ?? "?") + "–#" + (events.at(-1)?.seq ?? "?") + ", zmieniających " + changing + "]";
}

function violationText(violation: Violation): string {
  return "Naruszono ustalenie " + violation.agreement.id + " („" + violation.agreement.text + "”): " + violation.reason + ". Przerwij tę czynność i wróć do ustaleń z Operatorem.";
}

/** Interwencje za naruszenie reguły; cofnięcie bez kroków staje się eskalacją do Operatora. */
function plansOf(violation: Violation): InterventionPlan[] {
  const { agreement } = violation;
  const text = violationText(violation);
  return agreement.reaction.map((type): InterventionPlan => {
    if (type !== "rollback") return { type, agreement_id: agreement.id, text };
    if (agreement.rollback.length === 0) return { type: "escalation", agreement_id: agreement.id, text: "Wymagane cofnięcie zmian; pozycja nie ma kroków cofnięcia. " + text };
    return { type, agreement_id: agreement.id, text, steps: agreement.rollback };
  });
}

/** To dziennik audytu rdzenia dla sterownika działającego poza wywołaniem narzędzia. */
function sessionAudit(env: EnvSource, clock: Clock): (event: Record<string, unknown>) => void {
  const log = new AuditLog(new SessionStore(env), clock, readSettings(env));
  return (event) => log.append(event);
}

/** Sterownik jednego asystenta nadzorującego: reaguje sam na zdarzenia sesji głównej i nigdy nie wstrzymuje agenta głównego. */
class Guardian {
  readonly store: GuardStore;
  readonly ledger: LedgerStore;
  readonly port: GuardPort;
  readonly #options: GuardianOptions;
  readonly #base: Driver;
  readonly #periodic: PeriodicDriver;
  readonly #interventions: Interventions;
  readonly #tickets = new Map<string, Ticket>();
  /** Ponowienia czekające na odstęp; zatrzymanie odbioru porzuca je od razu. */
  readonly #retries = new Set<() => void>();
  readonly #memory: RuleMemory;
  readonly #backlog: Backlog;
  readonly #keeper: ScheduleKeeper;
  readonly #settings: ReturnType<typeof readGuardSettings>;
  readonly #faults = new Set<string>();
  readonly #scope: RuleScope;
  #driver: Driver;
  #choice: ModeChoice = { mode: null, autonomy: null, changed_at: null };
  #agreements: Agreement[] = [];
  #unsubscribe: (() => void) | null = null;
  /** Odbiór zatrzymany; odrębny od braku subskrypcji, bo odtworzenie zdarzeń przed startem odbywa się bez niej. */
  #stopped = false;
  #lastSeq: number | null = null;
  #issued = 0;
  #recovered = false;

  constructor(options: GuardianOptions) {
    this.#options = options;
    const settings = readAssistSettings(options.env);
    this.#settings = readGuardSettings(options.env);
    const lock = { timeoutMs: Math.min(settings.lockTimeoutMs, EVENT_LOCK_MS), staleMs: settings.lockStaleMs };
    this.#scope = { stateRoot: options.session.path(AREA), sessionRoot: options.session.dir };
    this.store = new GuardStore({ session: options.session, clock: options.clock, lock }, options.profile.id);
    this.store.sink = options.sink ?? null;
    this.ledger = new LedgerStore(options.session, options.clock, lock);
    this.#memory = options.memory ?? emptyMemory();
    this.#backlog = new Backlog(this.store.backlogPath, this.#settings.queueEvents);
    this.#keeper = new ScheduleKeeper({ schedule: options.schedule ?? null, store: this.store, window: options.profile.id });
    this.#interventions = new Interventions({ profile: options.profile, store: this.store, audit: options.audit, lastSeq: () => this.#lastSeq, historyKeep: this.#settings.historyKeep, agreements: () => this.#ledgerItems() });
    const driverOptions = {
      queueLimit: this.#settings.queueEvents,
      textLimit: this.#settings.eventChars,
      turnsKeep: this.#settings.turnsKeep,
      active: () => !this.#stopped && this.modes().mode === "watch",
      evaluate: (assignment: Assignment) => this.#evaluate(assignment),
      onFailure: (error: unknown, assignment: Assignment) => this.#abandon(error, assignment),
      onDrop: (dropped: Assignment) => this.#backlog.mark(dropped.batch.events),
    };
    this.#base = guardOf(options.profile).driver === "parallel" ? new ParallelDriver(driverOptions) : new TurnEndDriver(driverOptions);
    this.#periodic = new PeriodicDriver(driverOptions);
    this.#driver = this.#base;
    this.port = {
      claim: (ticket) => this.#claim(ticket),
      settle: (ticket, error) => this.#tickets.get(ticket)?.finish(error),
      lastSeq: () => this.#lastSeq,
      refresh: () => this.#refresh(),
      reschedule: () => this.#reschedule().finally(() => this.#select().resume()),
      status: () => ({ busy: this.#base.busy || this.#periodic.busy, pending: this.#select().pending }),
    };
  }

  modes(): EffectiveModes {
    return effectiveModes(this.#options.profile, this.#options.env, this.#readChoice());
  }

  /** To sposób uruchamiania ocen wybrany przez Operatora, zmienną albo profil. */
  trigger(): EffectiveTrigger {
    return effectiveTrigger(this.#options.profile, this.#options.env, this.#readChoice());
  }

  /** Wybór trybu ze stanu okna; przy stanie nieczytelnym obowiązuje ostatni poprawny odczyt. */
  #readChoice(): ModeChoice {
    try {
      this.#choice = this.store.modeChoice();
      this.#faults.delete("state");
    } catch (error) {
      if (corrupt(error)) this.#heal();
      this.#fault("state", error);
    }
    return this.#choice;
  }

  /** Uszkodzony plik stanu okna jest odkładany obok, a okno dostaje stan pusty z ostatnim poprawnym wyborem trybu. */
  #heal(): void {
    try {
      this.store.retire(".corrupt-" + this.#options.clock.now());
      const choice = this.#choice;
      this.store.update((state) => {
        state.mode = choice;
      });
    } catch (error) {
      this.#options.audit({ event: "sub_assist_guard_error", assistant: this.#options.profile.id, kind: "state_heal_failed", message: messageOf(error).slice(0, 300) });
    }
  }

  /** Pozycje obowiązujące; przy rejestrze nieczytelnym obowiązuje ostatni poprawny odczyt, a sprawa trafia do Operatora. */
  #readAgreements(): Agreement[] {
    try {
      this.#agreements = this.ledger.active();
      this.#faults.delete("ledger");
    } catch (error) {
      this.#fault("ledger", error);
    }
    return this.#agreements;
  }

  /** To pozycje rejestru do kontroli podstawy interwencji; przy rejestrze nieczytelnym ostatnie pozycje obowiązujące. */
  #ledgerItems(): readonly Agreement[] {
    try {
      return this.ledger.read().agreements;
    } catch {
      return this.#agreements;
    }
  }

  /** To eskalacja do Operatora poza oceną modelu. */
  #escalate(text: string, turn: number | null = null): void {
    const meta = { origin: "rule" as const, turn, event_seq: this.#lastSeq, assessment_id: null, work_id: RULE_WORK };
    const actuators = { control: this.#options.control, tools: this.#options.tools ?? null, signal: new AbortController().signal };
    void this.#interventions.submit([{ type: "escalation", agreement_id: null, text }], meta, "auto", actuators).catch((failure: unknown) => this.#report("intervention_failed", failure));
  }

  /** Zgłasza Operatorowi nieczytelny stan albo rejestr; raz na każde uszkodzenie. */
  #fault(kind: "state" | "ledger", error: unknown): void {
    if (this.#faults.has(kind)) return;
    this.#faults.add(kind);
    this.#report(kind + "_unreadable", error);
    const subject = kind === "state" ? "Plik stanu okna" : "Rejestr ustaleń";
    this.#escalate(subject + " jest nieczytelny albo został zmieniony poza narzędziem (" + messageOf(error) + "). Nadzór działa na ostatnim poprawnym odczycie; sprawdź, kto zmienił plik.");
  }

  /** Zgłasza usterkę raz, do czasu jej ustąpienia. */
  #once(kind: string, error: unknown): void {
    if (this.#faults.has(kind)) return;
    this.#faults.add(kind);
    this.#report(kind, error);
  }

  /** Sterownik obowiązujący; przy zmianie sposobu zdarzenia nieocenione przechodzą do nowego sterownika. */
  #select(): Driver {
    const periodic = this.trigger().trigger === PERIODIC;
    if (periodic && !this.#keeper.connected) this.#once(MISSING_CODE, missingSchedule());
    else this.#faults.delete(MISSING_CODE);
    const wanted = periodic && this.#keeper.connected ? this.#periodic : this.#base;
    if (wanted !== this.#driver) {
      const moved = this.#driver.drain();
      this.#driver = wanted;
      for (const event of moved) wanted.accept(event);
    }
    return wanted;
  }

  /** Wpis harmonogramu istnieje wyłącznie w czuwaniu ze sposobem okresowym. */
  #reschedule(): Promise<ScheduleEntry | null> {
    const trigger = this.trigger();
    const wanted = this.modes().mode === "watch" && trigger.trigger === PERIODIC ? trigger.every_min : null;
    if (wanted !== null && !this.#keeper.connected) return Promise.reject(missingSchedule());
    return this.#keeper.apply(wanted);
  }

  #refresh(): void {
    this.#select().resume();
    void this.#reschedule().catch((error: unknown) => this.#once(error instanceof ToolError && error.code === MISSING_CODE ? MISSING_CODE : "schedule_failed", error));
  }

  /** Sygnał harmonogramu: ocena wszystkiego, co zaszło od poprzedniej oceny; poza sposobem okresowym i czuwaniem bez skutku. */
  tick(): boolean {
    if (this.#select() !== this.#periodic || this.modes().mode !== "watch") return false;
    this.#periodic.tick();
    return true;
  }

  /** Zdarzenia nieocenione i oceny przerwane poprzednim uruchomieniem wracają do sterownika; raz na sterownik. */
  #recover(): void {
    if (this.#recovered) return;
    this.#recovered = true;
    try {
      const events = this.#backlog.restore();
      const driver = this.#select();
      for (const event of events) driver.accept(event);
      if (this.store.read().assessments.some((item) => item.state === "running" && item.origin === "driver")) this.#closeInterrupted();
    } catch (error) {
      this.#report("recover_failed", error);
    }
  }

  #closeInterrupted(): void {
    const closing = this.store.updateAsync((state) => {
      for (const item of state.assessments) if (item.state === "running" && item.origin === "driver") Object.assign(item, { state: "failed", error: INTERRUPTED, ended_at: this.store.now() });
    });
    void closing.catch((error: unknown) => this.#report("recover_failed", error));
  }

  /** Rozpoczyna odbiór zdarzeń sesji głównej. */
  start(): void {
    if (this.#unsubscribe !== null) return;
    this.#stopped = false;
    this.#recover();
    this.#unsubscribe = this.#options.stream.subscribe((event) => this.#onEvent(event));
    this.#refresh();
  }

  /** Kończy odbiór zdarzeń i usuwa wpis harmonogramu; tury czekające na ocenę zostają w dzienniku zdarzeń do następnego uruchomienia. */
  stop(): Promise<void> {
    this.#stopped = true;
    this.#unsubscribe?.();
    this.#unsubscribe = null;
    for (const abandon of [...this.#retries]) abandon();
    return this.#keeper.apply(null).then(
      () => undefined,
      (error: unknown) => this.#report("schedule_failed", error),
    );
  }

  settled(): Promise<void> {
    return Promise.all([this.#base.settled(), this.#periodic.settled()]).then(() => undefined);
  }

  #report(kind: string, error: unknown): void {
    const message = messageOf(error);
    this.#options.audit({ event: "sub_assist_guard_error", assistant: this.#options.profile.id, kind, message: message.slice(0, 300) });
    void this.store.eventAsync("error", RULE_WORK, null, { code: kind, message }).catch(() => undefined);
  }

  /** Obsługa zdarzenia jest synchroniczna i nie zgłasza wyjątku do strumienia. */
  #onEvent(event: MainEvent): void {
    this.#lastSeq = event.seq;
    const kept = trimmed(event, this.#settings.eventChars);
    try {
      const modes = this.modes();
      if (modes.mode === "watch") this.#enforce(event, modes);
    } catch (error) {
      this.#report("event_failed", error);
    }
    this.#keep(kept);
    this.#select().accept(kept);
  }

  /** Zdarzenie trafia do dziennika zdarzeń nieocenionych; błąd zapisu nie wstrzymuje oceny. */
  #keep(event: MainEvent): void {
    try {
      this.#backlog.append(event);
      this.#faults.delete("backlog_failed");
    } catch (error) {
      this.#once("backlog_failed", error);
    }
  }

  /** To reguły deterministyczne: sprawdzane natychmiast na każdym zdarzeniu, bez modelu i niezależnie od sposobu uruchamiania ocen. */
  #enforce(event: MainEvent, modes: EffectiveModes): void {
    const active = this.#readAgreements();
    const agreements = guardOf(this.#options.profile).rules ? active : [];
    const meta = { origin: "rule" as const, turn: event.turn, event_seq: event.seq, assessment_id: null, work_id: RULE_WORK };
    const actuators = { control: this.#options.control, tools: this.#options.tools ?? null, signal: new AbortController().signal };
    const groups = checkRules(agreements, event, this.#memory, this.#settings.reportedKeep).map((violation) => {
      this.#note(violation, event);
      return plansOf(violation);
    });
    const extra = this.#options.rules === undefined ? [] : this.#options.rules(event, active, this.#scope);
    for (const plans of extra.length === 0 ? groups : [...groups, extra]) void this.#interventions.submit(plans, meta, modes.autonomy, actuators).catch((error: unknown) => this.#report("intervention_failed", error));
  }

  /** Zdarzenie okna o naruszeniu; jego błąd zapisu nie wstrzymuje interwencji. */
  #note(violation: Violation, event: MainEvent): void {
    const data = { agreement_id: violation.agreement.id, reason: violation.reason, event_seq: event.seq, turn: event.turn };
    void this.store.eventAsync("rule_violation", RULE_WORK, violation.agreement.id, data).catch((error: unknown) => this.#report("event_failed", error));
  }

  #claim(ticket: string | null): Assignment | null {
    if (ticket === null) {
      const assignment = this.#select().claim();
      if (assignment !== null) this.#backlog.mark(assignment.batch.events);
      return assignment;
    }
    const entry = this.#tickets.get(ticket);
    if (entry === undefined || entry.claimed) return null;
    entry.claimed = true;
    return entry.assignment;
  }

  /** Ocena z jednym ponowieniem; zakres oceniony przestaje czekać w dzienniku zdarzeń. */
  #evaluate(assignment: Assignment): Promise<void> {
    return this.#attempt(assignment)
      .catch((error: unknown) => this.#retry(assignment, error))
      .then(() => this.#backlog.mark(assignment.batch.events));
  }

  /** Ponowienie po odstępie odmierzanym zegarem rdzenia; nic na nie nie czeka. Po zakończeniu odbioru zakres zostaje w dzienniku zdarzeń do następnego uruchomienia. */
  #retry(assignment: Assignment, error: unknown): Promise<void> {
    const failure = error instanceof Error ? error : new Error(String(error));
    if (this.#stopped) return Promise.reject(failure);
    this.#report("assess_retry", messageOf(error) + spanText(assignment));
    return new Promise((resolve, reject) => {
      const abandon = (): void => {
        this.#retries.delete(abandon);
        cancel();
        reject(failure);
      };
      const again = (): void => {
        this.#retries.delete(abandon);
        this.#attempt(assignment).then(resolve, reject);
      };
      const cancel = this.#options.clock.setTimeout(again, this.#settings.retryDelayMs, { unref: true });
      this.#retries.add(abandon);
    });
  }

  /** Ocena nieudana także po ponowieniu: zakres nieocenionych zdarzeń trafia do Operatora. */
  #abandon(error: unknown, assignment: Assignment): void {
    if (this.#stopped) return;
    const span = spanText(assignment);
    this.#report("assess_failed", messageOf(error) + span);
    this.#escalate("Ocena modelu nie powiodła się także po ponowieniu (" + messageOf(error).slice(0, 300) + "). Zdarzenia sesji głównej pozostały bez oceny:" + span + ". Oceń je poleceniem assess albo przejrzyj samodzielnie.", assignment.turn);
    this.#backlog.mark(assignment.batch.events);
  }

  /** Zleca ocenę wywołaniem narzędzia w tle; obietnica spełnia się po `settle` albo po limicie czasu oceny. */
  #attempt(assignment: Assignment): Promise<void> {
    this.#issued += 1;
    const ticket = "ticket-" + this.#issued;
    return new Promise((resolve, reject) => {
      const cancel = this.#options.clock.setTimeout(() => finish(new Error("przekroczono czas oceny " + ticket)), this.#settings.assessTimeS * 1000, { unref: true });
      const finish = (error?: unknown): void => {
        if (!this.#tickets.delete(ticket)) return;
        cancel();
        if (error === undefined) resolve();
        else reject(error instanceof Error ? error : new Error(String(error)));
      };
      this.#tickets.set(ticket, { assignment, claimed: false, finish });
      const receipt = this.#options.launch({ action: "assess", ticket });
      if (!receipt.accepted) finish(new Error(receipt.text));
    });
  }
}

export { RULE_WORK, EVENT_LOCK_MS, INTERRUPTED, Guardian, plansOf, sessionAudit };
export type { GuardPort, ExtraRules, RuleScope, GuardianOptions };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
