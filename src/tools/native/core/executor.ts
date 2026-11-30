// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: executor (sektor narzędzi natywnych Danaco Code).
// Odpowiedzialność: moduł koordynuje wykonanie wywołań narzędzi natywnych. Przyjmuje wywołania,
//   kolejkuje je z uwzględnieniem priorytetów i limitów równoległości, uruchamia funkcje narzędzi w
//   przygotowanym kontekście, kształtuje i maskuje wyniki, doręcza zdarzenia przez kanał doręczeń,
//   prowadzi dziennik audytu i pomiary oraz obsługuje zadania odroczone, procesy usługowe i wiadomości
//   Operatora.
// Zależności: moduł `node:crypto` oraz moduły sektora: audyt, katalog, zegar, kontrakt, zadania
//   odroczone, definicje, doręczenia, strażnica ścieżek, maskowanie, pomiary, izolacja, procesy,
//   rejestr, wynik, pieczęć, usługi, ustawienia i zadania w tle.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { createHash } from "node:crypto";
import type { ExecutionTransport } from "../../../transport/transport.ts";
import { AuditLog } from "./audit.ts";
import { DEFINITION_PARAMETER, ToolCatalog } from "./catalog.ts";
import type { CatalogMeasure, LoadedDefinition, StartCatalog } from "./catalog.ts";
import { defer, systemClock } from "./clock.ts";
import type { Clock } from "./clock.ts";
import { ContextualService, ToolError, errorText, operatorRequired } from "./contract.ts";
import type {
  CallRole,
  DeferredRecord,
  DeliveryMode,
  NoticeRequest,
  PermissionDecision,
  PermissionRequest,
  ServiceProcessRecord,
  SignalRequest,
  SpawnOutcome,
  SpawnRequest,
  StopOutcome,
  ToolContext,
  ToolDefinition,
  ToolResult,
  WorkControl,
  WorkRecord,
  WorkState,
} from "./contract.ts";
import { DeferredManager } from "./deferred.ts";
import { DefinitionLoader } from "./definitions.ts";
import { statusText, timerText } from "./delivery.ts";
import type { DefinitionEvent, DeliveryChannel, DeliveryEvent, NoticeEvent, OperatorMessage, Receipt, ResultEvent } from "./delivery.ts";
import { Guard } from "./guard.ts";
import type { WorkspaceGate } from "./guard.ts";
import { mask, maskResult, maskValue } from "./mask.ts";
import { MetricsLog } from "./metrics.ts";
import type { MetricsSummary } from "./metrics.ts";
import { Isolation } from "./isolation.ts";
import { killTree, runProcess } from "./process.ts";
import { bindTarget, localTarget, remoteSpawn } from "./remote.ts";
import type { TargetBinding } from "./remote.ts";
import { validateCall } from "./registry.ts";
import type { ToolRegistry, WireTool } from "./registry.ts";
import { RESULTS_DIRECTORY, resolveLimit, shapeResult } from "./result.ts";
import { SEAL_AREA, sealAuthority } from "./seal.ts";
import type { SealAuthority, SealViolation } from "./seal.ts";
import { ServiceManager } from "./service.ts";
import { SessionStore } from "./session.ts";
import { readSettings, toolSetting } from "./settings.ts";
import type { CoreSettings, EnvSource } from "./settings.ts";
import { WorkRegistry, isFinished } from "./work.ts";
import type { StoredWork } from "./work.ts";

/** Typ dotyczy: opcje składania wykonawcy: rejestr narzędzi, środowisko, katalog bieżący, zegar, kanał doręczeń, uprawnienia, interfejsy usług oraz ustawienia izolacji i pul. */
interface ExecutorOptions {
  registry: ToolRegistry;
  env: EnvSource;
  cwd?: string;
  clock?: Clock;
  channel?: DeliveryChannel;
  permission?: (request: PermissionRequest) => Promise<PermissionDecision>;
  /** Pole dotyczy: wąskie interfejsy innych programów udostępniane narzędziom przez `context.service`. */
  services?: Record<string, unknown>;
  /** Znacznik zlecającego (instancji Code CLI); rozstrzyga, czyje zadania utracone są własne. */
  origin?: string;
  /** Ścieżki bezwzględne stanu Operatora przesłaniane procesom izolowanym; obszary `seal` i wyników Operatora są dołączane zawsze. */
  hidden?: readonly string[];
  /** `true` wyłącznie w procesie Code CLI: przejmuje pieczęć stanu Operatora sesji. */
  claimSeal?: boolean;
  /** Przydział do pul równoległości: klucz `Narzędzie` albo `Narzędzie.polecenie`, wartość to nazwa puli. */
  pools?: Record<string, string>;
  /** Pole dotyczy: wywołania sterujące wskazane przez integratora: `Narzędzie` albo `Narzędzie.polecenie`. */
  control?: readonly string[];
  /** Przestrzeń robocza sesji dla strażnicy ścieżek: adresy `alias:ścieżka` i tryb zapisu korzeni. */
  workspace?: (host: { session: SessionStore; env: EnvSource; cwd: string }) => WorkspaceGate;
  /** Pole dotyczy: katalog pluginów ze schematami i skillami; domyślnie `plugins` obok rdzenia. */
  plugins?: string;
  /** `true` włącza doręczanie definicji narzędzia przy pierwszym wywołaniu w sesji. */
  definitions?: boolean;
  /**
   * Cel wykonania narzędzi: transport albo funkcja zwracająca transport bieżącego celu sesji, odczytywana przy
   * każdym wywołaniu (przełączenie celu w trakcie sesji obejmuje kolejne wywołania). Pominięcie oznacza host
   * lokalny; dla celu zdalnego procesy i operacje plikowe narzędzi kierują się przez ten transport.
   */
  target?: ExecutionTransport | (() => ExecutionTransport);
}

