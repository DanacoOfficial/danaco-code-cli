// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/agents/worker-handle.ts
// Responsibility:   moduł udostępnia uchwyt jednego procesu roboczego zadania pracującego w tle, prowadzonego przez nadzorcę. Uchwyt łączy uruchomienie procesu w pseudoterminalu, obsługę jego wyjścia i awarii, ponowne uruchamianie, wycofanie, przekazywanie odpowiedzi użytkownika oraz wpis procesu do rejestru. Rozstrzygnięcia przygotowują moduły uzupełniające sektora procesów roboczych, a uchwyt wykonuje je i pilnuje spójności stanu.
// Dependencies:     konstruktory sygnałów i zegar z modułu shared oraz funkcje i typy modułów sektora procesów roboczych, protokołu nadzorcy, stanu zadania, wersji oraz portów otoczenia.
// Author:           Danaco Official
// Version:          1.1.0
// License:          see the LICENSE file or https://www.danaco-group.pl

import { createSignal } from "@danaco-code-cli/shared/index.ts";
import type { Clock, Signal } from "@danaco-code-cli/shared/index.ts";
import { REPLY_ON_RESUME } from "./control-server.ts";
import type { Attacher, HandleRecord, WorkerHandle } from "./control-server.ts";
import { formatDaemonError } from "./daemon-protocol.ts";
import type { Dispatch, KillSignal } from "./daemon-protocol.ts";
import { createExecTracker, repeatEvery } from "./exec-tracker.ts";
import type { ExecTracker } from "./exec-tracker.ts";
import { RESPAWNING_SUFFIX } from "./job-state.ts";
import type { JobState } from "./job-state.ts";
import type { readJobConfig } from "./keys.ts";
import type { InteractiveMark, WorkerRecord } from "./roster.ts";
import { isNewerVersion, isOtherChannel, versionAtLeast } from "./versions.ts";
import type { VersionGate } from "./versions.ts";
import {
  CAUSE_SETCWD,
  CAUSE_SPARE_POSTCLAIM,
  accountExit,
  cleanText,
  decideExit,
} from "./worker-exit.ts";
import type { ExitAction, ExitFacts, ExitThresholds, SettleAction } from "./worker-exit.ts";
import {
  NOT_RESTARTED_NO_TRANSCRIPT,
  TERMINAL_UNAVAILABLE_DETAIL,
  bootsViaResume,
  buildWorkerArgs,
  cappedDispatch,
  classifySpawnFailure,
  cwdGoneDetail,
  declaredResume,
  dimNotice,
  outcomeFromDisk,
  rekeyHold,
  respawnGate,
  resumeConflict,
} from "./worker-launch.ts";
import type { RespawnStep, RestartNeed, ResumePlan } from "./worker-launch.ts";
import {
  canEnterPhase,
  describePhase,
  hostCheckApplies,
  hostDeathDetail,
  isBootingWorker,
  isDetachedPhase,
  isKillingPhase,
  isRetiringPhase,
  isTransitioningWorker,
  needsSigtermAfterGrace,
  planKill,
  planStop,
  queueOnlyRefusal,
  replySteps,
  staleRespawnAfterRead,
  staleRespawnPrecheck,
  terminalPayload,
} from "./worker-phase.ts";
import type { StaleFacts, StaleTrigger, WorkerPhase } from "./worker-phase.ts";
import { errorCode } from "./worker-ports.ts";
import type {
  AttachTerminal,
  ConnectRendezvous,
  Disposable,
  HoldsPort,
  JobStore,
  LaunchPort,
  ProcessPort,
  RendezvousCommand,
  RendezvousMessage,
  RendezvousPort,
  SocketAuth,
  SocketPort,
  SpawnTerminal,
  TerminalExit,
  TerminalPort,
  WorkerPaths,
} from "./worker-ports.ts";
import { isParkedIdleFork, retireAfterRead, retirePrecheck } from "./worker-retire.ts";
import type { RetireDecision, RetireFacts, RetireWindows } from "./worker-retire.ts";

/** To konfiguracja zadań pracujących w tle wyprowadzona z odczytu grupy konfiguracji zadań. */
type JobConfig = ReturnType<typeof readJobConfig>;

/** To sposób powstania uchwytu procesu roboczego: uruchomienie od zera, przejęcie procesu zapasowego albo przejęcie z rejestru. */
type WorkerVia = "cold" | "spare" | "adopted";

/** To widok stanu procesu roboczego rozszerzający rekord uchwytu o metadane sesji, zadania oraz czasu. */
interface WorkerView extends HandleRecord {
  sessionId: string;
  attempt: number;
  startedAt: number;
  createdAt: number;
  cwd: string;
  backend: "daemon";
  detail: string;
  intent: string;
  source: string;
  name?: string;
  agent?: string;
  routine?: string;
  worktreePath?: string;
  settledAt?: number;
}

/** To zależności uchwytu procesu roboczego: zegar, konfiguracja, magazyn, porty procesu, uruchomienia oraz otoczenia. */
interface WorkerDeps {
  clock: Clock;
  config: JobConfig;
  daemonVersion: string;
  platform: string;
  store: JobStore;
  process: ProcessPort;
  launch: LaunchPort;
  randomToken(): string;
  holds?: HoldsPort;
  spawnTerminal?: SpawnTerminal;
  attachTerminal?: AttachTerminal;
  connectRendezvous?: ConnectRendezvous;
  log?(line: string): void;
}

/** To opis procesu zapasowego możliwego do przejęcia: identyfikator procesu, gniazdo oraz klucz pseudoterminala. */
interface SpareWorker {
  pid: number;
  ptySockPath: string;
  ptyAuth?: string;
}

/** To rozliczony wpis zadania wraz z potrzebą jego ponownego uruchomienia. */
interface SettledRow {
  row: JobState;
  neededBy: RestartNeed;
}

/** To wynik próby ponownego uruchomienia przestarzałego procesu: ponowne uruchomienie albo odmowa z powodem. */
type StaleRespawnResult = { respawned: true } | { respawned: false; reason: string };

/** Źródło żądania zmiany kluczy gniazd procesu roboczego. */
type RekeySource =
  | "pty-auth-required"
  | "rv-auth-rejected"
  | "rv-reply-rejected"
  | "missing-at-adopt";

/** Od tej wersji proces roboczy przyjmuje odpowiedzi wyłącznie kolejką rendezvous. */
const REPLY_QUEUE_SINCE: VersionGate = { release: "1.1.0", commitMs: 0 };

/** Od tej wersji proces roboczy zgłasza zaparkowanie bezczynnej kopii sesji. */
const PARKING_SINCE: VersionGate = { release: "1.1.0", commitMs: 0 };

/** To szczegół stanu procesu przejętego z rejestru poprzedniego nadzorcy. */
const ADOPTED_DETAIL = "adopted from previous supervisor";

/** To szczegół stanu procesu przejętego bez możliwości potwierdzenia identyfikatora procesu. */
const UNVERIFIED_DETAIL = "adopted (pid unverifiable; tracking via pty.sock)";

/** Kod ENOTOWNED oznacza katalog gniazd, który nie należy do użytkownika nadzorcy. */
const SOCKET_DIRECTORY_NOT_OWNED = "ENOTOWNED";

/**
 * Buduje tekstowy opis błędu z dowolnej wartości błędu.
 *
 * @param failure Wartość błędu.
 * @returns Tekstowy opis błędu.
 */
function describeFailure(failure: unknown): string {
  return failure instanceof Error ? failure.message : String(failure);
}

/**
 * To uchwyt pojedynczego procesu roboczego zadania pracującego w tle. Klasa realizuje kontrakt uchwytu
 * procesu roboczego: uruchamia proces w pseudoterminalu, obsługuje jego strumień wyjścia oraz awarie,
 * ponownie uruchamia i wycofuje proces, przekazuje odpowiedzi użytkownika oraz utrzymuje wpis procesu
 * w rejestrze. Uchwyt korzysta z otoczenia wyłącznie przez porty zadeklarowane w module portów
 * otoczenia, co pozwala sprawdzać jego logikę niezależnie od systemu.
 */
class JobWorker implements WorkerHandle {
  readonly dispatch: Dispatch;

  readonly via: WorkerVia;

  readonly record: WorkerView;

  readonly attachers = new Map<string, Attacher>();

  readonly onStream: Signal<[string]> = createSignal<[string]>();

  readonly onState: Signal<[Partial<WorkerView>]> = createSignal<[Partial<WorkerView>]>();

  readonly onSettle: Signal<[string]> = createSignal<[string]>();

  readonly onRepaintDone: Signal<[]> = createSignal<[]>();

