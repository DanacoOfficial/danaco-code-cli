// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł uchwytu workera w tle. Odpowiada za pełny cykl życia jednego workera prowadzonego przez
// nadzorcę: cztery drogi powstania uchwytu, uruchomienie procesu w terminalu, strumień wyjścia,
// reakcję na wyjście procesu, ponowne uruchamianie z odstępem, wycofanie, zabicie, odpowiedzi
// użytkownika, sondy żywotności oraz wpis workera do rejestru.

import { createSignal } from "../shared/index.ts";
import type { Clock, Signal } from "../shared/index.ts";
import type { Attacher, HandleRecord, WorkerHandle } from "./control-server.ts";
import type { Dispatch, KillSignal } from "./daemon-protocol.ts";
import { createExecTracker, repeatEvery } from "./exec-tracker.ts";
import type { ExecTracker } from "./exec-tracker.ts";
import { RESPAWNING_SUFFIX } from "./job-state.ts";
import type { JobState } from "./job-state.ts";
import type { readJobConfig } from "./keys.ts";
import type { InteractiveMark, WorkerRecord } from "./roster.ts";
import { isNewerVersion, isOtherChannel, versionAtLeast } from "./versions.ts";
import type { VersionGate } from "./versions.ts";
import { accountExit, cleanText, decideExit } from "./worker-exit.ts";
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

// --- Typy uchwytu ---
/** Wartości grupy zadań w tle używane przez uchwyt jako progi i przełączniki. */
type JobConfig = ReturnType<typeof readJobConfig>;

/** Droga, którą powstał uchwyt: zimny start, worker zapasowy albo adopcja z rejestru. */
type WorkerVia = "cold" | "spare" | "adopted";

/** Rekord workera widoczny dla serwera sterującego i subskrybentów zmian stanu. */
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

/** Zależności uchwytu: zegar, progi, wersja nadzorcy, porty i źródło znaczników gniazd. */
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

/** Worker zapasowy przejmowany przez zlecenie: proces, gniazdo terminala i jego znacznik. */
interface SpareWorker {
  pid: number;
  ptySockPath: string;
  ptyAuth?: string;
}

/** Rozliczony wiersz stanu, mimo którego worker startuje ponownie, z powodem tego startu. */
interface SettledRow {
  row: JobState;
  neededBy: RestartNeed;
}

/** Wynik próby ponownego uruchomienia przestarzałej wersji workera. */
type StaleRespawnResult = { respawned: true } | { respawned: false; reason: string };

/** Źródło wykrycia niezgodności znaczników gniazd, po której worker jest ponownie kluczowany. */
type RekeySource =
  | "pty-auth-required"
  | "rv-auth-rejected"
  | "rv-reply-rejected"
  | "missing-at-adopt";

/** Wersja, od której worker przyjmuje odpowiedzi wyłącznie kolejką rendezvous. */
const REPLY_QUEUE_SINCE: VersionGate = { release: "1.1.0", commitMs: 0 };

/** Wersja, od której worker zgłasza zaparkowanie bezczynnego forka. */
const PARKING_SINCE: VersionGate = { release: "1.1.0", commitMs: 0 };

/** Szczegół stanu workera adoptowanego po poprzednim nadzorcy. */
const ADOPTED_DETAIL = "adopted from previous supervisor";

/** Szczegół stanu workera adoptowanego bez możliwości potwierdzenia jego pid. */
const UNVERIFIED_DETAIL = "adopted (pid unverifiable; tracking via pty.sock)";

/** Kod błędu katalogu gniazd, który nie należy do użytkownika nadzorcy. */
const SOCKET_DIRECTORY_NOT_OWNED = "ENOTOWNED";

/** Zwraca opis błędu jako tekst. */
function describeFailure(failure: unknown): string {
  return failure instanceof Error ? failure.message : String(failure);
}

// --- Uchwyt workera ---
/**
 * Uchwyt jednego workera w tle. Prowadzi fazę życia, rekord widoczny dla klientów, terminal i
 * kanał rendezvous; wszystkie decyzje bierze z modułów decyzyjnych, a świat zewnętrzny widzi
 * wyłącznie przez porty.
 */
class JobWorker implements WorkerHandle {
  /** Zlecenie, z którego powstał worker. */
  readonly dispatch: Dispatch;

  /** Droga powstania uchwytu. */
  readonly via: WorkerVia;

  /** Rekord workera widoczny na zewnątrz. */
  readonly record: WorkerView;