/** Opcje wywołania podawane wyłącznie przez kod Code CLI; wejście narzędzia ich nie niesie. */
interface SubmitOptions {
  role?: CallRole;
  /** Narzędzie asystenta przy roli `assistant`; podaje je wyłącznie kod połączeń asystentów. */
  actor?: string;
  delivery?: DeliveryMode;
  /** Wartość `false` oznacza wywołanie spoza kontekstu agenta, bez doręczania definicji narzędzia. */
  definition?: boolean;
}

/** Fragment dotyczy: limity i progi zmieniane przez Operatora w trakcie sesji. */
/** Podzbiór ustawień rdzenia, które Operator może zmienić w czasie działania wykonawcy. */
type OperatorLimits = Partial<
  Pick<CoreSettings, "parallel" | "parallelPerTool" | "priorities" | "queueMax" | "timerThresholdMs" | "timerIntervalMs" | "resultLimit" | "resultLimitMax" | "poolLimit" | "pools" | "toolPools" | "serviceMax" | "deferredMax">
>;

type FinalState = Exclude<WorkState, "queued" | "running">;

interface Entry {
  record: StoredWork;
  tool: ToolDefinition;
  input: Record<string, unknown>;
  limit: number;
  controller: AbortController;
  acceptedAt: number;
  startedAt: number;
  spawned: number;
  notices: number;
  settled: boolean;
  /** Próg i okres timera nadane temu zadaniu; `null` oznacza bieżące ustawienie Operatora. */
  thresholdMs: number | null;
  intervalMs: number | null;
  cancelTimer: () => void;
}

interface Traits {
  control: boolean;
  pool: string;
  operator: boolean;
}

const NOTE_LIMIT = 200;
const NO_TIMER = (): void => undefined;
const DELIVERY_MODES: readonly DeliveryMode[] = ["all", "error", "none"];
const OPERATOR_SENDER = "Operator";

function inputDigest(input: unknown): string {
  return createHash("sha256").update(JSON.stringify(input) ?? "", "utf8").digest("hex").slice(0, 16);
}

/** Stała dotyczy: najdłuższa nazwa narzędzia powtarzana w potwierdzeniu odrzucenia. */
const NAME_LIMIT = 80;
/** Obszar sesji z wynikami wywołań z rolą Operatora; agent nie odczytuje go narzędziami. */
const OPERATOR_RESULTS_DIRECTORY = "operator-results";
/** Stała dotyczy: nadawca zdarzeń eskalacji pieczęci stanu Operatora. */
const SEAL_SENDER = "Seal";
const REJECTIONS_FILE = RESULTS_DIRECTORY + "/rejected";

function clip(text: string, limit: number): string {
  return text.length <= limit ? text : text.slice(0, Math.max(0, limit - 1)) + "…";
}

/** Sygnał TERM do grup zadania innego gospodarza i do procesów zadania, które opuściły te grupy. */
function killGroups(pids: number[], token: string): void {
  for (const pid of pids) killTree(pid, "SIGTERM", token);
}

/** Czy wejście jest prośbą o definicję narzędzia bez wykonania: jedyne pole `definition` o wartości `true`. */
function asksDefinition(input: unknown): boolean {
  if (typeof input !== "object" || input === null || Array.isArray(input)) return false;
  const keys = Object.keys(input);
  return keys.length === 1 && keys[0] === DEFINITION_PARAMETER && (input as Record<string, unknown>)[DEFINITION_PARAMETER] === true;
}

function requireMode(mode: DeliveryMode): DeliveryMode {
  if (!DELIVERY_MODES.includes(mode)) throw new ToolError("invalid_argument", "delivery: dozwolone: " + DELIVERY_MODES.join(", "));
  return mode;
}

/** Funkcja dotyczy: klucze wyszukiwania ustawień wywołania: najpierw polecenie, potem całe narzędzie. */
function callKeys(tool: string, command: string | null, separator: string): string[] {
  return command === null ? [tool] : [tool + separator + command, tool];
}

function lostText(record: StoredWork, own: boolean): string {
  const head = "ERR lost: zadanie " + record.id + " (" + record.tool + ") utracone po zakończeniu procesu, który je prowadził";
  if (own) return head + ".";
  const who = record.origin === "" ? "zlecający nieustalony" : "zlecający " + record.origin;
  return head + " (PID " + record.host + "); zadanie obce, nie zlecił go odbiorca tego zdarzenia: " + who + ".";
}

/**
 * Klasa dotyczy: wykonawca w tle: jedyna droga wywołania narzędzia. `submit` zwraca potwierdzenie natychmiast,
 * praca biegnie w tle, a wynik trafia do agenta zdarzeniem kanału doręczeń. Interfejs nie zawiera
 * oczekiwania na zadanie.
 */
class Executor {
  readonly settings: CoreSettings;
  readonly session: SessionStore;
  readonly origin: string;
  /** Pole dotyczy: pieczęć integralności stanu Operatora sesji. */
  readonly seal: SealAuthority;
  /** Pole dotyczy: izolacja procesów potomnych od katalogów stanu Operatora. */
  readonly isolation: Isolation;
  readonly #options: ExecutorOptions;
  readonly #clock: Clock;
  readonly #cwd: string;
  readonly #audit: AuditLog;
  readonly #metrics: MetricsLog;
  readonly #works: WorkRegistry;
  readonly #services: ServiceManager;
  readonly #deferred: DeferredManager;
  readonly #catalog: ToolCatalog;
  readonly #definitions: DefinitionLoader;
  readonly #signalListeners = new Set<(name: string) => void>();
  readonly #running = new Map<string, Entry>();
  readonly #queue: Entry[] = [];
  readonly #pending: DeliveryEvent[] = [];
  readonly #idle: Array<() => void> = [];
  #channel: DeliveryChannel | null;
  #rejections = 0;
  #escalations = 0;
  #closed = false;
  #sealOff: () => void = () => undefined;