  readonly onDetachRequest: Signal<[string, boolean]> = createSignal<[string, boolean]>();

  readonly onInteractiveMark: Signal<[InteractiveMark]> = createSignal<[InteractiveMark]>();

  private readonly deps: WorkerDeps;

  private readonly paths: WorkerPaths;

  private phase: WorkerPhase = { kind: "spawning" };

  private pty: TerminalPort | undefined;

  private offData: Disposable | undefined;

  private offExit: Disposable | undefined;

  private rv: RendezvousPort | undefined;

  private rvRejected = false;

  private rvSockPath: string | undefined;

  private ptySockPath: string | undefined;

  private rvAuth: string | undefined;

  private ptyAuth: string | undefined;

  /** Czas startu potwierdza, że identyfikator procesu nie został przejęty przez inny proces. */
  private procStart: string | undefined;

  private replPid = 0;

  private replProcStart: string | undefined;

  private ptyCols: number;

  private ptyRows: number;

  /** To tryby pseudoterminala przekazywane następnemu nadzorcy przez rejestr. */
  private decModes: number[] = [];

  private execTracker: ExecTracker | undefined;

  private execLastLine: string | undefined;

  private ring: string[] = [];

  private ringChars = 0;

  private ringSpawnMark = 0;

  private attempt = 0;

  private lastSpawnAt = 0;

  private jobFolderMade = false;

  private fastCrashStreak = 0;

  private lastExitOwnCrash = false;

  private lastExitCause: string | undefined;

  private lastExitExternalStop = false;

  private effectiveCwd: string | undefined;

  private hostWokeAt: number | undefined;

  private backoffCancel: (() => void) | undefined;

  /** Numer odliczania pozwala rozpoznać, że odliczanie zastąpiono nowszym. */
  private backoffSerial = 0;

  private crashFollowUp: string | undefined;

  private pidPollCancel: (() => void) | undefined;

  private pidPollTick = 0;

  private lastCheckPidAt: number;

  private lastRvHeartbeat: number | undefined;

  private stalledLogged = false;

  private authRekeyFired = false;

  private authRekeyCount = 0;

  private pendingAuthRekey: RekeySource | undefined;

  /** Klucze rekordu nieznane tej wersji są przenoszone do kolejnego zapisu rejestru. */
  private rosterExtras: Record<string, unknown> = {};

  /** Gniazdo pseudoterminala procesu, którego identyfikatora nie udało się potwierdzić. */
  private unverifiedSock: string | undefined;

  private unverifiedSockets: SocketPort | undefined;

  private workerReady = false;

  private sessionIdTakenLatch = false;

  private firedInteractiveMarks: InteractiveMark[] = [];

  private bootedViaResume = false;

  private resizeDeferred = false;

  private lastInputAt: number | undefined;

  private adoptedAt: number | undefined;

  private deleteJobDirOnSettle = false;

  private replyChain: Promise<void> = Promise.resolve();

  private killOutcome: "failed" | "killed" = "killed";

  private handoffKill = false;

  constructor(dispatch: Dispatch, via: WorkerVia, deps: WorkerDeps, seed?: Partial<WorkerView>) {
    this.dispatch = dispatch;
    this.via = via;
    this.deps = deps;
    this.paths = deps.launch.paths(dispatch.short);
    this.lastCheckPidAt = deps.clock.now();
    this.ptyCols = dispatch.cols ?? deps.config.TERMINAL_COLS;
    this.ptyRows = dispatch.rows ?? deps.config.TERMINAL_ROWS;
    this.record = {
      short: dispatch.short,
      sessionId: dispatch.sessionId,
      pid: 0,
      attempt: 0,
      startedAt: deps.clock.now(),
      createdAt: dispatch.createdAt,
      cwd: dispatch.cwd,
      backend: "daemon",
      tempo: "active",
      state: "starting",
      detail: "",
      intent: dispatch.seed?.intent ?? "",
      cliVersion: deps.daemonVersion,
      source: dispatch.source,
      ...(dispatch.nonce !== undefined ? { nonce: dispatch.nonce } : {}),
      ...(dispatch.seed?.name !== undefined ? { name: dispatch.seed.name } : {}),
      ...(dispatch.agent !== undefined ? { agent: dispatch.agent } : {}),
      ...(dispatch.routine !== undefined ? { routine: dispatch.routine } : {}),
      ...(dispatch.worktree ? { worktreePath: dispatch.worktree.path } : {}),
      ...seed,
    };
  }

  /**
   * Tworzy uchwyt i uruchamia nowy proces roboczy od zera.
   *
   * @param dispatch Zlecenie uruchomienia.
   * @param deps Zależności uchwytu procesu roboczego.
   * @param afterUpgrade Znacznik uruchomienia po aktualizacji, zmieniający sposób przygotowania środowiska.
   * @returns Utworzony uchwyt procesu roboczego.
   * @remarks Metoda uruchamia proces w pseudoterminalu.
   */
  static spawn(dispatch: Dispatch, deps: WorkerDeps, afterUpgrade = false): JobWorker {
    const worker = new JobWorker(dispatch, "cold", deps);
    worker.rvAuth = deps.randomToken();
    worker.ptyAuth = deps.randomToken();
    if (afterUpgrade) {
      worker.attempt = 1;
      void worker
        .reattachEnvFromState()
        .then((env) => worker.doSpawn(env, true))
        .catch(() => undefined);
      return worker;
    }
    void worker.doSpawn(dispatch.reattachEnv).catch(() => undefined);
    return worker;
  }

  /**
   * Tworzy uchwyt przez przejęcie wcześniej przygotowanego procesu zapasowego.
   *
   * @param dispatch Zlecenie uruchomienia.
   * @param spare Opis przejmowanego procesu zapasowego.
   * @param deps Zależności uchwytu procesu roboczego.
   * @returns Utworzony uchwyt procesu roboczego.
   * @remarks Metoda dołącza się do pseudoterminala procesu zapasowego.
   */
  static claim(dispatch: Dispatch, spare: SpareWorker, deps: WorkerDeps): JobWorker {
    const seed = { pid: spare.pid, attempt: 1, state: "running", cliVersion: deps.daemonVersion };
    const worker = new JobWorker(dispatch, "spare", deps, seed);
    worker.attempt = 1;
    worker.jobFolderMade = true;
    worker.bootedViaResume = declaredResume(dispatch);
    worker.ptySockPath = spare.ptySockPath;
    worker.rvSockPath = worker.paths.rendezvousSock;
    worker.rvAuth = deps.randomToken();
    worker.ptyAuth = spare.ptyAuth ?? deps.randomToken();
    deps.store.clearExitCause(dispatch.short);
    const options = { short: dispatch.short, auth: worker.ptyAuth };
    const terminal = deps.attachTerminal?.(spare.ptySockPath, spare.pid, options);
    if (terminal) worker.wirePty(terminal);
    worker.resize(worker.ptyCols, worker.ptyRows);
    worker.connectRv();
    void deps.process.startTime(spare.pid).then((procStart) => {
      if (worker.record.pid !== spare.pid || worker.isDetached || worker.record.outcome) return;
      if (procStart) worker.procStart = procStart;
      worker.patch({ pid: spare.pid });
    });
    return worker;
  }

  /**
   * Przejmuje proces z rejestru poprzedniego nadzorcy. Zwraca `null`, gdy proces nie żyje albo jego
   * czas startu nie zgadza się z rejestrem, co oznacza przejęty identyfikator.
   */
  static async adopt(entry: WorkerRecord, deps: WorkerDeps): Promise<JobWorker | null> {
    const dispatch = entry.dispatch;
    dispatch.fromRoster = true;
    delete dispatch.reattachEnv;
    if (deps.process.probe(entry.pid) !== "alive") return null;
    const procStart = await deps.process.startTime(entry.pid);
    if (procStart && entry.procStart !== procStart) return null;
    const seed: Partial<WorkerView> = {
      pid: entry.pid,
      attempt: entry.attempt,
      startedAt: entry.startedAt,
      state: "adopted",
      detail: ADOPTED_DETAIL,
      ...(entry.messagingSock !== undefined ? { messagingSock: entry.messagingSock } : {}),
      ...(entry.ptySock ? {} : { legacy: true }),
    };
    const worker = new JobWorker(dispatch, "adopted", deps, seed);
    worker.restoreFromRoster(entry);
    worker.workerReady = true;
    worker.adoptedAt = deps.clock.now();
    worker.jobFolderMade = true;
    if (dispatch.launch.mode === "exec") worker.startExecTracker();
    if (entry.ptySock) worker.attachAdoptedTerminal(entry.ptySock, entry.pid);
    worker.decModes = [...(entry.decModes ?? [])];
    worker.connectRv();
    if (entry.pendingRespawn === "upgrade" && worker.canFinishUpgrade(entry.cliVersion)) {
      worker.transitionTo({ kind: "upgrading" });
      deps.clock.setTimeout(() => worker.sigtermIfStillLeaving(), deps.config.SHUTDOWN_GRACE_MS, {
        unref: true,
      });
    }
    const tokensMissing = entry.rvAuth === undefined || entry.ptyAuth === undefined;
    const tokenEra = dispatch.launch.mode !== "exec" && !!entry.ptySock && !!entry.cliVersion;
    if (tokenEra && tokensMissing) worker.rekeyForAuthMismatch("missing-at-adopt");
    return worker;
  }