  /** Klienci dołączeni do terminala workera. */
  readonly attachers = new Map<string, Attacher>();

  /** Sygnał kolejnych fragmentów strumienia terminala. */
  readonly onStream: Signal<[string]> = createSignal<[string]>();

  /** Sygnał zmian rekordu workera. */
  readonly onState: Signal<[Partial<WorkerView>]> = createSignal<[Partial<WorkerView>]>();

  /** Sygnał rozliczenia workera z wynikiem. */
  readonly onSettle: Signal<[string]> = createSignal<[string]>();

  /** Sygnał zakończenia odmalowania zgłoszonego przez workera. */
  readonly onRepaintDone: Signal<[]> = createSignal<[]>();

  /** Sygnał prośby workera o odłączenie klientów: treść i znacznik rozgłoszenia. */
  readonly onDetachRequest: Signal<[string, boolean]> = createSignal<[string, boolean]>();

  /** Sygnał znacznika interaktywności zgłoszonego przez workera. */
  readonly onInteractiveMark: Signal<[InteractiveMark]> = createSignal<[InteractiveMark]>();

  /** Zależności uchwytu. */
  private readonly deps: WorkerDeps;

  /** Ścieżki workera: katalog zadania i domyślne gniazda. */
  private readonly paths: WorkerPaths;

  /** Faza życia workera. */
  private phase: WorkerPhase = { kind: "spawning" };

  /** Terminal workera; brak oznacza, że proces nie jest podłączony. */
  private pty: TerminalPort | undefined;

  /** Subskrypcja strumienia terminala. */
  private offData: Disposable | undefined;

  /** Subskrypcja wyjścia procesu terminala. */
  private offExit: Disposable | undefined;

  /** Klient rendezvous workera. */
  private rv: RendezvousPort | undefined;

  /** Znacznik odrzucenia uwierzytelnienia przez rendezvous. */
  private rvRejected = false;

  /** Ścieżka gniazda rendezvous, gdy różni się od domyślnej. */
  private rvSockPath: string | undefined;

  /** Ścieżka gniazda terminala, gdy różni się od domyślnej. */
  private ptySockPath: string | undefined;

  /** Znacznik uwierzytelniający rendezvous. */
  private rvAuth: string | undefined;

  /** Znacznik uwierzytelniający terminal. */
  private ptyAuth: string | undefined;

  /** Czas startu procesu workera, którym potwierdza się, że pid nie został przejęty. */
  private procStart: string | undefined;

  /** Pid procesu sesji działającego wewnątrz terminala. */
  private replPid = 0;

  /** Czas startu procesu sesji. */
  private replProcStart: string | undefined;

  /** Szerokość terminala w komórkach. */
  private ptyCols: number;

  /** Wysokość terminala w komórkach. */
  private ptyRows: number;

  /** Tryby terminala przenoszone między nadzorcami przez rejestr. */
  private decModes: number[] = [];

  /** Śledzenie ostatniego wiersza polecenia. */
  private execTracker: ExecTracker | undefined;

  /** Ostatni wiersz polecenia zapamiętany w chwili wyjścia. */
  private execLastLine: string | undefined;

  /** Bufor strumienia terminala. */
  private ring: string[] = [];

  /** Łączna długość bufora strumienia w znakach. */
  private ringChars = 0;

  /** Pozycja w buforze, od której zaczyna się wyjście bieżącej próby. */
  private ringSpawnMark = 0;

  /** Numer próby uruchomienia. */
  private attempt = 0;

  /** Czas ostatniego uruchomienia procesu. */
  private lastSpawnAt = 0;

  /** Znacznik, że katalog zadania został już przygotowany. */
  private jobFolderMade = false;

  /** Seria szybkich awarii z rzędu. */
  private fastCrashStreak = 0;

  /** Znacznik, że ostatnie wyjście było własną awarią workera. */
  private lastExitOwnCrash = false;

  /** Przyczyna ostatniej szybkiej awarii. */
  private lastExitCause: string | undefined;

  /** Znacznik, że ostatnie wyjście wywołał sygnał z zewnątrz. */
  private lastExitExternalStop = false;

  /** Katalog roboczy użyty przy ostatnim uruchomieniu. */
  private effectiveCwd: string | undefined;

  /** Czas, w którym wykryto wybudzenie hosta. */
  private hostWokeAt: number | undefined;

  /** Odwołanie odliczania do ponownego uruchomienia. */
  private backoffCancel: (() => void) | undefined;

