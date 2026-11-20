// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// Danaco Code — moduł work-mode/event-stop-ports.
//
// Odpowiedzialność: moduł deklaruje interfejsy portów, przez które obsługa zdarzeń zakończenia
// pracy, rozpoczęcia sesji oraz czuwania korzysta z modułów dowodów i weryfikatora oraz z funkcji
// obsługi narzędzi i procesów w tle; każdy port odpowiada operacji o tej samej nazwie.
//
// Zależności: typ EventContext z modułu work-mode/event-ports, typ PyDict z modułu
// work-mode/python-value oraz typ Store z modułu work-mode/state.
//
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Holding Group Sp. z o.o.

import type { EventContext } from "./event-ports.ts";
import type { PyDict } from "./python-value.ts";
import type { Store } from "./state.ts";

/** Wynik jednego dowodu: zrzut ekranu i tekst odczytany przez weryfikatora. */
type EvidenceResult = PyDict;

/** Funkcje modułu dowodów używane przy zamknięciu pracy z dowodem (Stop). */
interface EvidenceStopPort {
  readonly EXECUTION_GUIDANCE: string;
  readonly PLAN_GUIDANCE: string;
  readonly PLAN_GUIDANCE_AUTO: string;
  configuration(): PyDict;
  active(container: PyDict): PyDict | null;
  pointsToCheck(evidence: PyDict): PyDict[];
  loadPlanFile(path: string): PyDict[];
  refreshExplanations(evidence: PyDict): void;
  checkPoints(store: Store, session: string, snapshot: PyDict, points: PyDict[], cwd: string, guard: (command: string) => string | null): [Map<number, EvidenceResult>, PyDict];
  applyVerdicts(evidence: PyDict, points: PyDict[], answer: PyDict, config: PyDict): string[];
  everythingFinished(evidence: PyDict): boolean;
  table(evidence: PyDict): string;
  reasonRejections(evidence: PyDict): string;
  waitsOnDanacoOfficial(evidence: PyDict): PyDict[];
  processEvaluationPlan(answer: PyDict): [string, string[], number[]];
  checkPreliminaryPlan(points: PyDict[]): string[];
  evaluatePlan(snapshot: PyDict, points: PyDict[], config: PyDict): PyDict;
  find(container: PyDict, number: number): PyDict | null;
  planDescription(evidence: PyDict): string;
  accountCurrent(): string;
}

/** Funkcje modułu weryfikatora: werdykty zapisywane w katalogu stanu i pomiar czasu. */
interface VerifierStopPort {
  readonly PROCESS_VARIABLE: string;
  processVerifier(): boolean;
  modeDetached(): boolean;
  verdictPath(directory: string, session: string, verificationId: string): string;
  loadVerdict(path: string): PyDict | null;
  removeVerdict(path: string): void;
  writeVerdict(path: string, payload: PyDict): void;
  resultsWithVerdict(verdict: PyDict): Map<number, PyDict>;
  attemptsNumber(config: PyDict): number;
  newVerification(points: number[], attempt: number, scope: string, kind?: string): PyDict;
  deadThresholdSeconds(): number;
  expired(verification: PyDict, config: PyDict): boolean;
  setProcessFlag(): void;
}

/** Procesy w tle (weryfikator, obserwator) i ich blokady. */
interface ProcessStopPort {
  verifierAlive(store: Store, session: string): boolean;
  arm(event: PyDict, session: string, store: Store, name: string, blocked: boolean): void;
  handle(event: PyDict, client: number | null, name: string, loop: (event: PyDict, client: number | null, store: Store, session: string, diagnostics: (text: string) => void) => number): number;
  resumeTurn(client: number, text: string, session: string): unknown;
  pidClient(): number | null;
}

/** Sprawy czekające na Danaco Official (moduł decisions) i jego eksport do panelu. */
interface DecisionsStopPort {
  collect(state: PyDict, unread: number): PyDict[];
  sync(state: PyDict, issues: PyDict[]): PyDict[];
  exportIssues(state: PyDict, session: string, issues: PyDict[], account: string, profile: string, project: string, sessionDirectory: string): void;
}

/** Funkcje obsługi zdarzenia PreToolUse, kolejki i czuwania, od których zależy Stop i sesja. */
interface StopPorts {
  readonly evidence: EvidenceStopPort;
  readonly verifier: VerifierStopPort;
  readonly process: ProcessStopPort;
  readonly decisions: DecisionsStopPort;
  hardRules(tool: string, input: PyDict, cwd: string, shell: string | null): [string, string] | null;
  isSubagent(): boolean;
  processSupervisor(): boolean;
  sessionStateRequesting(): [Store, string] | null;
  commandsWithQueue(event: PyDict, session: string, store: Store): [string, string];
  limitMeasurement(event: PyDict, session: string, store: Store, state: PyDict): [PyDict, PyDict];
  loopAtEvent(event: PyDict, session: string, store: Store, state: PyDict, stop: boolean): [PyDict, PyDict];
  chatOnStop(event: PyDict, store: Store, session: string): PyDict | null;
  chatSessionStart(store: Store, session: string, source: string): string;
  armObserverSafely(event: PyDict, session: string, store: Store): void;
  receiveQueue(event: PyDict, session: string, store: Store): string[];
  extraText(key: string, session: string): string;
  headerQueue(): string;
  withNotices(store: Store, session: string, pair: [string, string]): [string, string];
  notificationAboutPassword(event: PyDict, store: Store, session: string): string;
  forSubagents(text: string): string;
  hierarchySafely(): string;
  markerRoleSafely(session: string, event: PyDict): string;
}

/** Kontekst obsługi Stop i sesji: wspólna pamięć zdarzenia i porty zewnętrzne. */
interface StopContext extends EventContext {
  readonly stop: StopPorts;
}

export type { EvidenceResult, EvidenceStopPort, VerifierStopPort, ProcessStopPort, DecisionsStopPort, StopPorts, StopContext };

// Copyright (c) 2026 Danaco Holding Group Sp. z o.o. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe; wykorzystanie i redystrybucja wyłącznie na podstawie odrębnej licencji.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