  /**
   * Proces bez możliwego do potwierdzenia identyfikatora jest śledzony wyłącznie przez gniazdo
   * pseudoterminala. Zniknięcie gniazda w fazie startu rozlicza go jako awarię.
   */
  static unverified(entry: WorkerRecord, deps: WorkerDeps, sockets: SocketPort): JobWorker {
    const seed: Partial<WorkerView> = {
      pid: entry.pid,
      attempt: entry.attempt,
      startedAt: entry.startedAt,
      state: "adopted",
      detail: UNVERIFIED_DETAIL,
      ...(entry.messagingSock !== undefined ? { messagingSock: entry.messagingSock } : {}),
    };
    const worker = new JobWorker(entry.dispatch, "adopted", deps, seed);
    worker.restoreFromRoster(entry);
    worker.unverifiedSock = entry.ptySock;
    worker.unverifiedSockets = sockets;
    worker.lastInputAt = deps.clock.now();
    worker.pidPollCancel = repeatEvery(deps.clock, deps.config.PID_POLL_MS, () => {
      const sock = worker.unverifiedSock;
      if (worker.record.outcome || !sock) return;
      void sockets.alive(sock).then((alive) => {
        if (alive || worker.record.outcome || worker.phase.kind !== "spawning") return;
        worker.settle("crashed");
      });
    });
    return worker;
  }

  private restoreFromRoster(entry: WorkerRecord): void {
    this.attempt = entry.attempt;
    this.procStart = entry.procStart;
    this.rosterExtras = entry.extras ?? {};
    this.rvSockPath = entry.rendezvousSock;
    this.ptySockPath = entry.ptySock;
    this.rvAuth = entry.rvAuth;
    this.ptyAuth = entry.ptyAuth;
    this.replPid = entry.replPid ?? 0;
    this.replProcStart = entry.replProcStart;
    this.bootedViaResume = declaredResume(entry.dispatch);
    this.decModes = [...(entry.decModes ?? [])];
    const kept = this.deps.config.MARKS_KEPT;
    this.firedInteractiveMarks = (entry.firedInteractiveMarks ?? []).slice(0, kept);
    if (entry.cliVersion !== undefined) this.record.cliVersion = entry.cliVersion;
    else delete this.record.cliVersion;
  }

  private attachAdoptedTerminal(ptySock: string, pid: number): void {
    const terminal = this.deps.attachTerminal?.(ptySock, pid, {
      short: this.dispatch.short,
      ...(this.procStart !== undefined ? { procStart: this.procStart } : {}),
      ...(this.ptyAuth !== undefined ? { auth: this.ptyAuth } : {}),
      onAuthRequired: () => this.onPtyAuthRequired(),
    });
    if (!terminal) return;
    this.wirePty(terminal);
    this.ptyCols = 0;
  }

  /** Zapisaną aktualizację wolno dokończyć, gdy wersja nie jest nowsza i kanał jest ten sam. */
  private canFinishUpgrade(workerVersion: string | undefined): boolean {
    const daemon = this.deps.daemonVersion;
    if (workerVersion && isNewerVersion(workerVersion, daemon)) return false;
    if (isOtherChannel(workerVersion, daemon)) return false;
    return !this.heldOnGateway && !this.heldOnSignIn;
  }

  get isKilling(): boolean {
    return isKillingPhase(this.phase);
  }

  get isHandoffKill(): boolean {
    return this.handoffKill;
  }

  get isRetiring(): boolean {
    return isRetiringPhase(this.phase);
  }

  get isUpgrading(): boolean {
    return this.phase.kind === "upgrading";
  }

  get isBooting(): boolean {
    return isBootingWorker(this.phase, !!this.record.outcome, this.workerReady);
  }

  get isSpawnPending(): boolean {
    return this.phase.kind === "spawning";
  }

  get isDetached(): boolean {
    return isDetachedPhase(this.phase);
  }

  get isUnverified(): boolean {
    return this.unverifiedSock !== undefined;
  }

  get isTransitioning(): boolean {
    return isTransitioningWorker(this.phase, this.pty !== undefined, this.record.pid);
  }

  get isReplyQueueOnly(): boolean {
    if (this.dispatch.launch.mode === "exec" || !this.deps.config.REPLY_QUEUE_ONLY) return false;
    return versionAtLeast(this.record.cliVersion, REPLY_QUEUE_SINCE, this.deps.daemonVersion);
  }

  get isVersionStale(): boolean {
    return !!this.record.cliVersion && this.record.cliVersion !== this.deps.daemonVersion;
  }

  get heldOnGateway(): boolean {
    return this.deps.holds?.gateway(this.dispatch) ?? false;
  }

  get heldOnSignIn(): boolean {
    return this.deps.holds?.signIn(this.dispatch, this.dispatch.short) ?? false;
  }

  get sessionIdTaken(): boolean {
    return this.sessionIdTakenLatch;
  }

  get shouldDeleteJobDir(): boolean {
    return this.deleteJobDirOnSettle;
  }

  get resumedTranscript(): boolean {
    return this.bootedViaResume;
  }

  getPhase(): WorkerPhase {
    return this.phase;
  }

  private log(line: string): void {
    this.deps.log?.(line);
  }

  private transitionTo(next: WorkerPhase): boolean {
    if (!canEnterPhase(this.phase, next)) {
      const from = describePhase(this.phase);
      const to = describePhase(next);
      this.log("[bg] illegal worker-phase transition " + from + " → " + to + " for " + this.short);
      return false;
    }
    this.phase = next;
    return true;
  }

  private get short(): string {
    return this.dispatch.short;
  }

  private sigtermWorker(): void {
    try {
      this.pty?.kill("SIGTERM");
    } catch {
      return;
    }
  }

  private sigtermIfStillLeaving(): void {
    if (needsSigtermAfterGrace(this.phase, !!this.record.outcome)) this.sigtermWorker();
  }

  /**
   * Prośba o zakończenie jest wysyłana kanałem rendezvous. Bez kanału proces otrzymuje SIGTERM od
   * razu, a z kanałem dopiero po okresie łaski.
   */
  private shutdownWorker(): boolean {
    const sent = this.rv?.send({ type: "shutdown" }) ?? false;
    if (!sent) {
      this.sigtermWorker();
      return false;
    }
    const grace = this.deps.config.SHUTDOWN_GRACE_MS;
    this.deps.clock.setTimeout(() => this.sigtermIfStillLeaving(), grace, { unref: true });
    return true;
  }

  private staleFacts(): StaleFacts {
    const version = this.record.cliVersion;
    const daemon = this.deps.daemonVersion;
    return {
      exec: this.dispatch.launch.mode === "exec",
      transitioning: this.isTransitioning,
      hasOutcome: !!this.record.outcome,
      workerNewerThanDaemon: !!version && isNewerVersion(version, daemon),
      otherChannel: isOtherChannel(version, daemon),
      heldOnGateway: this.heldOnGateway,
      heldOnSignIn: this.heldOnSignIn,
      attachers: this.attachers.size,
      versionStale: this.isVersionStale,
      lastInputAt: this.lastInputAt,
      adoptedAt: this.adoptedAt,
      now: this.deps.clock.now(),
    };
  }