  /** Kolejny numer odliczania; pozwala rozpoznać, że odliczanie zostało zastąpione. */
  private backoffSerial = 0;

  /** Ostatni komunikat następczy wpisany do strumienia po awarii. */
  private crashFollowUp: string | undefined;

  /** Odwołanie okresowej sondy procesu. */
  private pidPollCancel: (() => void) | undefined;

  /** Licznik taktów sondy procesu. */
  private pidPollTick = 0;

  /** Czas ostatniej sondy procesu. */
  private lastCheckPidAt: number;

  /** Czas ostatniego pulsu rendezvous. */
  private lastRvHeartbeat: number | undefined;

  /** Znacznik, że zastój pulsu został już zgłoszony. */
  private stalledLogged = false;

  /** Znacznik, że ponowne kluczowanie jest w toku. */
  private authRekeyFired = false;

  /** Liczba wykonanych ponownych kluczowań. */
  private authRekeyCount = 0;

  /** Źródło odroczonego ponownego kluczowania. */
  private pendingAuthRekey: RekeySource | undefined;

  /** Klucze rekordu rejestru nieznane tej wersji, przenoszone do kolejnego zapisu. */
  private rosterExtras: Record<string, unknown> = {};

  /** Gniazdo terminala workera, którego pid nie dało się potwierdzić. */
  private unverifiedSock: string | undefined;

  /** Sonda i sprzątanie gniazda workera bez potwierdzonego pid. */
  private unverifiedSockets: SocketPort | undefined;

  /** Znacznik gotowości workera zgłoszonej przez rendezvous. */
  private workerReady = false;

  /** Zatrzask odrzucenia zajętego identyfikatora sesji. */
  private sessionIdTakenLatch = false;

  /** Znaczniki interaktywności zgłoszone przez workera. */
  private firedInteractiveMarks: InteractiveMark[] = [];

  /** Znacznik startu ze wznowieniem transkryptu. */
  private bootedViaResume = false;

  /** Znacznik odroczonej zmiany rozmiaru terminala. */
  private resizeDeferred = false;

  /** Czas ostatniego wejścia użytkownika. */
  private lastInputAt: number | undefined;

  /** Czas adopcji workera po poprzednim nadzorcy. */
  private adoptedAt: number | undefined;

  /** Znacznik usunięcia katalogu zadania po rozliczeniu. */
  private deleteJobDirOnSettle = false;

  /** Kolejka odpowiedzi wklejanych do terminala jedna po drugiej. */
  private replyChain: Promise<void> = Promise.resolve();

  /** Wynik zapisywany po zabiciu workera. */
  private killOutcome: "failed" | "killed" = "killed";

  /** Zatrzask zabicia w ramach przekazania sesji. */
  private handoffKill = false;

  /**
   * Tworzy uchwyt z rekordem początkowym: bez pid, bez prób, w stanie startu i z intencją
   * zalążka; nadpisania pochodzą z drogi powstania uchwytu.
   */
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

  // --- Drogi powstania uchwytu ---
  /**
   * Zimny start: tworzy uchwyt i uruchamia proces. Start po aktualizacji liczy się jako pierwsza
   * próba i bierze wartości ponownego dołączenia ze stanu zadania.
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
   * Przejęcie workera zapasowego: uchwyt dostaje jego pid i terminal, liczy pierwszą próbę i od
   * razu pracuje; pid jest potwierdzany czasem startu procesu.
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
   * Adopcja workera z rejestru poprzedniego nadzorcy. Zwraca `null`, gdy proces nie żyje albo jego
   * czas startu nie zgadza się z rejestrem. Worker bez gniazda terminala jest oznaczany jako
   * starszego typu; zapisana aktualizacja w toku jest dokańczana, a brak znaczników gniazd
   * prowadzi do ponownego kluczowania.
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
   * Adopcja workera, którego pid nie da się potwierdzić. Uchwyt śledzi go wyłącznie przez gniazdo
   * terminala: gdy gniazdo zniknie, a uchwyt nadal jest w fazie startu, rozlicza się jako awaria.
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

  /** Przenosi do uchwytu pola rekordu rejestru: próbę, proces, gniazda, znaczniki i tryby. */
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

  /** Podłącza terminal adoptowanego workera; niezgodność znacznika zgłasza do kluczowania. */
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

  /** Zwraca, czy zapisaną aktualizację wolno dokończyć: wersja nie nowsza, ten sam kanał. */
  private canFinishUpgrade(workerVersion: string | undefined): boolean {
    const daemon = this.deps.daemonVersion;
    if (workerVersion && isNewerVersion(workerVersion, daemon)) return false;
    if (isOtherChannel(workerVersion, daemon)) return false;
    return !this.heldOnGateway && !this.heldOnSignIn;
  }

