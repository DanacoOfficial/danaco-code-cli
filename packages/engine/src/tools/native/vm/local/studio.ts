// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/tools/native/vm/local/studio.ts
// Responsibility:   Moduł studio.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

/**
 * Moduł: native/vm/local/studio — stos uruchomieniowy sandboxa projektowego puli lokalnej.
 *
 * Odpowiedzialność: moduł realizuje operacje sandboxa projektowego: składa stan rodzajów i pul, wykonuje polecenia
 * powłoki, wykonuje zrzut ekranu i sterowanie przez klienta ekranu zdalnego, obsługuje podgląd, zmianę profilu,
 * przesyłanie plików, renderowanie i arkusze podglądu oraz udostępnia definicję stosu puli.
 *
 * Zależności: moduł korzysta z typu wyniku, z typów operacji i akcji wskaźnika, z funkcji konfiguracji lokalnej,
 * z typów kontekstu i stosu, z obsługi plików, podstaw, renderów i sesji sandboxa, z konfiguracji sandboxa oraz
 * z klienta ekranu zdalnego.
 *
 * Autor: Danaco Official — Danaco Agent.
 * Wersja: 1.1.0.
 * Licencja: oprogramowanie własnościowe Danaco; wszelkie prawa zastrzeżone.
 */

import type { VmResult } from "../backend.ts";
import type { OperationOf, PointerAction } from "../requests.ts";
import { settingsOf, signalOf } from "./settings.ts";
import type { LocalContext, LocalStack } from "./stack.ts";
import { buildSheet, downloadFiles, parseResponse, uploadFiles, writeHostFile } from "./studio-files.ts";
import { checked, interpreter, openRun, remainingMs, runtime, StudioError, StudioTimeout } from "./studio-host.ts";
import type { StudioRun } from "./studio-host.ts";
import { listRenders, refreshRenders, renderLoad, renderOperation } from "./studio-render.ts";
import {
  activeSession, brokerProfile, containerStates, kindState, loadSessions, previewDescription, requireKind, saveSession, snapshotSession, startSession, statusKinds, stopSession, poolName,
} from "./studio-session.ts";
import type { Session } from "./studio-session.ts";
import { readStudioSettings, studioKinds, words } from "./studio-settings.ts";
import { readVncSettings, vncInput, vncScreenshot } from "./vnc.ts";
import type { VncCapture, VncReplay, VncTarget } from "./vnc.ts";

/**
 * Klient ekranu sandboxa projektowego. Metody wykonują zrzut ekranu oraz odtwarzają serię akcji wejściowych;
 * domyślną implementacją jest klient ekranu zdalnego puli lokalnej.
 */
interface StudioScreen {
  screenshot(target: VncTarget): Promise<VncCapture>;
  input(target: VncTarget, actions: readonly PointerAction[]): Promise<VncReplay>;
}

/**
 * Wynik operacji sandboxa projektowego przed złożeniem w wynik maszyny. Pola niosą kod zakończenia, strumienie
 * wyniku i błędu oraz znacznik przekroczenia czasu.
 */
interface Outcome {
  code: number;
  stdout: string;
  stderr: string;
  timedOut: boolean;
}

/**
 * Składa wynik powodzenia operacji, zapisując wartość jako dokument JSON w strumieniu wyniku.
 *
 * @param value Wartość serializowana do dokumentu JSON.
 * @returns Wynik powodzenia operacji.
 */
function json(value: unknown): Outcome {
  return { code: 0, stdout: JSON.stringify(value), stderr: "", timedOut: false };
}

/**
 * Składa stan rodzajów sandboxa projektowego; bez profilu i bez jednoznacznej sesji zwraca stan zbiorczy wszystkich rodzajów.
 *
 * @param run Kontekst wykonania operacji.
 * @returns Wynik ze stanem rodzajów sandboxa projektowego.
 */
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

/**
 * Składa stan wszystkich pul sandboxa projektowego.
 *
 * @param run Kontekst wykonania operacji.
 * @returns Wynik ze stanem pul sandboxa projektowego.
 */
async function poolsOutcome(run: StudioRun): Promise<Outcome> {
  const sessions = loadSessions(run);
  const states = await containerStates(run, "sesja");
  const pools: Record<string, unknown> = {};
  for (const kind of studioKinds(run.settings)) pools[poolName(kind.name)] = kindState(run, kind, sessions, states, {});
  return json(pools);
}

/**
 * Wykonuje polecenie powłoki w katalogu pracy sandboxa; limit polecenia egzekwuje program ograniczenia czasu w kontenerze.
 *
 * @param run Kontekst wykonania operacji.
 * @param session Sesja sandboxa projektowego.
 * @returns Wynik wykonania polecenia.
 */