  /**
   * Ponownie uruchamia proces roboczy, jeśli jest przestarzały i bezczynny. Wymieniany jest wyłącznie
   * proces bezczynny, a kolejność odmów jest istotna dla wyniku.
   *
   * @param pinned Opcjonalny zbiór przypiętych identyfikatorów zadań.
   * @param trigger Wyzwalacz ponownego uruchomienia; domyślnie przegląd okresowy.
   * @returns Wynik próby ponownego uruchomienia: ponowne uruchomienie albo odmowa z powodem.
   * @remarks Metoda może uruchomić nowy proces roboczy i zmienić stan uchwytu.
   */
  async respawnIfIdleStale(
    pinned?: ReadonlySet<string>,
    trigger: StaleTrigger = "sweep",
  ): Promise<StaleRespawnResult> {
    const config = this.deps.config;
    const windows = { recentInputMs: config.RECENT_INPUT_MS, adoptBusyMs: config.ADOPT_BUSY_MS };
    const early = staleRespawnPrecheck(this.staleFacts(), trigger, windows);
    if (early) return { respawned: false, reason: early };
    const readStartedAt = this.deps.clock.now();
    const job = await this.deps.store.read(this.short);
    const parked = job ? this.isParkedIdleFork(job) : false;
    const read = { readStartedAt, job, pinned: pinned?.has(this.short) ?? false };
    const refusal = staleRespawnAfterRead(
      this.staleFacts(),
      { ...read, parkedIdleFork: parked },
      trigger,
      windows,
    );
    if (refusal) return { respawned: false, reason: refusal };
    if (!this.transitionTo({ kind: "upgrading" })) {
      return { respawned: false, reason: "in-progress" };
    }
    this.onState.emit({ pid: this.record.pid });
    this.shutdownWorker();
    return { respawned: true };
  }

  private isParkedIdleFork(job: JobState): boolean {
    const daemon = this.deps.daemonVersion;
    return isParkedIdleFork(job, versionAtLeast(this.record.cliVersion, PARKING_SINCE, daemon));
  }

  private retireFacts(pinned: ReadonlySet<string> | undefined): RetireFacts {
    return {
      transitioning: this.isTransitioning,
      hasOutcome: !!this.record.outcome,
      attachers: this.attachers.size,
      hostManaged: this.deps.holds?.hostManaged(this.dispatch) ?? false,
      pinned: pinned?.has(this.short) ?? false,
      adoptedAt: this.adoptedAt,
      lastInputAt: this.lastInputAt,
      now: this.deps.clock.now(),
    };
  }

  private get staleEligible(): boolean {
    const version = this.record.cliVersion;
    const daemon = this.deps.daemonVersion;
    if (!this.isVersionStale) return false;
    return !(version && isNewerVersion(version, daemon)) && !isOtherChannel(version, daemon);
  }

  /** Pusta sesja traci przy wycofaniu także katalog zadania. */
  async retireIfSettled(
    idleMs: number,
    pinned?: ReadonlySet<string>,
    bridgedMs: number = idleMs,
    options: { shedMonitoringOnly?: boolean } = {},
  ): Promise<RetireDecision> {
    const config = this.deps.config;
    const windows: RetireWindows = {
      idleMs,
      bridgedMs,
      adoptBusyMs: config.ADOPT_BUSY_MS,
      emptyIdleGraceMs: config.EMPTY_IDLE_GRACE_MS,
      deadEpochMs: config.DEAD_EPOCH_MS,
    };
    const early = retirePrecheck(this.retireFacts(pinned), windows);
    if (early) return early;
    const job = await this.deps.store.read(this.short);
    const daemon = this.deps.daemonVersion;
    const decision = retireAfterRead(
      this.retireFacts(pinned),
      {
        job,
        source: this.dispatch.source,
        createdAt: this.dispatch.createdAt,
        exec: this.dispatch.launch.mode === "exec",
        staleEligible: this.staleEligible,
        versionKnowsParking: versionAtLeast(this.record.cliVersion, PARKING_SINCE, daemon),
        keepEmptySessions: config.KEEP_EMPTY_SESSIONS,
        shedMonitoringOnly: options.shedMonitoringOnly ?? false,
      },
      windows,
    );
    if (!decision.retired) return decision;
    if (!this.transitionTo({ kind: "retiring", reason: "grace" })) {
      return { retired: false, reason: "in-progress" };
    }
    if (decision.deleteJobDirectory) this.deleteJobDirOnSettle = true;
    this.shutdownWorker();
    return decision;
  }

  /** Polecenie po odrzuceniu znacznika pozostaje bez zmian, a w sesji zmieniane są klucze gniazd. */
  private onPtyAuthRequired(): void {
    if (this.dispatch.launch.mode === "exec") {
      this.log(
        "[bg] exec worker " +
          this.short +
          ": ptyHost rejected auth token — input is dead until re-dispatch",
      );
      return;
    }
    this.rekeyForAuthMismatch("pty-auth-required");
  }

  /**
   * Zmiana kluczy gniazd po niezgodności znaczników. Proces rozliczony jest pozostawiany do
   * wycofania, pracujący odraczany, a pozostałe są uruchamiane ponownie.
   */
  rekeyForAuthMismatch(source: RekeySource): void {
    const exhausted = this.authRekeyCount >= this.deps.config.AUTH_REKEY_LIMIT;
    const idle = this.phase.kind !== "running" || !!this.record.outcome;
    if (this.authRekeyFired || exhausted || idle || this.dispatch.launch.mode === "exec") {
      this.log("[bg] worker " + this.short + ": auth mismatch (" + source + ") — not re-keying");
      return;
    }
    this.authRekeyFired = true;
    void this.deps.store.read(this.short).then((job) => {
      const hold = rekeyHold(job, source);
      if (hold === "settled") {
        this.authRekeyFired = false;
        return;
      }
      if (hold !== null) {
        this.pendingAuthRekey = source;
        return;
      }
      this.fireAuthRekey();
    });
  }

  private fireAuthRekey(): void {
    this.pendingAuthRekey = undefined;
    if (this.phase.kind !== "running" || this.record.outcome) return;
    if (!this.transitionTo({ kind: "upgrading" })) return;
    this.authRekeyCount++;
    this.onState.emit({ pid: this.record.pid });
    this.sigtermWorker();
  }

  private retryDeferredRekey(source: RekeySource): void {
    void this.deps.store.read(this.short).then((job) => {
      if (this.pendingAuthRekey !== source) return;
      const hold = rekeyHold(job, source);
      if (hold === "settled") {
        this.pendingAuthRekey = undefined;
        this.authRekeyFired = false;
        return;
      }
      if (hold === null) this.fireAuthRekey();
    });
  }

  /**
   * Zwraca końcowe fragmenty strumienia wyjścia procesu roboczego.
   *
   * @param lines Liczba końcowych fragmentów; wartość niedodatnia daje listę pustą.
   * @returns Lista końcowych fragmentów strumienia.
   */
  tail(lines: number): string[] {
    return lines > 0 ? this.ring.slice(-lines) : [];
  }

  ringSnapshot(): readonly string[] {
    return this.ring;
  }

  decModeSnapshot(): number[] {
    return [...this.decModes];
  }

  write(data: string): void {
    this.lastInputAt = this.deps.clock.now();
    this.pty?.write(data);
  }

  noteActivity(): void {
    this.lastInputAt = this.deps.clock.now();
  }

  /** Czas uśpienia hosta nie powinien liczyć się jako bezczynność, więc zegary łaski są przesuwane. */
  shiftGraceClocksForward(ms: number): void {
    if (ms <= 0) return;
    this.hostWokeAt = this.deps.clock.now();
    if (this.adoptedAt !== undefined) this.adoptedAt += ms;
    if (this.lastInputAt !== undefined) this.lastInputAt += ms;
  }

  /**
   * Zmienia rozmiar pseudoterminala procesu roboczego. W systemie Windows zmiana rozmiaru jest
   * odraczana do czasu zgłoszenia gotowości procesu.
   *
   * @param cols Liczba kolumn.
   * @param rows Liczba wierszy.
   * @remarks Metoda może zmienić rozmiar pseudoterminala albo odroczyć zmianę.
   */
  resize(cols: number, rows: number): void {
    this.ptyCols = cols;
    this.ptyRows = rows;
    if (this.deps.platform === "windows" && !this.workerReady) {
      this.resizeDeferred = true;
      return;
    }
    try {
      this.pty?.resize(cols, rows);
    } catch {
      return;
    }
  }

  private preInitErrorTail(): string | undefined {
    const text = cleanText(this.ring.slice(this.ringSpawnMark).join(""));
    if (!text) return undefined;
    const max = this.deps.config.ERROR_TAIL_CHARS;
    return text.length > max ? "…" + text.slice(-max) : text;
  }

  socketAuth(): SocketAuth {
    this.rvAuth ??= this.deps.randomToken();
    this.ptyAuth ??= this.deps.randomToken();
    return { rvAuth: this.rvAuth, ptyAuth: this.ptyAuth };
  }