  // --- Cechy wyprowadzane ze stanu uchwytu ---
  /** Worker jest zabijany. */
  get isKilling(): boolean {
    return isKillingPhase(this.phase);
  }

  /** Worker został zabity w ramach przekazania sesji. */
  get isHandoffKill(): boolean {
    return this.handoffKill;
  }

  /** Worker jest łagodnie wycofywany. */
  get isRetiring(): boolean {
    return isRetiringPhase(this.phase);
  }

  /** Worker jest w trakcie aktualizacji wersji. */
  get isUpgrading(): boolean {
    return this.phase.kind === "upgrading";
  }

  /** Worker jeszcze startuje: nie ma wyniku i albo się aktualizuje, albo nie zgłosił gotowości. */
  get isBooting(): boolean {
    return isBootingWorker(this.phase, !!this.record.outcome, this.workerReady);
  }

  /** Worker czeka na uruchomienie procesu. */
  get isSpawnPending(): boolean {
    return this.phase.kind === "spawning";
  }

  /** Worker został odłączony przy zatrzymaniu nadzorcy. */
  get isDetached(): boolean {
    return isDetachedPhase(this.phase);
  }

  /** Worker jest śledzony bez potwierdzonego pid. */
  get isUnverified(): boolean {
    return this.unverifiedSock !== undefined;
  }

  /** Worker jest w trakcie zmiany: nie pracuje, nie ma terminala albo nie ma pid. */
  get isTransitioning(): boolean {
    return isTransitioningWorker(this.phase, this.pty !== undefined, this.record.pid);
  }

  /** Worker przyjmuje odpowiedzi wyłącznie kolejką rendezvous. */
  get isReplyQueueOnly(): boolean {
    if (this.dispatch.launch.mode === "exec" || !this.deps.config.REPLY_QUEUE_ONLY) return false;
    return versionAtLeast(this.record.cliVersion, REPLY_QUEUE_SINCE, this.deps.daemonVersion);
  }

  /** Wersja workera różni się od wersji nadzorcy. */
  get isVersionStale(): boolean {
    return !!this.record.cliVersion && this.record.cliVersion !== this.deps.daemonVersion;
  }

  /** Ponowne uruchomienie jest wstrzymane przez bramę. */
  get heldOnGateway(): boolean {
    return this.deps.holds?.gateway(this.dispatch) ?? false;
  }

  /** Ponowne uruchomienie jest wstrzymane, bo mogłoby zmienić profil logowania. */
  get heldOnSignIn(): boolean {
    return this.deps.holds?.signIn(this.dispatch, this.dispatch.short) ?? false;
  }

  /** Identyfikator sesji workera został odrzucony jako zajęty. */
  get sessionIdTaken(): boolean {
    return this.sessionIdTakenLatch;
  }

  /** Katalog zadania ma zostać usunięty po rozliczeniu workera. */
  get shouldDeleteJobDir(): boolean {
    return this.deleteJobDirOnSettle;
  }

  /** Worker wystartował ze wznowieniem transkryptu. */
  get resumedTranscript(): boolean {
    return this.bootedViaResume;
  }

  /** Zwraca bieżącą fazę życia workera. */
  getPhase(): WorkerPhase {
    return this.phase;
  }

  /** Wpisuje wiersz do dziennika nadzorcy, o ile dziennik jest podłączony. */
  private log(line: string): void {
    this.deps.log?.(line);
  }

  // --- Przejścia między fazami ---
  /** Zmienia fazę, o ile przejście jest dozwolone; niedozwolone zgłasza i pomija. */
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

  /** Skrót workera. */
  private get short(): string {
    return this.dispatch.short;
  }

  /** Wysyła workerowi SIGTERM przez terminal. */
  private sigtermWorker(): void {
    try {
      this.pty?.kill("SIGTERM");
    } catch {
      return;
    }
  }

  /** Wysyła SIGTERM workerowi, który po okresie łaski nadal się aktualizuje albo wycofuje. */
  private sigtermIfStillLeaving(): void {
    if (needsSigtermAfterGrace(this.phase, !!this.record.outcome)) this.sigtermWorker();
  }