async function execOutcome(run: StudioRun, session: Session): Promise<Outcome> {
  const operation = run.local.call.request.operation as OperationOf<"exec">;
  const s = run.settings;
  const clock = run.local.call.context.clock;
  const started = clock.monotonicNow();
  const args = [
    "exec", "-w", s.WORK_DIR, "-e", "DANACO_CODE_CLI_STUDIO_PROFILE=" + brokerProfile(session.record.profil), session.record.kontener,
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

/**
 * Składa cel połączenia klienta ekranu zdalnego dla sesji sandboxa.
 *
 * @param run Kontekst wykonania operacji.
 * @param session Sesja sandboxa projektowego.
 * @returns Cel połączenia klienta ekranu zdalnego.
 * @throws StudioError, gdy sesja nie udostępnia sieci kontenera wymaganej do obsługi ekranu.
 */
function screenTarget(run: StudioRun, session: Session): VncTarget {
  const ports = session.record.porty;
  if (ports === null) throw new StudioError("ekran sandboxa wymaga sieci kontenera; DANACO_CODE_CLI_VM_LOCAL_STUDIO_NETWORK=none wyłącza zrzut, sterowanie i podgląd");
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

/**
 * Wykonuje zrzut ekranu sesji sandboxa i zapisuje obraz po stronie hosta.
 *
 * @param run Kontekst wykonania operacji.
 * @param session Sesja sandboxa projektowego.
 * @param screen Klient ekranu sandboxa.
 * @returns Wynik operacji zrzutu ekranu.
 * @throws StudioError, gdy zrzut ekranu nie powiedzie się.
 */
async function screenshotOutcome(run: StudioRun, session: Session, screen: StudioScreen): Promise<Outcome> {
  const operation = run.local.call.request.operation as OperationOf<"screenshot">;
  const capture = await screen.screenshot(screenTarget(run, session));
  if (!capture.ok) throw new StudioError(capture.reason);
  writeHostFile(operation.targetFile, capture.png);
  return json({ bajtow: capture.png.byteLength, szerokosc: capture.width, wysokosc: capture.height, plik: operation.targetFile });
}

/**
 * Odtwarza serię akcji wskaźnika w sesji sandboxa.
 *
 * @param run Kontekst wykonania operacji.
 * @param session Sesja sandboxa projektowego.
 * @param screen Klient ekranu sandboxa.
 * @returns Wynik operacji sterowania wskaźnikiem.
 * @throws StudioError, gdy odtworzenie akcji nie powiedzie się.
 */
async function pointerOutcome(run: StudioRun, session: Session, screen: StudioScreen): Promise<Outcome> {
  const operation = run.local.call.request.operation as OperationOf<"pointer">;
  const replay = await screen.input(screenTarget(run, session), operation.actions);
  if (!replay.ok) throw new StudioError(replay.reason + " (wykonano " + replay.done + " z " + operation.actions.length + " akcji)");
  return json({ wykonano: replay.done });
}

/**
 * Składa opis podglądu sesji sandboxa.
 *
 * @param run Kontekst wykonania operacji.
 * @param session Sesja sandboxa projektowego.
 * @returns Wynik z opisem podglądu sesji.
 */
function previewOutcome(run: StudioRun, session: Session): Outcome {
  const preview = previewDescription(run, session);
  const record = session.record;
  return json({ rodzaj: record.rodzaj, profil: brokerProfile(record.profil), projekt: record.projekt, ...(typeof preview["adres"] === "string" ? { adres: preview["adres"], haslo_vnc: preview["haslo_vnc"] } : {}), podglad: preview });
}

/**
 * Zmienia narzędzie główne w obrębie rodzaju sandboxa; inny rodzaj pracy wymaga osobnego sandboxa.
 *
 * @param run Kontekst wykonania operacji.
 * @param session Sesja sandboxa projektowego.
 * @returns Wynik operacji zmiany profilu.
 * @throws StudioError, gdy profil docelowy nie należy do rodzaju bieżącego sandboxa.
 */
async function profileOutcome(run: StudioRun, session: Session): Promise<Outcome> {
  const next = (run.local.call.request.operation as OperationOf<"profile">).next;
  const kind = requireKind(run, next);
  if (kind.name !== session.record.rodzaj) {
    const own = studioKinds(run.settings).find((item) => item.name === session.record.rodzaj);
    throw new StudioError("profil " + JSON.stringify(next) + " nie należy do sandboxa " + session.record.rodzaj + " (" + (own?.profiles.join(", ") ?? "") + ") — inny rodzaj pracy to drugi sandbox: Start z profile " + next);
  }
  run.local.call.progress("narzędzie główne profilu " + next);
  const outcome = await checked(run, ["exec", "-e", "DANACO_CODE_CLI_STUDIO_PROFILE=" + brokerProfile(next), session.record.kontener, run.settings.PROGRAM_PATH, "narzedzie", brokerProfile(next)], "zmiana profilu");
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

/**
 * Kieruje żądaną operację sandboxa projektowego do właściwej procedury obsługi.
 *
 * @param run Kontekst wykonania operacji.
 * @param screen Klient ekranu sandboxa.
 * @returns Wynik żądanej operacji.
 * @throws StudioError, gdy żądana operacja nie należy do sandboxa projektowego.
 */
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
    case "snapshot":
      return json(await snapshotSession(run));
    default:
      throw new StudioError("operacja " + operation.op + " nie należy do środowiska design-studio");
  }
}

/**
 * Wykonuje operację sandboxa projektowego, odwzorowując błędy oraz przekroczenie czasu na wynik i dołączając ostrzeżenia.
 *
 * @param local Kontekst puli lokalnej.
 * @param screen Klient ekranu sandboxa.
 * @returns Wynik operacji sandboxa projektowego.
 */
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

/**
 * Tworzy stos uruchomieniowy sandboxa projektowego z podanym klientem ekranu.
 *
 * @param screen Klient ekranu sandboxa; domyślnie klient ekranu zdalnego puli lokalnej.
 * @returns Stos uruchomieniowy sandboxa projektowego.
 */
function createStudioStack(screen: StudioScreen = { screenshot: vncScreenshot, input: vncInput }): LocalStack {
  return {
    environment: "design-studio",
    requirements: (env) => {
      const settings = readStudioSettings(env);
      return { accelerated: false, cpus: settings.MIN_CPUS, memoryMb: settings.MIN_MEMORY_MB, diskGb: settings.MIN_DISK_GB, programs: words(settings.HOST_PROGRAMS) };
    },
    execute: (local) => executeStudio(local, screen),
  };
}

/** Definicja stosu uruchomieniowego sandboxa projektowego z domyślnym klientem ekranu. */
const STUDIO_STACK: LocalStack = createStudioStack();

export { STUDIO_STACK, createStudioStack };
export type { StudioScreen };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