  /** Aktualizacja w toku jest zapisywana jako zamiar, a pid procesu sesji tylko wtedy, gdy jest znany. */
  rosterEntry(): WorkerRecord {
    const config = this.deps.config;
    const marks = this.firedInteractiveMarks.slice(0, config.MARKS_KEPT);
    const names = this.deps.launch.secretNames();
    const ptySock = this.record.legacy ? undefined : (this.ptySockPath ?? this.paths.ptySock);
    const repl = this.replPid > 1;
    const worktree = this.dispatch.worktree?.path;
    return {
      pid: this.record.pid,
      sessionId: this.record.sessionId,
      rendezvousSock: this.rvSockPath ?? this.paths.rendezvousSock,
      startedAt: this.record.startedAt,
      attempt: this.attempt,
      cwd: this.dispatch.cwd,
      dispatch: cappedDispatch(this.dispatch, config.DISPATCH_STRING_MAX, names),
      decModes: [...this.decModes],
      ...(this.procStart !== undefined ? { procStart: this.procStart } : {}),
      ...(ptySock !== undefined ? { ptySock } : {}),
      ...(this.record.messagingSock ? { messagingSock: this.record.messagingSock } : {}),
      ...(this.record.cliVersion ? { cliVersion: this.record.cliVersion } : {}),
      ...(worktree !== undefined ? { worktreePath: worktree } : {}),
      ...(this.phase.kind === "upgrading" ? { pendingRespawn: "upgrade" as const } : {}),
      ...(marks.length > 0 ? { firedInteractiveMarks: marks } : {}),
      ...(this.rvAuth !== undefined ? { rvAuth: this.rvAuth } : {}),
      ...(this.ptyAuth !== undefined ? { ptyAuth: this.ptyAuth } : {}),
      ...(repl ? { replPid: this.replPid } : {}),
      ...(repl && this.replProcStart !== undefined ? { replProcStart: this.replProcStart } : {}),
      ...(Object.keys(this.rosterExtras).length > 0 ? { extras: this.rosterExtras } : {}),
    };
  }

  private sendReply(text: string, nextTurn: boolean): boolean {
    const command: RendezvousCommand = nextTurn
      ? { type: "reply", text, nextTurn }
      : { type: "reply", text };
    return this.rv?.send(command) ?? false;
  }

  /** Błąd sondy jest traktowany jak oczekiwanie na wejście. */
  private async isReplWaiting(): Promise<boolean> {
    if (this.replPid <= 1 || this.dispatch.launch.mode === "exec") return false;
    const probe = this.deps.holds;
    if (!probe) return false;
    return probe.replWaiting(this.replPid, this.short).catch(() => true);
  }

  /** Wklejona odpowiedź jest zatwierdzana klawiszem Enter po krótkiej zwłoce. */
  private pasteReply(text: string, exec: boolean): void {
    const delay = this.deps.config.REPLY_ENTER_DELAY_MS;
    this.replyChain = this.replyChain.then(
      () =>
        new Promise<void>((resolve) => {
          this.pty?.write(terminalPayload(text, exec));
          this.deps.clock.setTimeout(() => {
            this.pty?.write("\r");
            resolve();
          }, delay);
        }),
    );
  }

  /**
   * Proces przyjmujący tylko kolejkę dostaje odpowiedź kanałem rendezvous. Drogę dla pozostałych
   * wyznacza stan zadania.
   */
  /**
   * Przekazuje procesowi roboczemu odpowiedź użytkownika. Proces przyjmujący wyłącznie kolejkę
   * otrzymuje odpowiedź kanałem spotkaniowym, a drogę dla pozostałych wyznacza stan zadania.
   *
   * @param text Treść odpowiedzi.
   * @param options Opcje przekazania; pole następnej tury wymusza przekazanie kanałem spotkaniowym.
   * @returns Wartość prawdziwa, gdy odpowiedź została przekazana; w przeciwnym razie wartość fałszywa.
   * @remarks Metoda przekazuje dane do procesu roboczego.
   */
  async reply(text: string, options: { nextTurn?: boolean } = {}): Promise<boolean> {
    const nextTurn = options.nextTurn ?? false;
    this.lastInputAt = this.deps.clock.now();
    if (this.isReplyQueueOnly) {
      const sent = !this.rvRejected && this.rv !== undefined && this.sendReply(text, nextTurn);
      const refusal = queueOnlyRefusal(this.rvRejected, this.rv !== undefined, sent);
      if (refusal) this.log("[bg] " + this.short + ": reply refused: " + refusal);
      return !refusal;
    }
    const job = await this.deps.store.read(this.short);
    const waiting = job?.tempo === "blocked" || (await this.isReplWaiting());
    const exec = this.dispatch.launch.mode === "exec";
    const steps = replySteps({
      hasState: job !== null,
      blocked: waiting || this.record.tempo === "blocked",
      nextTurn,
      exec,
      hasTerminal: this.pty !== undefined,
    });
    for (const step of steps) {
      if (step === "refuse") return false;
      if (step === "rendezvous") {
        if (this.sendReply(text, nextTurn)) return true;
        continue;
      }
      this.pasteReply(text, exec);
      return true;
    }
    return false;
  }

  /** Niezgodny czas startu oznacza, że identyfikator procesu przejął inny proces. */
  private pidRecycled(): boolean {
    if (!this.procStart || !this.record.pid) return false;
    const current = this.deps.process.startTimeNow(this.record.pid);
    return current !== undefined && current !== this.procStart;
  }

  private cancelBackoff(): void {
    this.backoffCancel?.();
    this.backoffCancel = undefined;
    this.backoffSerial++;
  }

  /**
   * Sygnał trafia do pseudoterminala, a bez niego do grupy procesów. Proces bez terminala jest
   * rozliczany od razu, a niezweryfikowany po sprzątnięciu gniazda.
   */
  /**
   * Kończy proces roboczy wybranym sygnałem. Proces zweryfikowany rozliczany jest od razu, a proces
   * niezweryfikowany po oczyszczeniu gniazda.
   *
   * @param signal Sygnał zakończenia; domyślnie sygnał zakończenia łagodnego.
   * @param reason Powód zakończenia.
   * @param detail Opcjonalny szczegół zakończenia.
   * @remarks Metoda wysyła sygnał do procesu i zmienia stan uchwytu.
   */
  kill(signal: KillSignal = "SIGTERM", reason = "killed", detail?: string): void {
    const facts = {
      phase: this.phase,
      unverified: this.unverifiedSock !== undefined,
      hasTerminal: this.pty !== undefined,
      pid: this.record.pid,
      pidRecycled: this.pidRecycled(),
      handoffLatched: this.handoffKill,
    };
    const plan = planKill(facts, signal, reason);
    if (!plan) return;
    this.killOutcome = plan.outcome;
    this.handoffKill = plan.handoff;
    if (detail) this.patch({ detail });
    this.transitionTo(plan.nextPhase);
    this.cancelBackoff();
    if (plan.delivery === "cleanup-unverified") {
      const sock = this.unverifiedSock;
      const cleanup = sock ? this.unverifiedSockets?.kill(sock) : undefined;
      void Promise.resolve(cleanup)
        .catch(() => undefined)
        .finally(() => this.settle(this.killOutcome));
      return;
    }
    if (plan.delivery === "terminal") {
      try {
        this.pty?.kill(signal);
      } catch {
        return;
      }
    }
    if (plan.delivery === "process-group") {
      const process = this.deps.process;
      if (!process.signalGroup(this.record.pid, signal)) process.signal(this.record.pid, signal);
    }
    if (plan.settleNow) this.settle(this.killOutcome);
  }

  /** Zatrzymanie nadzorcy zwalnia zasoby uchwytu, ale nie kończy procesu roboczego. */
  stop(): void {
    const plan = planStop(this.phase, this.killOutcome);
    if ("settle" in plan) this.settle(plan.settle);
    else if ("nextPhase" in plan) this.transitionTo(plan.nextPhase);
    this.cancelBackoff();
    this.clearLiveness();
    this.offData?.dispose();
    this.offExit?.dispose();
    this.execTracker?.dispose();
    this.execTracker = undefined;
    this.pty?.dispose();
    this.pty = undefined;
  }

  private pushRing(chunk: string): void {
    const limit = this.deps.config.STREAM_BUFFER_CHARS;
    this.ring.push(chunk);
    this.ringChars += chunk.length;
    if (this.ringChars <= limit * 1.25 || this.ring.length <= 1) return;
    let dropped = 0;
    let freed = 0;
    while (this.ringChars - freed > limit && dropped < this.ring.length - 1) {
      freed += this.ring[dropped]?.length ?? 0;
      dropped++;
    }
    this.ring.splice(0, dropped);
    this.ringChars -= freed;
    this.ringSpawnMark = Math.max(0, this.ringSpawnMark - dropped);
  }

  private notice(text: string): void {
    const line = dimNotice(text);
    this.pushRing(line);
    this.onStream.emit(line);
  }

  /** Ten sam komunikat następczy nie pojawia się dwa razy z rzędu. */
  private followUpCrashNotice(text: string): void {
    if (this.crashFollowUp === text) return;
    this.crashFollowUp = text;
    this.notice(text);
  }