  /**
   * Prosi workera o zakończenie pracy. Prośba idzie kanałem rendezvous; bez niego worker dostaje
   * SIGTERM od razu, a z nim dopiero po okresie łaski, jeśli nadal nie odszedł.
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

  // --- Ponowne uruchomienie przestarzałej wersji ---
  /** Zbiera fakty o workerze potrzebne do decyzji o wymianie przestarzałej wersji. */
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
   * Wymienia worker działający w przestarzałej wersji, o ile jest bezczynny. Odmowy następują w
   * kolejności pierwowzoru, przed odczytem stanu i po nim; przy zgodzie worker przechodzi do
   * aktualizacji i jest proszony o zakończenie pracy.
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

  /** Zwraca, czy zadanie jest zaparkowanym bezczynnym forkiem w rozumieniu tej wersji workera. */
  private isParkedIdleFork(job: JobState): boolean {
    const daemon = this.deps.daemonVersion;
    return isParkedIdleFork(job, versionAtLeast(this.record.cliVersion, PARKING_SINCE, daemon));
  }

  // --- Łagodne wycofanie ---
  /** Zbiera fakty o workerze potrzebne do decyzji o wycofaniu. */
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

  /** Zwraca, czy przestarzałą wersję workera wolno wymienić: nie nowsza i z tego samego kanału. */
  private get staleEligible(): boolean {
    const version = this.record.cliVersion;
    const daemon = this.deps.daemonVersion;
    if (!this.isVersionStale) return false;
    return !(version && isNewerVersion(version, daemon)) && !isOtherChannel(version, daemon);
  }

  /**
   * Wycofuje worker, którego zadanie jest rozliczone albo bezczynne dłużej niż próg. Odmowy
   * następują w kolejności pierwowzoru; przy zgodzie worker przechodzi do łagodnego wycofywania i
   * jest proszony o zakończenie pracy, a pusta sesja traci także katalog zadania.
   */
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

  // --- Ponowne kluczowanie gniazd ---
  /** Reaguje na odrzucenie znacznika przez terminal: polecenie zostaje, sesja jest kluczowana. */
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
   * Rozpoczyna ponowne kluczowanie po niezgodności znaczników gniazd. Odmawia, gdy kluczowanie już
   * trwa, wyczerpano limit, worker nie pracuje, ma wynik albo jest poleceniem. Rozliczonego
   * workera zostawia do wycofania, pracującego odracza, a pozostałe uruchamia ponownie.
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

  /** Wykonuje ponowne kluczowanie: worker przechodzi do aktualizacji i dostaje SIGTERM. */
  private fireAuthRekey(): void {
    this.pendingAuthRekey = undefined;
    if (this.phase.kind !== "running" || this.record.outcome) return;
    if (!this.transitionTo({ kind: "upgrading" })) return;
    this.authRekeyCount++;
    this.onState.emit({ pid: this.record.pid });
    this.sigtermWorker();
  }

  /** Ponawia odroczone kluczowanie, gdy tempo workera przestało być aktywne. */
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

  // --- Strumień, wejście i rozmiar terminala ---
  /** Zwraca ostatnie fragmenty strumienia terminala; liczba niedodatnia daje listę pustą. */
  tail(lines: number): string[] {
    return lines > 0 ? this.ring.slice(-lines) : [];
  }

  /** Zwraca cały bufor strumienia terminala. */
  ringSnapshot(): readonly string[] {
    return this.ring;
  }

  /** Zwraca tryby terminala przenoszone przez rejestr. */
  decModeSnapshot(): number[] {
    return [...this.decModes];
  }

  /** Pisze do terminala workera i odnotowuje wejście użytkownika. */
  write(data: string): void {
    this.lastInputAt = this.deps.clock.now();
    this.pty?.write(data);
  }

  /** Odnotowuje aktywność użytkownika bez pisania do terminala. */
  noteActivity(): void {
    this.lastInputAt = this.deps.clock.now();
  }

  /** Przesuwa zegary łaski o czas uśpienia hosta, żeby sen nie liczył się jako bezczynność. */
  shiftGraceClocksForward(ms: number): void {
    if (ms <= 0) return;
    this.hostWokeAt = this.deps.clock.now();
    if (this.adoptedAt !== undefined) this.adoptedAt += ms;
    if (this.lastInputAt !== undefined) this.lastInputAt += ms;
  }

  /** Zmienia rozmiar terminala; w systemie Windows przed gotowością workera odracza zmianę. */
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