  constructor(options: ExecutorOptions) {
    this.#options = options;
    this.#clock = options.clock ?? systemClock;
    this.#cwd = options.cwd ?? process.cwd();
    this.settings = readSettings(options.env);
    this.origin = (options.origin ?? options.env["DANACO_TOOLS_CORE_ORIGIN"] ?? "").trim();
    this.session = new SessionStore(options.env);
    this.session.area(RESULTS_DIRECTORY);
    this.session.area(OPERATOR_RESULTS_DIRECTORY);
    this.#audit = new AuditLog(this.session, this.#clock, this.settings);
    this.seal = sealAuthority(this.session, { clock: this.#clock, claim: options.claimSeal === true });
    const hidden = [this.session.path(SEAL_AREA), this.session.path(OPERATOR_RESULTS_DIRECTORY), ...(options.hidden ?? [])];
    this.isolation = new Isolation({ env: options.env, hidden: () => hidden, probeDirectory: this.session.path(SEAL_AREA) });
    this.#metrics = new MetricsLog(this.session);
    this.#works = new WorkRegistry(this.session, this.#clock);
    this.#channel = options.channel ?? null;
    const audit = (event: Record<string, unknown>): void => this.#audit.append(event);
    this.#services = new ServiceManager({ store: this.session, clock: this.#clock, env: options.env, cwd: this.#cwd, graceMs: this.settings.stopGraceMs, max: () => this.settings.serviceMax, audit, wrap: (argv) => this.isolation.wrap(argv) });
    this.#deferred = new DeferredManager({
      store: this.session,
      clock: this.#clock,
      limits: () => ({ max: this.settings.deferredMax, minIntervalMs: this.settings.deferredMinIntervalMs }),
      audit,
      check: (tool, input) => this.#checkCall(tool, input, {}),
      submit: (tool, input, delivery) => this.submit(tool, input, { delivery, definition: false }),
      signal: (name) => this.#signalListeners.forEach((listener) => listener(name)),
    });
    this.#catalog = new ToolCatalog(options.registry, options.plugins);
    this.#definitions = new DefinitionLoader({
      catalog: this.#catalog,
      session: this.session,
      clock: this.#clock,
      origin: this.origin,
      limits: () => ({ total: this.settings.definitionLimit, skill: this.settings.definitionSkillLimit }),
      audit,
    });
    for (const lost of this.#works.recoverLost()) this.#reportLost(lost);
    this.#services.recover();
    this.#deferred.recover();
    this.#sealOff = this.seal.onViolation((violation) => this.#sealEvent(violation));
  }

  /**
   * Przyjmuje wywołanie i wraca natychmiast; wynik nadejdzie zdarzeniem `result` o tym samym `id`.
   * Opcje (rola Operatora, doręczanie) podaje wyłącznie kod Code CLI.
   */
  submit(name: string, input: unknown, options: SubmitOptions = {}): Receipt {
    // Odmowa po zamknięciu omija dziennik audytu i metryki: zapis odtworzyłby usunięty katalog sesji.
    if (this.#closed) return this.#rejection(name, new ToolError("session_closed", "Sesja narzędzi jest zamknięta; wywołanie nie zostało przyjęte."));
    if (this.#known(name, options) && asksDefinition(input)) return this.#definitionReceipt(name);
    try {
      const { tool, command, traits } = this.#checkCall(name, input, options);
      const immediate = traits.control || this.#hasCapacity(tool.name, traits.pool);
      if (!immediate && this.#queue.length >= this.settings.queueMax) throw new ToolError("queue_full", "Kolejka zadań w tle jest pełna (" + this.settings.queueMax + ").");
      const entry = this.#accept(tool, command, input as Record<string, unknown>, traits, options);
      const definition = this.#firstCall(entry, options);
      if (immediate) this.#launch(entry);
      else this.#queue.push(entry);
      const position = immediate ? "" : " (kolejka: " + this.#queue.length + ")";
      return { accepted: true, id: entry.record.id, tool: name, command, state: entry.record.state as "queued" | "running", text: entry.record.id + position, ...definition };
    } catch (failure) {
      const error = failure instanceof ToolError ? failure : new ToolError("internal", failure instanceof Error ? failure.message : String(failure));
      this.#metrics.rejected();
      this.#audit.append({ event: "reject", tool: name, code: error.code, input: inputDigest(input) });
      const explain = error.code === "invalid_argument" && this.#known(name, options);
      return this.#rejection(name, error, explain ? this.#send(name, { reason: "invalid_arguments", problems: error.message, skill: !this.#definitions.isLoaded(name) }) : null);
    }
  }

  /** Czy wywołanie zarejestrowanego narzędzia należy do kontekstu agenta, któremu doręcza się definicje. */
  #known(name: string, options: SubmitOptions): boolean {
    const enabled = this.#options.definitions === true && this.settings.definitionDelivery;
    return enabled && options.definition !== false && options.role !== "operator" && this.#options.registry.get(name) !== undefined;
  }

  /** Metoda dotyczy: pierwsze wywołanie narzędzia w sesji: definicja doręczana przed wynikiem. */
  #firstCall(entry: Entry, options: SubmitOptions): { definitionPath?: string } {
    const { tool, id, command } = entry.record;
    if (!this.#known(tool, options) || this.#definitions.isLoaded(tool)) return {};
    return { definitionPath: this.#send(tool, { reason: "first_call", id, command }) };
  }

  /** Składa zdarzenie `definition` i doręcza je po zwrocie potwierdzenia; zwraca plik pełnej definicji. */
  #send(name: string, request: Parameters<DefinitionLoader["event"]>[1]): string {
    const event = this.#definitions.event(name, request);
    defer(() => this.#deliver(event));
    return event.definitionPath;
  }

  #definitionReceipt(name: string): Receipt {
    const event = this.describe(name);
    return { accepted: true, id: event.id, tool: name, command: null, state: "running", text: event.id + " (definicja narzędzia " + name + ", bez wykonania)", definitionPath: event.definitionPath };
  }

  /** Metoda dotyczy: wykaz startowy sesji: nazwy i opisy krótkie narzędzi według pluginu, bez parametrów. */
  catalog(): StartCatalog {
    return this.#catalog.catalog();
  }

  /** Metoda dotyczy: pełny schemat i skill narzędzia z plików pluginu, bez doręczania. */
  load(name: string): LoadedDefinition {
    return this.#catalog.load(name);
  }

  /** Zwraca pomiar rozmiaru wykazu startowego wobec sumy pełnych definicji narzędzi. */
  catalogMeasure(): CatalogMeasure {
    return this.#catalog.measure();
  }

  /** Doręcza definicję narzędzia bez jego wykonania; nieznane narzędzie zgłasza `unknown_tool`. */
  describe(name: string): DefinitionEvent {
    const event = this.#definitions.event(name, { reason: "explicit" });
    defer(() => this.#deliver(event));
    return event;
  }

  /** Narzędzia, których definicję doręczono w obrębie bieżącej sesji. */
  definitions(): string[] {
    return this.#definitions.loaded();
  }

  /** Kompakcja kontekstu: zeruje stan załadowania i od razu doręcza definicje wskazanych narzędzi. */
  compacted(redeliver: readonly string[] = []): string[] {
    const { reset, events } = this.#definitions.compacted(redeliver.filter((name) => this.#options.registry.get(name) !== undefined));
    for (const event of events) defer(() => this.#deliver(event));
    return reset;
  }

  /** Potwierdzenie odrzucenia w granicach limitu znaków; pełna treść ponad limit trafia do katalogu sesji. */
  #rejection(name: string, error: ToolError, definitionPath: string | null = null): Receipt {
    const limit = this.settings.resultLimit;
    const full = errorText(error);
    const tool = clip(String(name), NAME_LIMIT);
    let text = full;
    if (full.length > limit) {
      this.#rejections += 1;
      let path = "";
      try {
        path = this.session.write(REJECTIONS_FILE + "-" + this.#rejections + ".txt", full);
      } catch {
        path = "";
      }
      text = shapeResult(full, limit, path, "head").text;
    }
    const receipt: Receipt = { accepted: false, id: null, tool, command: null, state: "rejected", text, error: { code: error.code, message: clip(error.message, limit), hint: clip(error.hint, limit) } };
    if (definitionPath === null) return receipt;
    return { ...receipt, text: text + "\nSchemat narzędzia doręczono zdarzeniem definition; pełna definicja: " + definitionPath, definitionPath };
  }

  /** Zatrzymuje zadanie: oczekujące od razu, działające sygnałem anulowania z wymuszeniem po karencji. */
  /**
   * Zatrzymuje zadanie w tle: usuwa je z kolejki albo przerywa działający proces, a po karencji wymusza zakończenie.
   *
   * @param id Identyfikator zadania w tle.
   * @param reason Powód zatrzymania zapisywany w dzienniku i wyniku.
   * @returns Wynik żądania zatrzymania: odnalezienie zadania, rozpoczęcie zatrzymywania oraz stan.
   */
  stop(id: string, reason = "zatrzymane na żądanie"): StopOutcome {
    const queued = this.#queue.findIndex((entry) => entry.record.id === id);
    if (queued >= 0) {
      const [entry] = this.#queue.splice(queued, 1);
      if (entry !== undefined) this.#finish(entry, { text: "Zatrzymano przed uruchomieniem: " + reason + "." }, "stopped");
      return { id, found: true, stopping: true, state: "stopped" };
    }
    const entry = this.#running.get(id);
    if (entry !== undefined) {
      this.#audit.append({ event: "stop", work: id, reason });
      entry.controller.abort(new ToolError("stopped", reason));
      this.#clock.setTimeout(() => this.#finish(entry, { text: "Zatrzymano: " + reason + "." }, "stopped"), this.settings.stopGraceMs * 2 + 250, { unref: true });
      return { id, found: true, stopping: true, state: "running" };
    }
    return this.#stopForeign(id);
  }

  /** Podłącza kanał doręczeń i wydaje do niego zdarzenia nagromadzone przed podłączeniem. */
  attach(channel: DeliveryChannel): void {
    this.#channel = channel;
    for (const event of this.#pending.splice(0)) this.#deliver(event);
  }

  /** Zmiana limitów przez Operatora; obowiązuje od następnego rozdziału kolejki. */
  configure(limits: OperatorLimits): void {
    Object.assign(this.settings, limits);
    this.#audit.append({ event: "configure", keys: Object.keys(limits) });
    this.#pump();
  }

  /** Metoda dotyczy: zmiana priorytetu zadania oczekującego przez Operatora. */
  prioritize(id: string, priority: number): boolean {
    const entry = this.#queue.find((item) => item.record.id === id);
    if (entry === undefined) return false;
    entry.record.priority = priority;
    this.#works.save(entry.record);
    return true;
  }

  /** Metoda dotyczy: wiadomość asystenta bocznego dla agenta jako zdarzenie `assistant`; nigdy jako wiadomość Operatora. */
  assistantMessage(message: OperatorMessage & { actor: string }): void {
    this.#audit.append({ event: "assistant_message", id: message.id, actor: message.actor, chars: message.text.length });
    const event: DeliveryEvent = { type: "assistant", actor: message.actor, id: message.id, tool: message.tool ?? message.actor, command: message.command ?? null, at: this.#clock.now(), text: message.text, chars: message.text.length, messagePath: message.messagePath ?? "" };
    if (message.data !== undefined) event.data = message.data;
    this.#deliver(event);
  }

  /** Metoda dotyczy: zdarzenie pieczęci: wpis dziennika audytu, a naruszenie także jako eskalacja roli Operatora w kanale doręczeń. */
  #sealEvent(violation: SealViolation): void {
    this.#audit.append({ event: violation.escalate ? "seal_violation" : "seal_adopted", file: violation.file, reason: violation.reason, restored: violation.restored, rejected: violation.rejectedPath });
    if (!violation.escalate) return;
    this.#escalations += 1;
    const data = { kind: "seal_violation", file: violation.file, path: violation.path, reason: violation.reason, restored: violation.restored, rejected_path: violation.rejectedPath };
    this.#deliver({ type: "escalation", role: "operator", id: "escalation-" + this.#escalations, tool: SEAL_SENDER, command: null, at: violation.at, topic: "seal_violation", text: violation.text, chars: violation.text.length, data });
  }

  /** Metoda dotyczy: wiadomość Operatora dla agenta jako zdarzenie `operator`; treść bez limitu znaków i bez maskowania. */
  operatorMessage(message: OperatorMessage): void {
    this.#audit.append({ event: "operator_message", id: message.id, chars: message.text.length });
    const event: DeliveryEvent = {
      type: "operator",
      id: message.id,
      tool: message.tool ?? OPERATOR_SENDER,
      command: message.command ?? null,
      at: this.#clock.now(),
      text: message.text,
      chars: message.text.length,
      messagePath: message.messagePath ?? "",
    };
    if (message.data !== undefined) event.data = message.data;
    this.#deliver(event);
  }

  /** Zwraca rekordy wszystkich zadań w tle sesji. */
  works(): WorkRecord[] {
    return this.#works.list();
  }

  /** Zwraca rekord zadania w tle o podanym identyfikatorze albo `undefined`, gdy zadanie nie istnieje. */
  work(id: string): WorkRecord | undefined {
    return this.#works.get(id);
  }

  /** Usuwa z pamięci rekord zadania zakończonego po usunięciu jego pliku stanu przez narzędzie porządkujące. */
  forget(id: string): boolean {
    return this.#works.forget(id);
  }

  /** Metoda dotyczy: procesy usługowe sesji. */
  services(): ServiceProcessRecord[] {
    return this.#services.list();
  }

  /** Zatrzymuje proces usługowy o podanej nazwie; zwraca `false`, gdy proces nie działa. */
  stopService(name: string, reason?: string): boolean {
    return this.#services.stop(name, reason);
  }

  /** Metoda dotyczy: zadania odroczone i okresowe sesji. */
  deferred(): DeferredRecord[] {
    return this.#deferred.list();
  }

  /** Anuluje zadanie odroczone o podanej nazwie; zwraca `false`, gdy zadanie nie istnieje. */
  cancelDeferred(name: string): boolean {
    return this.#deferred.cancel(name);
  }

  /** Sygnał okresowy Code CLI na zegarze rdzenia: uruchomienie zgłasza nazwę odbiorcom `onSignal`, bez wywołania narzędzia. */
  setSignal(request: SignalRequest): DeferredRecord {
    return this.#deferred.signal(request);
  }

  /** Odbiorca sygnałów okresowych; zwraca funkcję odłączającą. */
  onSignal(listener: (name: string) => void): () => void {
    this.#signalListeners.add(listener);
    return () => void this.#signalListeners.delete(listener);
  }

  /** Zwraca podsumowanie pomiarów wywołań sesji. */
  metrics(): MetricsSummary {
    return this.#metrics.summary();
  }

  /** Zwraca definicje zarejestrowanych narzędzi w postaci przekazywanej w żądaniu interfejsu programowego. */
  tools(): WireTool[] {
    return this.#options.registry.wire(this.settings.resultLimit);
  }

  /** Zwraca bezwzględną ścieżkę pliku dziennika audytu sesji. */
  get auditPath(): string {
    return this.#audit.path;
  }

  /** Zwraca bezwzględną ścieżkę pliku dziennika pomiarów sesji. */
  get metricsPath(): string {
    return this.#metrics.path;
  }

  /**
   * Zamknięcie przez Code CLI: zatrzymuje odliczania, zadania i procesy usługowe; obietnica spełnia
   * się po ich rozliczeniu. Od tej chwili `submit` odrzuca wywołania kodem `session_closed`.
   */
  shutdown(reason = "zamknięcie sesji"): Promise<void> {
    this.#closed = true;
    this.#deferred.close();
    for (const entry of [...this.#queue, ...this.#running.values()]) this.stop(entry.record.id, reason);
    const settled = this.#running.size === 0 ? Promise.resolve() : new Promise<void>((resolve) => this.#idle.push(resolve));
    return settled
      .then(() => this.#services.shutdown(reason))
      .then(() => {
        this.#sealOff();
        this.seal.release();
      });
  }

  /** Sprawdza wywołanie bez jego przyjęcia: narzędzie, schemat, rola; zwraca cechy wywołania. */
  #checkCall(name: string, input: unknown, options: SubmitOptions): { tool: ToolDefinition; command: string | null; traits: Traits } {
    const tool = this.#options.registry.get(name);
    if (tool === undefined) throw new ToolError("unknown_tool", "Narzędzie " + clip(String(name), NAME_LIMIT) + " nie jest zarejestrowane.");
    const call = validateCall(tool, input, this.settings.resultLimit);
    if (options.delivery !== undefined) requireMode(options.delivery);
    const traits = this.#traits(tool, call.command);
    if (traits.operator && options.role !== "operator") throw operatorRequired(tool.name, call.command);
    return { tool, command: call.command, traits };
  }

  #traits(tool: ToolDefinition, command: string | null): Traits {
    const info = command === null ? undefined : tool.commands?.entries[command];
    const listed = callKeys(tool.name, command, ".").some((key) => this.#options.control?.includes(key) === true);
    return {
      control: listed || (info?.control ?? tool.control ?? false),
      pool: this.#poolOf(tool, command, info?.pool),
      operator: info?.operator ?? tool.operator ?? false,
    };
  }

  /** Metoda dotyczy: pula wywołania: ustawienie Operatora, przydział integratora, znacznik polecenia, znacznik narzędzia. */
  #poolOf(tool: ToolDefinition, command: string | null, commandPool: string | undefined): string {
    for (const key of callKeys(tool.name, command, "_")) {
      const assigned = this.settings.toolPools[key.toUpperCase()];
      if (assigned !== undefined) return assigned;
    }
    for (const key of callKeys(tool.name, command, ".")) {
      const assigned = this.#options.pools?.[key];
      if (assigned !== undefined) return assigned;
    }
    return commandPool ?? tool.pool ?? "";
  }

  #accept(tool: ToolDefinition, command: string | null, input: Record<string, unknown>, traits: Traits, options: SubmitOptions): Entry {
    const priority = toolSetting(this.settings.priorities, tool.name, 0);
    const record = this.#works.create(tool.name, command, priority, inputDigest(input), {
      origin: this.origin,
      role: options.role ?? null,
      actor: options.role === "assistant" ? (options.actor ?? "") : "",
      pool: traits.pool,
      control: traits.control,
      delivery: options.delivery ?? "all",
    });
    const entry: Entry = {
      record,
      tool,
      input,
      limit: resolveLimit(tool, input, this.settings),
      controller: new AbortController(),
      acceptedAt: this.#clock.monotonicNow(),
      startedAt: 0,
      spawned: 0,
      notices: 0,
      settled: false,
      thresholdMs: null,
      intervalMs: null,
      cancelTimer: NO_TIMER,
    };
    entry.cancelTimer = this.#clock.setTimeout(() => this.#onThreshold(entry), this.settings.timerThresholdMs, { unref: true });
    this.#audit.append({ event: "accept", work: record.id, tool: tool.name, command, input: record.inputHash, ...(record.role === null ? {} : { role: record.role }) });
    return entry;
  }

  /** Wolne miejsce w puli wywołania (pusta nazwa to limit wspólny) i w limicie narzędzia. */
  #hasCapacity(toolName: string, pool: string): boolean {
    const counted = [...this.#running.values()].filter((entry) => !entry.record.control);
    const limit = pool === "" ? this.settings.parallel : toolSetting(this.settings.pools, pool, this.settings.poolLimit);
    if (counted.filter((entry) => entry.record.pool === pool).length >= limit) return false;
    const perTool = toolSetting(this.settings.parallelPerTool, toolName, Number.POSITIVE_INFINITY);
    return counted.filter((entry) => entry.tool.name === toolName).length < perTool;
  }

  #launch(entry: Entry): void {
    entry.record.state = "running";
    entry.record.startedAt = this.#clock.now();
    entry.startedAt = this.#clock.monotonicNow();
    this.#running.set(entry.record.id, entry);
    this.#works.save(entry.record);
    defer(() => this.#run(entry));
  }

  #run(entry: Entry): void {
    if (entry.settled) return;
    if (entry.controller.signal.aborted) {
      this.#finish(entry, { text: "Zatrzymano przed uruchomieniem." }, "stopped");
      return;
    }
    Promise.resolve()
      .then(() => this.#binding(entry))
      .then((binding) => entry.tool.run(entry.input, this.#context(entry, binding)))
      .then(
        (result) => this.#finish(entry, result, entry.controller.signal.aborted ? "stopped" : result.isError === true ? "error" : "done"),
        (failure: unknown) => this.#finish(entry, { text: errorText(failure), isError: true }, entry.controller.signal.aborted ? "stopped" : "error"),
      );
  }

  /** Rozdziela wolne miejsca zadaniom oczekującym: najpierw wyższy priorytet, potem kolejność przyjęcia. */
  #pump(): void {
    const ordered = [...this.#queue].sort((left, right) => right.record.priority - left.record.priority || left.acceptedAt - right.acceptedAt);
    for (const entry of ordered) {
      if (!this.#hasCapacity(entry.tool.name, entry.record.pool)) continue;
      this.#queue.splice(this.#queue.indexOf(entry), 1);
      this.#launch(entry);
    }
    if (this.#running.size === 0) for (const wake of this.#idle.splice(0)) wake();
  }

  #finish(entry: Entry, result: ToolResult, state: FinalState): void {
    if (entry.settled) return;
    entry.settled = true;
    entry.cancelTimer();
    this.#running.delete(entry.record.id);
    const { record } = entry;
    if (result.exitCode !== undefined) record.exitCode = result.exitCode;
    if (result.signal !== undefined) record.signal = result.signal;
    const now = this.#clock.monotonicNow();
    const event = this.#resultEvent(entry, result, state, now - entry.acceptedAt);
    const delivered = result.silent !== true && (record.delivery === "all" || (record.delivery === "error" && state !== "done"));
    Object.assign(record, { state, endedAt: this.#clock.now(), resultPath: event.resultPath, chars: event.chars, delivered });
    this.#works.save(record);
    const runMs = entry.startedAt === 0 ? 0 : now - entry.startedAt;
    const metric = { id: event.id, tool: event.tool, command: event.command, state, at: event.at, queuedMs: event.durationMs - runMs, runMs, totalMs: event.durationMs };
    this.#metrics.record({ ...metric, chars: event.chars, delivered: delivered ? event.text.length : 0, omitted: event.omitted });
    this.#audit.append({ event: "finish", work: event.id, tool: event.tool, state, ms: Math.round(event.durationMs), chars: event.chars, omitted: event.omitted, ...(delivered ? {} : { silent: true }) });
    if (delivered) this.#deliver(event);
    this.#pump();
  }

  #resultEvent(entry: Entry, result: ToolResult, state: FinalState, durationMs: number): ResultEvent {
    const { record, tool } = entry;
    const masking = this.#masking(tool);
    const full = masking ? maskResult(result.text, this.settings)[0] : result.text;
    const relative = this.#resultsOf(record) + "/" + record.id + ".txt";
    let resultPath = "";
    let saved = "";
    try {
      resultPath = this.session.write(relative, full);
    } catch (failure) {
      saved = "\n" + errorText(failure);
    }
    const shaped = shapeResult(full, entry.limit, resultPath, result.keep ?? tool.keep ?? "head");
    const event: ResultEvent = {
      type: "result",
      id: record.id,
      tool: tool.name,
      command: record.command,
      at: this.#clock.now(),
      text: shaped.text + saved,
      state,
      isError: state !== "done",
      chars: shaped.chars,
      omitted: shaped.omitted,
      resultPath,
      durationMs,
    };
    if (result.data !== undefined) event.data = masking ? maskValue(result.data, [], this.settings) : result.data;
    if (result.view !== undefined) event.view = result.view;
    if (record.exitCode !== null || record.signal !== null) Object.assign(event, { exitCode: record.exitCode, signal: record.signal });
    return event;
  }

  #masking(tool: ToolDefinition): boolean {
    return this.settings.maskResults && tool.masking !== false;
  }

  /** Transport bieżącego celu sesji; funkcja celu jest odczytywana przy każdym wywołaniu. */
  transport(): ExecutionTransport {
    const target = this.#options.target;
    if (target === undefined) return localTarget();
    return typeof target === "function" ? target() : target;
  }

  /** Wiąże wywołanie z celem: lokalnie od razu, na celu zdalnym po ustaleniu katalogu roboczego i domowego celu. */
  #binding(entry: Entry): TargetBinding | Promise<TargetBinding> {
    const transport = this.transport();
    if (transport.kind === "local") return { transport, remote: false, cwd: this.#cwd, home: "", label: "local" };
    return bindTarget(transport, this.#cwd, { clock: this.#clock, settings: this.settings }).then((binding) => {
      this.#audit.append({ event: "target", tool: entry.tool.name, work: entry.record.id, target: binding.label });
      return binding;
    });
  }

  #context(entry: Entry, binding: TargetBinding): ToolContext {
    const { record, tool } = entry;
    const by = { tool: tool.name, work: record.id };
    const audit = (event: Record<string, unknown>): void => this.#audit.append({ ...event, ...by });
    const cwd = binding.cwd;
    const context: ToolContext = {
      env: this.#options.env,
      clock: this.#clock,
      signal: entry.controller.signal,
      cwd,
      settings: this.settings,
      session: this.session,
      call: { id: record.id, tool: tool.name, command: record.command, role: record.role, actor: record.actor },
      guard: new Guard({ env: this.#options.env, cwd, settings: this.settings, tool: tool.name, audit, workspace: binding.remote ? null : (this.#options.workspace?.({ session: this.session, env: this.#options.env, cwd }) ?? null), remote: binding.remote ? { home: binding.home } : null }),
      work: this.#control(),
      processes: this.#services.view(by),
      deferred: this.#deferred.view(by),
      delivery: (mode) => this.#setDelivery(entry, mode),
      timer: (change) => this.#retime(entry, change),
      notify: (notice) => this.#notice(entry, notice),
      emit: (note) => this.#note(entry, note),
      permission: (request) => this.#permission(request),
      audit,
      spawn: (request) => this.#spawn(entry, request, binding),
      transport: binding.transport,
      isolation: () => this.isolation.ready(),
      service: <T>(name: string): T => this.#service<T>(context, name),
    };
    return context;
  }

  #note(entry: Entry, note: string): void {
    const visible = this.#masking(entry.tool) ? mask(note, this.settings) : note;
    entry.record.note = visible.slice(0, NOTE_LIMIT);
  }

  /**
   * Metoda dotyczy: kontrola uprawnień integratora. Bez niej zwykłe skutki uboczne przechodzą, a cel zastrzeżony dla Operatora
   * (`operator:…`) jest odrzucany: wywołanie bez roli Operatora nie może samo przyznać sobie sterowania Operatora.
   */
  #permission(request: PermissionRequest): Promise<PermissionDecision> {
    const ask = this.#options.permission;
    if (ask !== undefined) return ask(request);
    const reserved = typeof request.target === "string" && request.target.startsWith("operator:");
    return Promise.resolve<PermissionDecision>(reserved ? { behavior: "deny", reason: "polecenie Operatora wymaga roli Operatora albo kontroli uprawnień" } : { behavior: "allow" });
  }

  /** Obszar wyników zadania: wywołanie z rolą Operatora zapisuje wynik poza obszarem czytanym przez agenta. */
  #resultsOf(record: StoredWork): string {
    return record.role === "operator" ? OPERATOR_RESULTS_DIRECTORY : RESULTS_DIRECTORY;
  }

  #spawn(entry: Entry, request: SpawnRequest, binding: TargetBinding): Promise<SpawnOutcome> {
    const { record } = entry;
    entry.spawned += 1;
    if (binding.remote) {
      const onExit = (exitCode: number | null, signal: string | null): void => {
        Object.assign(record, { exitCode, signal });
      };
      return remoteSpawn(binding.transport, request, { store: this.session, clock: this.#clock, signal: entry.controller.signal, workId: record.id, sequence: entry.spawned, cwd: binding.cwd, settings: this.settings, onExit });
    }
    const onPid = (pid: number): void => {
      record.pids.push(pid);
      this.#works.save(record);
    };
    const onExit = (exitCode: number | null, signal: string | null): void => {
      Object.assign(record, { exitCode, signal });
    };
    if (request.isolate === true) return this.isolation.ready().then((status) => this.#isolated(entry, request, status.state === "available", { onPid, onExit }));
    return runProcess(request, { store: this.session, clock: this.#clock, signal: entry.controller.signal, workId: record.id, env: this.#options.env, cwd: this.#cwd, graceMs: this.settings.stopGraceMs, sequence: entry.spawned, onPid, onExit });
  }

  /** Proces w izolacji od katalogów stanu Operatora; bez działającej izolacji polecenie rusza bez zmian. */
  #isolated(entry: Entry, request: SpawnRequest, isolated: boolean, hooks: { onPid(pid: number): void; onExit(exitCode: number | null, signal: string | null): void }): Promise<SpawnOutcome> {
    const wrapped = isolated ? { ...request, argv: this.isolation.wrap(request.argv) } : request;
    const host = { store: this.session, clock: this.#clock, signal: entry.controller.signal, workId: entry.record.id, env: this.#options.env, cwd: this.#cwd, graceMs: this.settings.stopGraceMs, sequence: entry.spawned, ...hooks };
    return runProcess(wrapped, host).then((outcome) => ({ ...outcome, isolated }));
  }

  #service<T>(context: ToolContext, name: string): T {
    const found = this.#options.services?.[name];
    if (found === undefined) throw new ToolError("service_missing", "Interfejs " + name + " nie został podłączony.");
    return (found instanceof ContextualService ? found.bind(context) : found) as T;
  }

  #setDelivery(entry: Entry, mode: DeliveryMode): void {
    entry.record.delivery = requireMode(mode);
    if (!entry.settled) this.#works.save(entry.record);
  }

  /** Zmienia próg i okres timera jednego zadania; odliczanie biegnie od chwili przyjęcia zadania. */
  #retime(entry: Entry, change: { thresholdMs?: number; intervalMs?: number }): void {
    for (const value of [change.thresholdMs, change.intervalMs])
      if (value !== undefined && !(Number.isInteger(value) && value >= 1)) throw new ToolError("invalid_argument", "timer: wymagana liczba całkowita ms, najmniej 1");
    entry.thresholdMs = change.thresholdMs ?? entry.thresholdMs;
    entry.intervalMs = change.intervalMs ?? entry.intervalMs;
    if (entry.settled) return;
    entry.cancelTimer();
    if (entry.record.timer) {
      entry.cancelTimer = this.#clock.setTimeout(() => this.#onInterval(entry), this.#intervalOf(entry), { unref: true });
      return;
    }
    const left = Math.max(0, (entry.thresholdMs ?? this.settings.timerThresholdMs) - (this.#clock.monotonicNow() - entry.acceptedAt));
    entry.cancelTimer = this.#clock.setTimeout(() => this.#onThreshold(entry), left, { unref: true });
  }

  /** Zdarzenie `notice` narzędzia: treść zamaskowana, ucięta do limitu wywołania; pełna trafia do pliku sesji. */
  #notice(entry: Entry, notice: NoticeRequest): void {
    const { record, tool } = entry;
    const masking = this.#masking(tool);
    const full = masking ? maskResult(notice.text, this.settings)[0] : notice.text;
    entry.notices += 1;
    let noticePath = "";
    if (full.length > entry.limit) noticePath = this.session.write(this.#resultsOf(record) + "/" + record.id + ".notice-" + entry.notices + ".txt", full);
    const shaped = shapeResult(full, entry.limit, noticePath);
    const event: NoticeEvent = { type: "notice", id: record.id, tool: tool.name, command: record.command, at: this.#clock.now(), text: shaped.text, topic: notice.topic ?? "", chars: shaped.chars, omitted: shaped.omitted, noticePath };
    if (notice.data !== undefined) event.data = masking ? maskValue(notice.data, [], this.settings) : notice.data;
    this.#audit.append({ event: "notice", work: record.id, tool: tool.name, topic: event.topic, chars: event.chars });
    this.#deliver(event);
  }

  #intervalOf(entry: Entry): number {
    return entry.intervalMs ?? this.settings.timerIntervalMs;
  }

  #control(): WorkControl {
    return { list: () => this.#works.list(), get: (id) => this.#works.get(id), stop: (id, reason) => this.stop(id, reason) };
  }

  #onThreshold(entry: Entry): void {
    if (entry.settled) return;
    const { record } = entry;
    record.timer = true;
    this.#works.save(record);
    const base = { type: "timer" as const, id: record.id, tool: record.tool, command: record.command, at: this.#clock.now(), elapsedMs: this.#clock.monotonicNow() - entry.acceptedAt, intervalMs: this.#intervalOf(entry) };
    this.#audit.append({ event: "timer", work: record.id });
    this.#deliver({ ...base, text: timerText(base) });
    entry.cancelTimer = this.#clock.setTimeout(() => this.#onInterval(entry), this.#intervalOf(entry), { unref: true });
  }

  #onInterval(entry: Entry): void {
    if (entry.settled) return;
    const { record } = entry;
    const base = { type: "status" as const, id: record.id, tool: record.tool, command: record.command, at: this.#clock.now(), state: record.state, elapsedMs: this.#clock.monotonicNow() - entry.acceptedAt, note: record.note };
    this.#deliver({ ...base, text: statusText(base) });
    entry.cancelTimer = this.#clock.setTimeout(() => this.#onInterval(entry), this.#intervalOf(entry), { unref: true });
  }

  #deliver(event: DeliveryEvent): void {
    if (this.#channel === null) {
      this.#pending.push(event);
      return;
    }
    try {
      this.#channel.deliver(event);
    } catch (failure) {
      this.#audit.append({ event: "delivery_failed", work: event.id, reason: failure instanceof Error ? failure.message : String(failure) });
    }
  }

  /** Metoda dotyczy: zadanie innego procesu gospodarza: sygnał TERM do zapisanych grup procesów. */
  #stopForeign(id: string): StopOutcome {
    const record = this.#works.get(id);
    if (record === undefined) return { id, found: false, stopping: false, state: null };
    if (isFinished(record)) return { id, found: true, stopping: false, state: record.state };
    killGroups(record.pids, this.session.id + ":" + record.id + ":");
    this.#audit.append({ event: "stop", work: id, foreign: true });
    return { id, found: true, stopping: record.pids.length > 0, state: record.state };
  }

  /**
   * Zadanie utracone: własne (ten sam niepusty znacznik zlecającego) jest doręczane zwykłym zdarzeniem,
   * obce zdarzeniem oznaczonym `foreign` albo wcale, zależnie od ustawienia `lostForeign`.
   */
  #reportLost(record: StoredWork): void {
    const own = record.origin !== "" && record.origin === this.origin;
    const reported = own || this.settings.lostForeign === "mark";
    this.#audit.append({ event: "lost", work: record.id, tool: record.tool, ...(own ? {} : { foreign: true }), ...(reported ? {} : { silent: true }) });
    if (!reported) return;
    const text = lostText(record, own);
    const durationMs = (record.endedAt ?? record.acceptedAt) - record.acceptedAt;
    const event: ResultEvent = { type: "result", id: record.id, tool: record.tool, command: record.command, at: this.#clock.now(), text, state: "lost", isError: true, chars: text.length, omitted: 0, resultPath: "", durationMs };
    if (!own) event.foreign = true;
    this.#deliver(event);
  }
}

export { Executor, OPERATOR_RESULTS_DIRECTORY, SEAL_SENDER };
export type { ExecutorOptions, SubmitOptions, OperatorLimits };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