  /** Gdy tempo przestaje być aktywne, wykonywana jest odroczona zmiana kluczy gniazd. */
  private patch(delta: Partial<WorkerView>): void {
    Object.assign(this.record, delta);
    this.onState.emit(delta);
    const source = this.pendingAuthRekey;
    if (source !== undefined && delta.tempo !== undefined && delta.tempo !== "active") {
      this.retryDeferredRekey(source);
    }
  }

  private crashWith(detail: string, notice?: string): void {
    this.patch({ state: "crashed", detail });
    if (notice !== undefined) this.notice(notice);
    this.settle("crashed");
  }

  /** Rozliczenie jest jednorazowe i ostateczne; kolejne wywołania nie zmieniają stanu. */
  private settle(outcome: string): void {
    if (this.record.outcome) return;
    this.transitionTo({ kind: "retired", outcome });
    this.clearLiveness();
    this.patch({ outcome, settledAt: this.deps.clock.now(), tempo: "idle" });
    this.onSettle.emit(outcome);
  }

  private settleAsOnDisk(job: JobState): void {
    this.settle(outcomeFromDisk(job));
  }

  /** Zadania, którego katalog roboczy zniknął, nie można wznowić. */
  private settleCwdGone(cwd: string = this.dispatch.cwd): void {
    const detail = cwdGoneDetail(cwd);
    this.patch({ state: "crashed", detail });
    this.notice(detail + " — this job cannot be respawned");
    this.settle("crashed");
  }

  private async reattachEnvFromState(): Promise<Record<string, string> | undefined> {
    const job = await this.deps.store.read(this.short).catch(() => null);
    return job ? this.deps.holds?.reattachEnv(job) : undefined;
  }

  private startExecTracker(): void {
    const config = this.deps.config;
    const limits = { trackMs: config.EXEC_TRACK_MS, lineChars: config.EXEC_LINE_CHARS };
    this.execTracker?.dispose();
    this.execTracker = createExecTracker(this.short, this.deps.store, this.deps.clock, limits);
    this.workerReady = true;
  }

  private beginAttempt(): void {
    this.attempt++;
    this.authRekeyFired = false;
    this.pendingAuthRekey = undefined;
    this.workerReady = false;
    this.firedInteractiveMarks = [];
    this.resizeDeferred = false;
    this.ringSpawnMark = this.ring.length;
    this.lastSpawnAt = this.deps.clock.now();
    this.lastExitExternalStop = false;
    this.lastExitOwnCrash = false;
  }

  private async socketsReady(): Promise<boolean> {
    try {
      await this.deps.launch.prepareSockets(this.short);
      return true;
    } catch (failure) {
      if (this.record.outcome) return false;
      const message = describeFailure(failure);
      if (errorCode(failure) === SOCKET_DIRECTORY_NOT_OWNED) {
        const detail = "worker socket directory is not owned by this user — " + message;
        this.crashWith(detail, detail);
        return false;
      }
      this.scheduleRespawn(message);
      return false;
    }
  }

  /** Pierwsza próba korzysta ze zlecenia, a kolejne ze stanu zadania. */
  private async resolveResume(settled: SettledRow | undefined): Promise<ResumeState> {
    const dispatch = this.dispatch;
    const first: ResumePlan = {
      attempt: this.attempt,
      hasMessages: false,
      sessionId: dispatch.sessionId,
      transcriptPath: undefined,
      respawnFlags: dispatch.respawnFlags,
    };
    if (this.attempt <= 1) {
      return {
        plan: first,
        cwd: dispatch.cwd,
        interactiveLineage: false,
        sourceMissing: undefined,
      };
    }
    const launch = this.deps.launch;
    const job = settled?.row ?? (await this.deps.store.read(this.short));
    const sessionId = job?.resumeSessionId ?? dispatch.sessionId;
    const cwd = job?.cwd ?? dispatch.cwd;
    const respawnFlags = settled
      ? settled.row.respawnFlags.filter((flag) => flag !== REPLY_ON_RESUME)
      : (job?.respawnFlags ?? dispatch.respawnFlags);
    const lookup = await launch.findTranscript(sessionId, cwd, job);
    const source = dispatch.launch.mode === "resume" ? dispatch.launch.sessionId : undefined;
    const sourceGone =
      !lookup.hasMessages &&
      source !== undefined &&
      !(await launch.findTranscript(source, cwd, null)).hasMessages;
    return {
      plan: {
        attempt: this.attempt,
        hasMessages: lookup.hasMessages,
        sessionId,
        transcriptPath: lookup.hasMessages ? lookup.path : undefined,
        respawnFlags,
        ...(lookup.holderPid !== undefined && { holderPid: lookup.holderPid }),
      },
      cwd,
      interactiveLineage: job?.interactiveLineage === true,
      sourceMissing: sourceGone ? source : undefined,
    };
  }

  /** Przeszkoda przy uruchomieniu kończy się rozliczeniem ze szczegółem albo ponowną próbą. */
  private async doSpawn(
    reattachEnv?: Record<string, string>,
    afterUpgrade = false,
    settled?: SettledRow,
  ): Promise<void> {
    this.beginAttempt();
    const dispatch = this.dispatch;
    const made = this.jobFolderMade || (dispatch.attachStallRespawns ?? 0) > 0;
    const mode = made ? "mustExist" : "create";
    await this.deps.store.ensureDirectory(this.short, mode).catch(() => {});
    this.jobFolderMade = true;
    const refusal = this.deps.launch.refusal();
    if (refusal) return this.crashWith(refusal, refusal);
    if (!(await this.socketsReady())) return;
    this.deps.store.clearExitCause(this.short);
    const resume = await this.resolveResume(settled);
    this.effectiveCwd = resume.cwd;
    if (this.phase.kind === "retiring" || this.phase.kind === "retired") return;
    if (this.record.outcome) return;
    if (settled && !resume.plan.hasMessages) {
      this.followUpCrashNotice(NOT_RESTARTED_NO_TRANSCRIPT);
      return this.settleAsOnDisk(settled.row);
    }
    const blocked = resumeRefusal(dispatch, resume);
    if (blocked !== undefined) return this.crashWith(blocked);
    const spawn = this.deps.spawnTerminal;
    if (!spawn) return this.crashWith(TERMINAL_UNAVAILABLE_DETAIL);
    const args = buildWorkerArgs(dispatch, resume.plan);
    this.bootedViaResume = bootsViaResume(dispatch, resume.plan, args);
    const resumed = this.attempt > 1 && resume.plan.hasMessages;
    const env = await this.deps.launch.environment({
      dispatch,
      paths: { ...this.paths, rendezvousSock: this.rvSockPath ?? this.paths.rendezvousSock },
      auth: this.socketAuth(),
      reattachEnv,
      resumeInterruptedTurn: !settled && resumed && !afterUpgrade,
      interactiveLineage: resume.interactiveLineage,
      postClearRespawn:
        this.attempt > 1 && !resumed && resume.plan.sessionId !== dispatch.sessionId,
      settledRow: settled !== undefined,
    });
    const terminal = await this.launchTerminal(spawn, args, env, resume.cwd);
    if (terminal) this.afterLaunch(terminal);
  }

  private async launchTerminal(
    spawn: SpawnTerminal,
    args: string[],
    env: Record<string, string>,
    cwd: string,
  ): Promise<TerminalPort | undefined> {
    const dispatch = this.dispatch;
    const launch = dispatch.launch;
    const config = this.deps.config;
    try {
      const target =
        launch.mode === "exec"
          ? { command: launch.cmd, prefixArgs: [] }
          : this.deps.launch.command(dispatch);
      return spawn(target.command, [...target.prefixArgs, ...args], {
        cols: this.ptyCols || (dispatch.cols ?? config.TERMINAL_COLS),
        rows: this.ptyRows || (dispatch.rows ?? config.TERMINAL_ROWS),
        cwd,
        env,
        ptySock: this.ptySockPath ?? this.paths.ptySock,
        short: this.short,
        ptyAuth: this.socketAuth().ptyAuth,
      });
    } catch (failure) {
      await this.onSpawnFailure(failure, cwd);
      return undefined;
    }
  }