  /** Zwraca ogon wyjścia bieżącej próby sprzed gotowości workera, oczyszczony i skrócony. */
  private preInitErrorTail(): string | undefined {
    const text = cleanText(this.ring.slice(this.ringSpawnMark).join(""));
    if (!text) return undefined;
    const max = this.deps.config.ERROR_TAIL_CHARS;
    return text.length > max ? "…" + text.slice(-max) : text;
  }

  // --- Wpis do rejestru ---
  /** Zwraca znaczniki uwierzytelniające gniazda, tworząc brakujące. */
  socketAuth(): SocketAuth {
    this.rvAuth ??= this.deps.randomToken();
    this.ptyAuth ??= this.deps.randomToken();
    return { rvAuth: this.rvAuth, ptyAuth: this.ptyAuth };
  }

  /**
   * Buduje rekord workera do rejestru. Worker starszego typu nie ma gniazda terminala, aktualizacja
   * w toku jest zapisywana jako zamiar, a pid sesji tylko wtedy, gdy jest znany.
   */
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

  // --- Odpowiedź użytkownika ---
  /** Wysyła odpowiedź kanałem rendezvous; zwraca, czy worker ją przyjął do kolejki. */
  private sendReply(text: string, nextTurn: boolean): boolean {
    const command: RendezvousCommand = nextTurn
      ? { type: "reply", text, nextTurn }
      : { type: "reply", text };
    return this.rv?.send(command) ?? false;
  }

  /** Zwraca, czy sesja w terminalu czeka na wejście; błąd sondy liczy się jak oczekiwanie. */
  private async isReplWaiting(): Promise<boolean> {
    if (this.replPid <= 1 || this.dispatch.launch.mode === "exec") return false;
    const probe = this.deps.holds;
    if (!probe) return false;
    return probe.replWaiting(this.replPid, this.short).catch(() => true);
  }

  /** Wkleja odpowiedź do terminala i po krótkiej zwłoce zatwierdza ją klawiszem Enter. */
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
   * Przekazuje odpowiedź użytkownika workerowi. Worker przyjmujący tylko kolejkę dostaje ją
   * kanałem rendezvous albo odmawia z powodem; pozostałe idą kolejno drogami wyznaczonymi przez
   * stan zadania: rendezvous, wklejenie do terminala albo odmowa.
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

  // --- Zabicie i zatrzymanie ---
  /** Zwraca, czy pid workera należy już do innego procesu. */
  private pidRecycled(): boolean {
    if (!this.procStart || !this.record.pid) return false;
    const current = this.deps.process.startTimeNow(this.record.pid);
    return current !== undefined && current !== this.procStart;
  }

  /** Odwołuje odliczanie do ponownego uruchomienia. */
  private cancelBackoff(): void {
    this.backoffCancel?.();
    this.backoffCancel = undefined;
    this.backoffSerial++;
  }

  /**
   * Zabija worker. Zapisuje wynik zabicia i opcjonalny szczegół, przechodzi do zbierania i
   * odwołuje ponowne uruchomienie. Sygnał idzie do terminala, a bez terminala do grupy procesów;
   * worker bez terminala rozlicza się od razu, a niezweryfikowany po posprzątaniu gniazda.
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

  /**
   * Zatrzymuje uchwyt przy zatrzymaniu nadzorcy. Zbierany worker rozlicza się wynikiem zabicia,
   * wycofywany jako ukończony, a żywy zostaje odłączony; uchwyt zwalnia sondy, subskrypcje i
   * terminal, nie zabijając procesu workera.
   */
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

  // --- Komunikaty w strumieniu i zmiany rekordu ---
  /** Dopisuje fragment do bufora strumienia; ponad limit z zapasem przycina bufor do limitu. */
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

  /** Wpisuje komunikat nadzorcy do bufora i do strumienia terminala. */
  private notice(text: string): void {
    const line = dimNotice(text);
    this.pushRing(line);
    this.onStream.emit(line);
  }

  /** Wpisuje komunikat następczy po awarii; ten sam komunikat nie pojawia się dwa razy z rzędu. */
  private followUpCrashNotice(text: string): void {
    if (this.crashFollowUp === text) return;
    this.crashFollowUp = text;
    this.notice(text);
  }

  /**
   * Scala zmianę z rekordem workera i ogłasza ją subskrybentom. Gdy tempo przestaje być aktywne,
   * ponawia odroczone kluczowanie gniazd.
   */
  private patch(delta: Partial<WorkerView>): void {
    Object.assign(this.record, delta);
    this.onState.emit(delta);
    const source = this.pendingAuthRekey;
    if (source !== undefined && delta.tempo !== undefined && delta.tempo !== "active") {
      this.retryDeferredRekey(source);
    }
  }

