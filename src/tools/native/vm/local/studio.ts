// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0

import type { VmResult } from "../backend.ts";
import type { OperationOf, PointerAction } from "../requests.ts";
import { settingsOf, signalOf } from "./settings.ts";
import type { LocalContext, LocalStack } from "./stack.ts";
import { buildSheet, downloadFiles, parseResponse, uploadFiles, writeHostFile } from "./studio-files.ts";
import { checked, interpreter, openRun, remainingMs, runtime, StudioError, StudioTimeout } from "./studio-host.ts";
import type { StudioRun } from "./studio-host.ts";
import { listRenders, refreshRenders, renderLoad, renderOperation } from "./studio-render.ts";
import {
  activeSession, brokerProfile, containerStates, kindState, loadSessions, previewDescription, requireKind, saveSession, startSession, statusKinds, stopSession, poolName,
} from "./studio-session.ts";
import type { Session } from "./studio-session.ts";
import { readStudioSettings, studioKinds, words } from "./studio-settings.ts";
import { readVncSettings, vncInput, vncScreenshot } from "./vnc.ts";
import type { VncCapture, VncReplay, VncTarget } from "./vnc.ts";

/** Klient ekranu sandboxa; domyślnie klient VNC formy lokalnej, w testach zastępczy. */
interface StudioScreen {
  screenshot(target: VncTarget): Promise<VncCapture>;
  input(target: VncTarget, actions: readonly PointerAction[]): Promise<VncReplay>;
}

interface Outcome {
  code: number;
  stdout: string;
  stderr: string;
  timedOut: boolean;
}

function json(value: unknown): Outcome {
  return { code: 0, stdout: JSON.stringify(value), stderr: "", timedOut: false };
}

/** Stan rodzajów sandboxa; bez profilu i bez jednoznacznej sesji suma wszystkich rodzajów. */
async function statusOutcome(run: StudioRun): Promise<Outcome> {
  await refreshRenders(run);
  const sessions = loadSessions(run);
  const states = await containerStates(run, "sesja");
  const kinds = statusKinds(run, sessions);
  const extra = { rendery_obciazenie: renderLoad(run), rendery: listRenders(run, false) };
  const first = kinds[0];
  if (kinds.length === 1 && first !== undefined) return json(kindState(run, first, sessions, states, extra));
  const pools = kinds.map((kind) => kindState(run, kind, sessions, states, {}));
  const all = pools.flatMap((pool) => (Array.isArray(pool["sesje"]) ? pool["sesje"] : []));
  return json({ strefa: "design-studio", katalog: run.root, wolne_gb: pools[0]?.["wolne_gb"] ?? null, gniazda: run.settings.SLOTS * kinds.length, sesje: all, sesja: all[0] ?? null, kolejka: [], strefy: pools.map((pool) => pool["strefa"]), ...extra });
}

async function poolsOutcome(run: StudioRun): Promise<Outcome> {
  const sessions = loadSessions(run);
  const states = await containerStates(run, "sesja");
  const pools: Record<string, unknown> = {};
  for (const kind of studioKinds(run.settings)) pools[poolName(kind.name)] = kindState(run, kind, sessions, states, {});
  return json(pools);
}

/** Polecenie bash w katalogu pracy sandboxa; limit polecenia pilnuje program `timeout` w kontenerze. */
async function execOutcome(run: StudioRun, session: Session): Promise<Outcome> {
  const operation = run.local.call.request.operation as OperationOf<"exec">;
  const s = run.settings;
  const clock = run.local.call.context.clock;
  const started = clock.monotonicNow();
  const args = [
    "exec", "-w", s.WORK_DIR, "-e", "DANACO_STUDIO_PROFIL=" + brokerProfile(session.record.profil), session.record.kontener,
    ...words(s.EXEC_TIMEOUT_PROGRAM), "--kill-after=" + s.EXEC_KILL_AFTER_S, String(operation.commandTimeoutS), ...interpreter(s), operation.command,
  ];
  const outcome = await runtime(run, args, {
    timeoutS: operation.commandTimeoutS + s.EXEC_KILL_AFTER_S + s.RUNTIME_TIMEOUT_S,
    onLine: (stream, line) => {
      if (stream === "stdout") run.local.call.output?.(line);
    },
  });
  const elapsedS = (clock.monotonicNow() - started) / 1000;
  const timedOut = outcome.timedOut || (outcome.exitCode === s.EXEC_TIMEOUT_EXIT && elapsedS + 1 >= operation.commandTimeoutS);
  const numbers = run.local.call.settings.numbers;
  return { code: timedOut ? numbers.TIMEOUT_CODE : (outcome.exitCode ?? settingsOf(run.local).ERROR_CODE), stdout: outcome.stdout, stderr: outcome.stderr, timedOut };
}

function screenTarget(run: StudioRun, session: Session): VncTarget {
  const ports = session.record.porty;
  if (ports === null) throw new StudioError("ekran sandboxa wymaga sieci kontenera; DANACO_VM_LOCAL_STUDIO_NETWORK=none wyłącza zrzut, sterowanie i podgląd");
  const context = run.local.call.context;
  return {
    host: settingsOf(run.local).BIND_ADDRESS,
    port: ports.vnc,
    password: session.record.haslo,
    timeoutMs: Math.max(1, remainingMs(run)),
    clock: context.clock,
    signal: signalOf(run.local),
    settings: readVncSettings(context.env),
  };
}