  /** Brak katalogu, pliku wykonywalnego lub praw kończy się rozliczeniem; inne błędy są ponawiane. */
  private async onSpawnFailure(failure: unknown, cwd: string): Promise<void> {
    const launchPort = this.deps.launch;
    const launch = this.dispatch.launch;
    const code = errorCode(failure);
    const launcher = launchPort.wrapper();
    const exec = launch.mode === "exec";
    const missing = code === "ENOENT";
    const cwdExists = missing ? await launchPort.directoryExists(cwd) : true;
    const probeBinary = missing && !launcher && !exec;
    const binaryGone = probeBinary ? !(await launchPort.binaryExists()) : false;
    const action = classifySpawnFailure({
      code,
      message: describeFailure(failure),
      launcher,
      exec,
      command: launch.mode === "exec" ? launch.cmd : "",
      cwdExists,
      binaryGone,
    });
    if (action.kind === "respawn") return this.scheduleRespawn(action.detail);
    if (this.record.outcome) return;
    if (action.kind === "cwd-gone") return this.settleCwdGone(cwd);
    this.crashWith(action.detail, action.detail);
  }

  /** Identyfikator procesu jest potwierdzany jego czasem startu. */
  private afterLaunch(terminal: TerminalPort): void {
    if (this.dispatch.launch.mode === "exec") this.startExecTracker();
    this.wirePty(terminal);
    this.rv?.close();
    this.rv = undefined;
    this.lastRvHeartbeat = undefined;
    this.stalledLogged = false;
    this.connectRv();
    this.patch({
      pid: terminal.pid,
      attempt: this.attempt,
      state: this.attempt > 1 ? "resuming" : "running",
      detail: "",
      cliVersion: this.deps.daemonVersion,
    });
    void this.deps.process.startTime(terminal.pid).then((procStart) => {
      if (!procStart || this.record.pid !== terminal.pid) return;
      if (this.isDetached || this.record.outcome) return;
      this.procStart = procStart;
      this.patch({ pid: terminal.pid });
    });
  }

  /** Zakończenie procesu jest obsługiwane dokładnie raz. */
  private wirePty(terminal: TerminalPort): void {
    this.pty = terminal;
    this.transitionTo({ kind: "running" });
    this.decModes = [];
    this.offData = terminal.onData((data) => {
      this.execTracker?.feed(data);
      this.pushRing(data);
      this.onStream.emit(data);
    });
    let exited = false;
    this.offExit = terminal.onExit((exit) => {
      if (exited) return;
      exited = true;
      this.offData?.dispose();
      this.execLastLine = this.execTracker?.lastLine;
      this.execTracker?.dispose();
      this.execTracker = undefined;
      this.pty = undefined;
      this.onExit(exit);
    });
  }

  private exitThresholds(): ExitThresholds {
    const config = this.deps.config;
    return {
      fastCrashMs: config.FAST_CRASH_MS,
      fastCrashLimit: config.FAST_CRASH_LIMIT,
      stableUptimeMs: config.STABLE_UPTIME_MS,
      launcherExitMs: config.LAUNCHER_EXIT_MS,
      errorTailChars: config.ERROR_TAIL_CHARS,
      causeDetailChars: config.CAUSE_DETAIL_CHARS,
    };
  }

  private exitFacts(exit: TerminalExit): ExitFacts {
    const config = this.deps.config;
    const now = this.deps.clock.now();
    if (now - this.lastCheckPidAt > config.PID_POLL_GAP_MS) this.hostWokeAt = now;
    const window = config.HOST_WAKE_WINDOW_MS;
    const woke = this.hostWokeAt !== undefined && now - this.hostWokeAt < window;
    const store = this.deps.store;
    const cause = exit.exitCode !== 0 ? store.takeExitCause(this.short) : undefined;
    const cwd = this.effectiveCwd ?? this.dispatch.cwd;
    const launch = this.deps.launch;
    const spare = cause?.startsWith(CAUSE_SPARE_POSTCLAIM) === true;
    return {
      code: exit.exitCode,
      signal: exit.signal,
      phase: this.phase,
      killOutcome: this.killOutcome,
      exec: this.dispatch.launch.mode === "exec",
      workerReady: this.workerReady,
      attempt: this.attempt,
      uptimeMs: this.lastSpawnAt ? now - this.lastSpawnAt : undefined,
      hostWoke: woke,
      fastCrashStreak: this.fastCrashStreak,
      lastExitCause: this.lastExitCause,
      preInitTail: this.workerReady ? undefined : this.preInitErrorTail(),
      launcher: launch.wrapper(),
      hostStderr: exit.hostStderr,
      exitCause: cause,
      causeDetail: cause ? store.takeExitDetail(this.short, cause) : undefined,
      cwd,
      cwdMissing: cause === CAUSE_SETCWD && !launch.directoryExistsNow(cwd),
      spareCwdMissing: spare && !launch.directoryExistsNow(this.dispatch.cwd),
      execLastLine: this.execLastLine,
      lowMemory: launch.lowMemory(),
    };
  }

  /** Odłączony i wycofany uchwyt pomija zakończenie procesu, bo nie odpowiada już za jego wynik. */
  private onExit(exit: TerminalExit): void {
    if (this.isDetached || this.phase.kind === "retired") return;
    const thresholds = this.exitThresholds();
    const facts = this.exitFacts(exit);
    const accounting = accountExit(facts, thresholds);
    this.fastCrashStreak = accounting.fastCrashStreak;
    this.lastExitCause = accounting.lastExitCause;
    this.lastExitExternalStop = accounting.externalStop;
    this.lastExitOwnCrash = accounting.ownCrash;
    this.applyExit(decideExit(facts, accounting, thresholds));
  }

  private applyExit(action: ExitAction): void {
    if (action.kind === "upgrade-respawn") return this.respawnAfterUpgrade();
    if (action.kind === "cwd-gone") {
      return this.settleCwdGone(action.via === "spare" ? this.dispatch.cwd : action.cwd);
    }
    if (action.kind === "respawn") {
      if (action.resetAttempt) this.attempt = 1;
      return this.scheduleRespawn(action.detail, action.notice);
    }
    this.applySettle(action);
  }

  private applySettle(action: SettleAction): void {
    if (action.sessionIdTaken) this.sessionIdTakenLatch = true;
    if (action.patch) this.patch(action.patch);
    if (action.notice !== undefined) this.notice(action.notice);
    this.settle(action.outcome);
  }

  private respawnAfterUpgrade(): void {
    this.transitionTo({ kind: "spawning" });
    this.attempt = 1;
    this.fastCrashStreak = 0;
    this.lastExitCause = undefined;
    this.patch({ pid: 0, state: "starting", detail: "upgrading" });
    this.procStart = undefined;
    void this.reattachEnvFromState()
      .then((env) => this.doSpawn(env, true))
      .catch(() => undefined);
  }

  /** Po wyczerpaniu prób proces jest rozliczany jako awaria; wcześniej sprawdzana jest zasadność startu. */
  private scheduleRespawn(detail: string, notice: string = detail): void {
    const config = this.deps.config;
    if (this.attempt >= config.RESPAWN_ATTEMPT_LIMIT) {
      this.patch({ state: "crashed", detail });
      return this.settle("crashed");
    }
    if (this.phase.kind === "running") this.transitionTo({ kind: "spawning" });
    this.patch({ pid: 0, state: "crashed", detail: detail + RESPAWNING_SUFFIX });
    this.procStart = undefined;
    this.notice("worker crashed (" + notice + ")");
    this.crashFollowUp = undefined;
    this.armBackoff(config.RESPAWN_BACKOFF_MS);
    void this.doSpawnUnlessSettledOnDisk(true).catch(() => undefined);
  }

  /** Nowe odliczenie do ponownego startu zastępuje poprzednie. */
  private armBackoff(ms: number): void {
    this.backoffCancel?.();
    this.backoffSerial++;
    this.backoffCancel = this.deps.clock.setTimeout(
      () => {
        this.backoffCancel = undefined;
        this.backoffSerial++;
        if (this.phase.kind === "retiring" || this.phase.kind === "retired") return;
        void this.doSpawnUnlessSettledOnDisk().catch(() => undefined);
      },
      ms,
      { unref: true },
    );
  }

  /** Wynik jest odrzucany, gdy w trakcie odczytu stanu proces rozliczono lub zastąpiono odliczanie. */
  private async doSpawnUnlessSettledOnDisk(probeOnly = false): Promise<void> {
    const serial = this.backoffSerial;
    const config = this.deps.config;
    const store = this.deps.store;
    const guard = config.REVIVAL_GUARD;
    const strict = guard ? await store.readStrict(this.short).catch(() => null) : null;
    const loose =
      guard && !probeOnly ? await store.read(this.short).catch(() => undefined) : undefined;
    const job = strict ?? loose;
    const mayNeedPins = strict !== null && this.lastExitOwnCrash;
    const pins = mayNeedPins ? await store.pinned().catch(() => undefined) : undefined;
    if (this.record.outcome || this.backoffSerial !== serial) return;
    if (this.phase.kind === "retiring" || this.phase.kind === "retired") return;
    const step = respawnGate(
      {
        probeOnly,
        revivalGuard: guard,
        strictReadOk: strict !== null,
        job,
        lastExitOwnCrash: this.lastExitOwnCrash,
        lastExitExternalStop: this.lastExitExternalStop,
        settledCrashRestart: config.SETTLED_CRASH_RESTART,
        heldOnGateway: this.heldOnGateway,
        heldOnSignIn: this.heldOnSignIn,
        attachers: this.attachers.size,
        pinned: pins?.has(this.short) ?? false,
        attempt: this.attempt,
        workerReady: this.workerReady,
        crashFollowUp: this.crashFollowUp,
      },
      {
        settledRestartLimit: config.SETTLED_RESTART_LIMIT,
        probeMs: config.RESPAWN_PROBE_MS,
        backoffMs: config.RESPAWN_BACKOFF_MS,
      },
    );
    return this.applyRespawnStep(step);
  }