  /** Rozlicza worker jako awarię ze szczegółem; komunikat trafia też do strumienia, gdy podany. */
  private crashWith(detail: string, notice?: string): void {
    this.patch({ state: "crashed", detail });
    if (notice !== undefined) this.notice(notice);
    this.settle("crashed");
  }

  /**
   * Rozlicza worker: raz i ostatecznie. Przechodzi do fazy wycofanej, zatrzymuje sondy, zapisuje
   * wynik z czasem rozliczenia i tempem bezczynnym, po czym ogłasza rozliczenie.
   */
  private settle(outcome: string): void {
    if (this.record.outcome) return;
    this.transitionTo({ kind: "retired", outcome });
    this.clearLiveness();
    this.patch({ outcome, settledAt: this.deps.clock.now(), tempo: "idle" });
    this.onSettle.emit(outcome);
  }

  /** Rozlicza worker wynikiem odpowiadającym stanowi zapisanemu na dysku. */
  private settleAsOnDisk(job: JobState): void {
    this.settle(outcomeFromDisk(job));
  }

  /** Rozlicza worker, którego katalog roboczy zniknął; takiego zadania nie da się wznowić. */
  private settleCwdGone(cwd: string = this.dispatch.cwd): void {
    const detail = cwdGoneDetail(cwd);
    this.patch({ state: "crashed", detail });
    this.notice(detail + " — this job cannot be respawned");
    this.settle("crashed");
  }

  // --- Uruchomienie procesu ---
  /** Odczytuje ze stanu zadania wartości ponownego dołączenia do mostu sesji. */
  private async reattachEnvFromState(): Promise<Record<string, string> | undefined> {
    const job = await this.deps.store.read(this.short).catch(() => null);
    return job ? this.deps.holds?.reattachEnv(job) : undefined;
  }

  /** Uruchamia śledzenie polecenia; polecenie jest gotowe od chwili startu. */
  private startExecTracker(): void {
    const config = this.deps.config;
    const limits = { trackMs: config.EXEC_TRACK_MS, lineChars: config.EXEC_LINE_CHARS };
    this.execTracker?.dispose();
    this.execTracker = createExecTracker(this.short, this.deps.store, this.deps.clock, limits);
    this.workerReady = true;
  }

  /** Otwiera kolejną próbę: podnosi licznik i zeruje znaczniki poprzedniej próby. */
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

  /** Przygotowuje gniazda workera; błąd rozlicza worker albo prowadzi do ponowienia. */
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