async function screenshotOutcome(run: StudioRun, session: Session, screen: StudioScreen): Promise<Outcome> {
  const operation = run.local.call.request.operation as OperationOf<"screenshot">;
  const capture = await screen.screenshot(screenTarget(run, session));
  if (!capture.ok) throw new StudioError(capture.reason);
  writeHostFile(operation.targetFile, capture.png);
  return json({ bajtow: capture.png.byteLength, szerokosc: capture.width, wysokosc: capture.height, plik: operation.targetFile });
}

async function pointerOutcome(run: StudioRun, session: Session, screen: StudioScreen): Promise<Outcome> {
  const operation = run.local.call.request.operation as OperationOf<"pointer">;
  const replay = await screen.input(screenTarget(run, session), operation.actions);
  if (!replay.ok) throw new StudioError(replay.reason + " (wykonano " + replay.done + " z " + operation.actions.length + " akcji)");
  return json({ wykonano: replay.done });
}

function previewOutcome(run: StudioRun, session: Session): Outcome {
  const preview = previewDescription(run, session);
  const record = session.record;
  return json({ rodzaj: record.rodzaj, profil: brokerProfile(record.profil), projekt: record.projekt, ...(typeof preview["adres"] === "string" ? { adres: preview["adres"], haslo_vnc: preview["haslo_vnc"] } : {}), podglad: preview });
}

/** Zmiana narzędzia głównego w obrębie rodzaju sandboxa; inny rodzaj pracy to osobny sandbox. */
async function profileOutcome(run: StudioRun, session: Session): Promise<Outcome> {
  const next = (run.local.call.request.operation as OperationOf<"profile">).next;
  const kind = requireKind(run, next);
  if (kind.name !== session.record.rodzaj) {
    const own = studioKinds(run.settings).find((item) => item.name === session.record.rodzaj);
    throw new StudioError("profil " + JSON.stringify(next) + " nie należy do sandboxa " + session.record.rodzaj + " (" + (own?.profiles.join(", ") ?? "") + ") — inny rodzaj pracy to drugi sandbox: Start z profile " + next);
  }
  run.local.call.progress("narzędzie główne profilu " + next);
  const outcome = await checked(run, ["exec", "-e", "DANACO_STUDIO_PROFIL=" + brokerProfile(next), session.record.kontener, run.settings.PROGRAM_PATH, "narzedzie", brokerProfile(next)], "zmiana profilu");
  const response = parseResponse(outcome.stdout, "zmiana profilu");
  session.record.profil = next;
  saveSession(session);
  return json({
    profil: brokerProfile(next),
    narzedzie: response["narzedzie"] ?? null,
    ...Object.fromEntries(["zamkniete_narzedzie", "uwaga"].filter((key) => typeof response[key] === "string").map((key) => [key, String(response[key]).slice(0, 300)])),
    ...(Array.isArray(response["wczytano"]) ? { wczytano: response["wczytano"].map(String).slice(0, 5) } : {}),
  });
}

async function perform(run: StudioRun, screen: StudioScreen): Promise<Outcome> {
  const operation = run.local.call.request.operation;
  switch (operation.op) {
    case "pools":
      return poolsOutcome(run);
    case "status":
      return statusOutcome(run);
    case "start":
      return json(await startSession(run));
    case "stop":
      return json(await stopSession(run));
    case "render":
      return json(await renderOperation(run, operation.render, () => activeSession(run)));
    case "exec":
      return execOutcome(run, await activeSession(run));
    case "upload":
      return json(await uploadFiles(run, await activeSession(run)));
    case "download":
      return json(await downloadFiles(run, await activeSession(run)));
    case "screenshot":
      return screenshotOutcome(run, await activeSession(run), screen);
    case "pointer":
      return pointerOutcome(run, await activeSession(run), screen);
    case "preview":
      return previewOutcome(run, await activeSession(run));
    case "profile":
      return profileOutcome(run, await activeSession(run));
    case "sheet":
      return json(await buildSheet(run, await activeSession(run)));
    default:
      throw new StudioError("operacja " + operation.op + " nie należy do środowiska design-studio");
  }
}

async function executeStudio(local: LocalContext, screen: StudioScreen): Promise<VmResult> {
  const clock = local.call.context.clock;
  const started = clock.monotonicNow();
  const settings = readStudioSettings(local.call.context.env);
  const run = openRun(local, settings);
  let outcome: Outcome;
  try {
    outcome = await perform(run, screen);
  } catch (error) {
    if (error instanceof StudioTimeout) outcome = { code: local.call.settings.numbers.TIMEOUT_CODE, stdout: "", stderr: error.message, timedOut: true };
    else outcome = { code: settingsOf(local).ERROR_CODE, stdout: "", stderr: error instanceof Error ? error.message : String(error), timedOut: false };
  }
  const stderr = [outcome.stderr, ...run.warnings].filter((part) => part.trim() !== "").join("\n");
  return { ...outcome, stderr, durationMs: clock.monotonicNow() - started };
}

/** Stos design-studio formy lokalnej z podanym klientem ekranu. */
function createStudioStack(screen: StudioScreen = { screenshot: vncScreenshot, input: vncInput }): LocalStack {
  return {
    environment: "design-studio",
    requirements: (env) => {
      const settings = readStudioSettings(env);
      return { kvm: false, cpus: settings.MIN_CPUS, memoryMb: settings.MIN_MEMORY_MB, diskGb: settings.MIN_DISK_GB, programs: words(settings.HOST_PROGRAMS) };
    },
    execute: (local) => executeStudio(local, screen),
  };
}

const STUDIO_STACK: LocalStack = createStudioStack();

export { STUDIO_STACK, createStudioStack };
export type { StudioScreen };