  private applyRespawnStep(step: RespawnStep): Promise<void> | void {
    if (step.kind === "none") return;
    if (step.kind === "notice") {
      this.followUpCrashNotice(step.notice);
      if (step.probeAgainMs !== undefined) this.armBackoff(step.probeAgainMs);
      return;
    }
    if (step.kind === "settle-on-disk") {
      this.followUpCrashNotice(step.notice);
      return this.settleAsOnDisk(step.job);
    }
    if (step.kind === "settle") {
      this.patch({ state: step.state, detail: step.detail });
      if (step.notice !== undefined) this.notice(step.notice);
      return this.settle(step.outcome);
    }
    if (step.notice !== undefined) this.followUpCrashNotice(step.notice);
    return this.doSpawn(undefined, false, step.settled);
  }

  /** Polecenie nie ma kanału rendezvous, więc dostaje samą sondę procesu. */
  private connectRv(): void {
    if (this.rv || this.isDetached || this.record.outcome) return;
    const connect = this.deps.connectRendezvous;
    if (this.dispatch.launch.mode !== "exec" && connect) {
      this.rv = connect(
        this.rvSockPath ?? this.paths.rendezvousSock,
        {
          onMessage: (message) => this.onRendezvousMessage(message),
          onDisconnect: () => void this.checkPid(),
          onConnect: () => this.onRendezvousConnect(),
        },
        this.rvAuth,
      );
    }
    this.startPidPoll();
  }

  private onRendezvousMessage(message: RendezvousMessage): void {
    switch (message.type) {
      case "heartbeat":
        this.lastRvHeartbeat = this.deps.clock.now();
        return;
      case "auth-rejected":
      case "reply-rejected":
        this.rvRejected = true;
        this.rekeyForAuthMismatch(
          message.type === "auth-rejected" ? "rv-auth-rejected" : "rv-reply-rejected",
        );
        return;
      case "done":
        return this.settle(message.outcome);
      case "state":
        return this.patch(message.patch as Partial<WorkerView>);
      case "detach-request":
        return this.onDetachRequest.emit(message.msg, message.broadcast === true);
      case "repaint-done":
        return this.onRepaintDone.emit();
      case "interactive-mark":
        return this.noteInteractiveMark(message.mark);
    }
  }

  /** Zapamiętywane są znaczniki w liczbie ograniczonej konfiguracją, po jednym każdego rodzaju. */
  private noteInteractiveMark(mark: InteractiveMark | undefined): void {
    if (!mark) {
      this.log("[bg " + this.short + "] dropped malformed rv interactive-mark frame");
      return;
    }
    const marks = this.firedInteractiveMarks;
    const fresh = !marks.some((known) => known.kind === mark.kind);
    if (marks.length < this.deps.config.MARKS_KEPT && fresh) {
      marks.push(mark);
      if (this.record.pid) this.onState.emit({ pid: this.record.pid });
    }
    this.onInteractiveMark.emit(mark);
  }

  /** Po połączeniu rendezvous proces jest gotowy, więc wykonywana jest odroczona zmiana rozmiaru. */
  private onRendezvousConnect(): void {
    this.workerReady = true;
    this.rvRejected = false;
    if (this.resizeDeferred) {
      this.resizeDeferred = false;
      this.resize(this.ptyCols, this.ptyRows);
    }
    const last = [...this.attachers.values()].at(-1);
    this.rv?.send({ type: "attacher-caps", caps: last?.caps ?? null });
  }

  private startPidPoll(): void {
    if (this.pidPollCancel) return;
    this.lastCheckPidAt = this.deps.clock.now();
    const every = this.deps.config.PID_POLL_MS;
    this.pidPollCancel = repeatEvery(this.deps.clock, every, () => void this.checkPid(true));
  }

  private clearLiveness(): void {
    this.pidPollCancel?.();
    this.pidPollCancel = undefined;
    this.rv?.close();
    this.rv = undefined;
    this.lastRvHeartbeat = undefined;
    this.stalledLogged = false;
  }

  /**
   * Rozlicza proces roboczy jako nieudany, gdy proces hosta pseudoterminala zakończył się bez zebrania.
   *
   * @param context Opis kontekstu wywołania używany w szczegółach stanu.
   * @returns Wartość prawdziwa, gdy proces został rozliczony jako nieudany; w przeciwnym razie fałszywa.
   * @remarks Metoda może rozliczyć proces roboczy i zmienić stan uchwytu.
   */
  async failIfHostExited(context: string): Promise<boolean> {
    const pid = this.record.pid;
    const applies = (): boolean =>
      hostCheckApplies(this.record.pid, !!this.record.outcome, this.isKilling, !!this.pty);
    if (!applies()) return false;
    if (!(await this.deps.process.exitedUnreaped(pid))) return false;
    if (!applies() || this.record.pid !== pid) return false;
    this.log("bg: " + this.short + " pty host pid=" + pid + " has exited via=" + context);
    this.kill("SIGKILL", "failed", hostDeathDetail(this.dispatch.launch.mode === "exec"));
    return true;
  }

  /** Zastój pulsu jest zgłaszany tylko dla procesu, który według stanu nadal pracuje. */
  private async noteStall(woke: boolean): Promise<void> {
    const beat = this.lastRvHeartbeat;
    const limit = this.deps.config.HEARTBEAT_STALL_MS;
    if (woke || this.stalledLogged || beat === undefined) return;
    if (this.deps.clock.now() - beat <= limit) return;
    const job = await this.deps.store.read(this.short);
    if (this.stalledLogged || (job?.tempo ?? this.record.tempo) !== "active") return;
    this.stalledLogged = true;
    this.log("[bg] worker " + this.short + ": rendezvous heartbeat stalled");
  }

  /** Długa przerwa między sondami oznacza wybudzenie hosta, a nie awarię procesu. */
  private async checkPid(fromPoll = false): Promise<void> {
    const config = this.deps.config;
    const now = this.deps.clock.now();
    const woke = now - this.lastCheckPidAt > config.PID_POLL_GAP_MS;
    this.lastCheckPidAt = now;
    if (woke) this.hostWokeAt = now;
    const pid = this.record.pid;
    if (this.record.outcome || !pid) return;
    if (woke && this.lastRvHeartbeat !== undefined) this.lastRvHeartbeat = now;
    const vanished = this.isKilling ? "killed" : "crashed";
    if (!this.pty) {
      const probe = this.deps.process.probe(pid);
      if (probe === "gone") this.settle(vanished);
      if (probe !== "alive") return;
    }
    await this.noteStall(woke);
    if (this.pty) {
      await this.failIfHostExited("poll");
      return;
    }
    if (fromPoll && this.pidPollTick++ % config.PID_RECYCLE_EVERY !== 0) return;
    const current = await this.deps.process.startTime(pid);
    const recycled = !!this.procStart && current !== undefined && current !== this.procStart;
    if (!recycled || this.record.outcome || this.pty) return;
    this.settle(this.isKilling ? "killed" : "crashed");
  }
}

interface ResumeState {
  plan: ResumePlan;
  cwd: string;
  interactiveLineage: boolean;
  sourceMissing: string | undefined;
}

/** Brak sesji źródłowej albo sesja otwarta w innym procesie kończy uruchomienie ze szczegółem. */
function resumeRefusal(dispatch: Dispatch, resume: ResumeState): string | undefined {
  if (resume.sourceMissing !== undefined) return "source session " + resume.sourceMissing + " not found";
  const conflict = resumeConflict(dispatch, resume.plan);
  return conflict === undefined ? undefined : formatDaemonError(conflict.errorCode, undefined, conflict.error);
}

export { JobWorker };
export type {
  JobConfig,
  WorkerVia,
  WorkerView,
  WorkerDeps,
  SpareWorker,
  SettledRow,
  StaleRespawnResult,
  RekeySource,
};

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