  /**
   * Ustala dane wznowienia. Pierwsza próba startuje ze zlecenia; kolejne biorą sesję, flagi i
   * katalog ze stanu zadania, szukają transkryptu i sprawdzają, czy sesja źródłowa nadal istnieje.
   */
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
      ? settled.row.respawnFlags.filter((flag) => flag !== "--reply-on-resume")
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
      },
      cwd,
      interactiveLineage: job?.interactiveLineage === true,
      sourceMissing: sourceGone ? source : undefined,
    };
  }

  /**
   * Uruchamia proces workera. Otwiera próbę, przygotowuje katalog zadania i gniazda, ustala dane
   * wznowienia, buduje argumenty i środowisko, po czym startuje terminal. Każda przeszkoda kończy
   * się rozliczeniem ze szczegółem albo zaplanowaniem ponownej próby.
   */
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
    if (resume.sourceMissing !== undefined) {
      return this.crashWith("source session " + resume.sourceMissing + " not found");
    }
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

  /** Startuje terminal z procesem workera; błąd uruchomienia przekazuje do rozpoznania. */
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

  /**
   * Rozpoznaje błąd uruchomienia procesu: zniknięcie katalogu roboczego, brak pliku wykonywalnego
   * albo launchera i brak praw kończą się rozliczeniem, a każdy inny błąd ponowną próbą.
   */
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

  /**
   * Domyka udany start: podłącza terminal, otwiera nowy kanał rendezvous, zapisuje pid, numer
   * próby i stan, a pid potwierdza czasem startu procesu.
   */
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

  /**
   * Podłącza terminal do uchwytu: worker przechodzi do pracy, wyjście trafia do bufora i do
   * subskrybentów, a wyjście procesu jest obsługiwane dokładnie raz.
   */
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

  // --- Wyjście procesu ---
  /** Zwraca progi rachunku awarii z konfiguracji zadań w tle. */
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

  /** Zbiera fakty o wyjściu procesu: czasy, przyczynę zapisaną przez workera i stan katalogów. */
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
    const spare = cause?.startsWith("spare_postclaim:") === true;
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
      cwdMissing: cause === "setcwd" && !launch.directoryExistsNow(cwd),
      spareCwdMissing: spare && !launch.directoryExistsNow(this.dispatch.cwd),
      execLastLine: this.execLastLine,
      lowMemory: launch.lowMemory(),
    };
  }

  /**
   * Obsługuje wyjście procesu workera. Odłączony i wycofany uchwyt je pomija; w pozostałych razach
   * prowadzi rachunek awarii i wykonuje reakcję wybraną przez moduł decyzji.
   */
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

  /** Wykonuje reakcję na wyjście procesu. */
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

  /** Wykonuje rozliczenie po wyjściu: zatrzask, zmiana rekordu, komunikat i wynik. */
  private applySettle(action: SettleAction): void {
    if (action.sessionIdTaken) this.sessionIdTakenLatch = true;
    if (action.patch) this.patch(action.patch);
    if (action.notice !== undefined) this.notice(action.notice);
    this.settle(action.outcome);
  }

  /** Startuje worker ponownie po aktualizacji: od pierwszej próby i z czystym rachunkiem awarii. */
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

  // --- Ponowne uruchamianie po awarii ---
  /**
   * Planuje ponowne uruchomienie po awarii. Po wyczerpaniu prób rozlicza worker jako awarię; w
   * przeciwnym razie wraca do fazy startu, zapisuje stan awarii z dopiskiem o ponownym starcie,
   * uzbraja odliczanie i od razu sonduje, czy start w ogóle ma sens.
   */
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

  /** Uzbraja odliczanie do ponownego startu; poprzednie odliczanie zostaje zastąpione. */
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

  /**
   * Startuje worker ponownie, chyba że stan na dysku mówi, że nie należy. Sonda tylko zapowiada
   * decyzję komunikatem; właściwe wywołanie rozlicza worker albo go uruchamia. Wynik jest
   * porzucany, gdy w trakcie odczytu worker został rozliczony albo odliczanie zastąpiono.
   */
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

  /** Wykonuje krok wybrany przez bramkę ponownego uruchomienia. */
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

  // --- Kanał rendezvous ---
  /**
   * Łączy się z kanałem rendezvous workera i uruchamia sondę procesu. Polecenie nie ma kanału
   * rendezvous, więc dostaje samą sondę; odłączony albo rozliczony uchwyt nie łączy się wcale.
   */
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

  /** Obsługuje komunikat workera: puls, odrzucenie znacznika, wynik, stan i zdarzenia terminala. */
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

  /** Zapamiętuje znacznik interaktywności: najwyżej dwa i najwyżej jeden każdego rodzaju. */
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

  /** Po połączeniu rendezvous worker jest gotowy: znika odroczenie rozmiaru i idą możliwości. */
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

  // --- Sondy żywotności ---
  /** Uruchamia okresową sondę procesu workera, o ile jeszcze nie działa. */
  private startPidPoll(): void {
    if (this.pidPollCancel) return;
    this.lastCheckPidAt = this.deps.clock.now();
    const every = this.deps.config.PID_POLL_MS;
    this.pidPollCancel = repeatEvery(this.deps.clock, every, () => void this.checkPid(true));
  }

  /** Zatrzymuje sondy i zamyka kanał rendezvous. */
  private clearLiveness(): void {
    this.pidPollCancel?.();
    this.pidPollCancel = undefined;
    this.rv?.close();
    this.rv = undefined;
    this.lastRvHeartbeat = undefined;
    this.stalledLogged = false;
  }

  /**
   * Sprawdza, czy proces terminala workera zakończył się bez zebrania. Taki worker jest zabijany
   * z wynikiem porażki i szczegółem o śmierci procesu terminala.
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

  /** Odnotowuje zastój pulsu rendezvous workera, który według stanu nadal pracuje. */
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

  /**
   * Sonduje proces workera. Długa przerwa między sondami oznacza wybudzenie hosta. Worker bez
   * terminala, którego pid zniknął albo został przejęty, rozlicza się jako zabity albo awaria;
   * worker z terminalem jest sprawdzany pod kątem śmierci procesu terminala.
   */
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

/** Dane wznowienia ustalone przed startem: plan argumentów, katalog i cechy sesji. */
interface ResumeState {
  plan: ResumePlan;
  cwd: string;
  interactiveLineage: boolean;
  sourceMissing: string | undefined;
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
