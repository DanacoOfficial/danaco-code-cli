// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/agents/daemon-verbs.ts
// Responsibility:   moduł obsługuje czasowniki nadzorcy i procesu roboczego pracującego w tle (logs, attach, stop, kill, respawn, rm) w ujęciu wsadowym, gdzie jedno wywołanie obejmuje wielu agentów. Moduł sprawdza poprawność żądania i zleca operacje portowi zaplecza wiązanemu z rejestrem procesów roboczych oraz magazynem agentów.
// Dependencies:     konstruktory wyniku z modułu shared; zarezerwowane nazwy agentów oraz typy czasownika i żądania z modułu agents/shared-types.
// Author:           Danaco Official
// Version:          1.1.0
// License:          see the LICENSE file or https://www.danaco-group.pl

import { err, ok } from "@danaco-code-cli/shared/index.ts";
import type { Result } from "@danaco-code-cli/shared/index.ts";
import { RESERVED_AGENT_NAMES } from "./shared-types.ts";
import type { DaemonVerb, VerbRequest, VerbResult } from "./shared-types.ts";

/** To rozpoznawane czasowniki nadzorcy. */
const DAEMON_VERBS: readonly DaemonVerb[] = ["logs", "attach", "stop", "kill", "respawn", "rm"];

/** To sygnał dopuszczalny dla czasowników zatrzymania oraz zakończenia. */
type VerbSignal = "TERM" | "INT" | "HUP" | "KILL";

/** To dopuszczalne sygnały zatrzymania oraz zakończenia. */
const STOP_SIGNALS: readonly VerbSignal[] = ["TERM", "INT", "HUP", "KILL"];

/** To limity żądania czasownika: maksymalna liczba celów oraz domyślny i maksymalny ogon logów. */
interface VerbLimits {
  maxTargets: number;
  defaultTailLines: number;
  maxTailLines: number;
}

/** To domyślne limity żądania czasownika. */
const DEFAULT_VERB_LIMITS: VerbLimits = {
  maxTargets: 50,
  defaultTailLines: 40,
  maxTailLines: 2000,
};

/** To błąd żądania czasownika: kod oraz treść komunikatu. */
interface VerbError {
  code: string;
  message: string;
}

/** To cel czasownika: token wejściowy, nazwa, opcjonalny numer i identyfikator oraz znaczniki stanu pracy i zakończenia. */
interface VerbTarget {
  token: string;
  name: string;
  number?: number;
  short?: string;
  running: boolean;
  final: boolean;
}

/** To port zaplecza czasowników udostępniający rozwiązanie celu oraz operacje logs, attach, stop, kill, respawn i rm. */
interface VerbBackend {
  resolve(token: string): VerbTarget | undefined;
  logs(target: VerbTarget, tailLines: number): Promise<string[]>;
  attach(target: VerbTarget): Promise<string>;
  stop(target: VerbTarget, signal: VerbSignal): Promise<void>;
  kill(target: VerbTarget, signal: VerbSignal): Promise<void>;
  respawn(target: VerbTarget): Promise<string>;
  rm(target: VerbTarget): Promise<void>;
}

/** To wynik wykonania czasownika na jednym celu: cel, znacznik powodzenia, szczegół oraz opcjonalne wiersze. */
interface VerbExecution {
  target: string;
  ok: boolean;
  detail: string;
  lines?: string[];
}

/** To zbiorczy wynik wsadowego wykonania czasownika: czasownik, wyniki, przebiegi oraz liczby powodzeń i niepowodzeń. */
interface VerbBatchResult {
  verb: DaemonVerb;
  results: VerbResult[];
  executions: VerbExecution[];
  okCount: number;
  failCount: number;
}

function isReserved(token: string): boolean {
  return RESERVED_AGENT_NAMES.some((name) => name === token.toLowerCase());
}

function toToken(value: unknown): string | undefined {
  if (typeof value === "string") return value.trim();
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  return undefined;
}

function parseTargets(raw: unknown, limits: VerbLimits): Result<string[], VerbError> {
  if (!Array.isArray(raw) || raw.length === 0) return err({ code: "invalid_targets", message: "targets must be a non-empty list." });
  const tokens: string[] = [];
  for (const item of raw) {
    const token = toToken(item);
    if (token === undefined || token.length === 0) return err({ code: "invalid_targets", message: "each target must be a non-empty agent number or name." });
    if (isReserved(token)) return err({ code: "reserved_name", message: "the reserved name " + token + " cannot be a verb target." });
    if (!tokens.includes(token)) tokens.push(token);
  }
  if (tokens.length > limits.maxTargets) return err({ code: "too_many_targets", message: "at most " + String(limits.maxTargets) + " targets per request." });
  return ok(tokens);
}

function parseTail(raw: unknown, limits: VerbLimits): Result<number, VerbError> {
  if (raw === undefined || raw === null) return ok(limits.defaultTailLines);
  if (typeof raw !== "number" || !Number.isInteger(raw) || raw < 1 || raw > limits.maxTailLines)
    return err({ code: "invalid_tail", message: "tailLines must be an integer from 1 to " + String(limits.maxTailLines) + "." });
  return ok(raw);
}

function parseSignal(raw: unknown): Result<VerbSignal | undefined, VerbError> {
  if (raw === undefined || raw === null) return ok(undefined);
  if (typeof raw !== "string" || !STOP_SIGNALS.includes(raw as VerbSignal))
    return err({ code: "invalid_signal", message: "signal must be one of: " + STOP_SIGNALS.join(", ") + "." });
  return ok(raw as VerbSignal);
}

/**
 * Sprawdza i normalizuje surowe wejście czasownika do postaci pełnego żądania z domyślnym ogonem logów.
 *
 * @param raw Surowe wejście żądania czasownika.
 * @param limits Limity żądania; domyślnie stosowane są limity domyślne.
 * @returns Wynik pomyślny ze znormalizowanym żądaniem albo wynik błędny z błędem żądania.
 */
function normalizeVerbRequest(raw: Record<string, unknown>, limits: VerbLimits = DEFAULT_VERB_LIMITS): Result<VerbRequest, VerbError> {
  const verb = raw.verb;
  if (typeof verb !== "string" || !DAEMON_VERBS.includes(verb as DaemonVerb))
    return err({ code: "invalid_verb", message: "verb must be one of: " + DAEMON_VERBS.join(", ") + "." });
  const targets = parseTargets(raw.targets, limits);
  if (!targets.ok) return targets;
  const tail = parseTail(raw.tailLines, limits);
  if (!tail.ok) return tail;
  const signal = parseSignal(raw.signal);
  if (!signal.ok) return signal;
  const request: VerbRequest = { verb: verb as DaemonVerb, targets: targets.value, tailLines: tail.value };
  return ok(signal.value === undefined ? request : { ...request, signal: signal.value });
}

function messageOf(failure: unknown): string {
  return failure instanceof Error ? failure.message : String(failure);
}

async function applyVerb(target: VerbTarget, backend: VerbBackend, request: VerbRequest): Promise<VerbExecution> {
  const tail = request.tailLines ?? DEFAULT_VERB_LIMITS.defaultTailLines;
  switch (request.verb) {
    case "logs": {
      const lines = await backend.logs(target, tail);
      return { target: target.token, ok: true, detail: String(lines.length) + " log line(s)", lines };
    }
    case "attach": {
      const snapshot = await backend.attach(target);
      return { target: target.token, ok: true, detail: snapshot, lines: [snapshot] };
    }
    case "stop":
      await backend.stop(target, request.signal ?? "TERM");
      return { target: target.token, ok: true, detail: "stop requested" };
    case "kill": {
      if (!target.running) return { target: target.token, ok: true, detail: "not running" };
      await backend.kill(target, request.signal ?? "KILL");
      return { target: target.token, ok: true, detail: "killed" };
    }
    case "respawn": {
      if (target.running) return { target: target.token, ok: false, detail: "agent is already running" };
      const detail = await backend.respawn(target);
      return { target: target.token, ok: true, detail };
    }
    case "rm": {
      if (target.running) return { target: target.token, ok: false, detail: "stop or kill the agent before removing it" };
      await backend.rm(target);
      return { target: target.token, ok: true, detail: "removed" };
    }
  }
}

async function runOne(token: string, backend: VerbBackend, request: VerbRequest): Promise<VerbExecution> {
  const target = backend.resolve(token);
  if (target === undefined) return { target: token, ok: false, detail: "agent not found in this session" };
  try {
    return await applyVerb(target, backend, request);
  } catch (failure) {
    return { target: token, ok: false, detail: messageOf(failure) };
  }
}

/**
 * Wykonuje czasownik wsadowo na wszystkich celach równolegle, zachowując kolejność wyników.
 *
 * @param request Znormalizowane żądanie czasownika.
 * @param backend Port zaplecza wykonujący operacje na celach.
 * @returns Zbiorczy wynik wsadowego wykonania czasownika.
 * @remarks Metoda zleca operacje portowi zaplecza, które mogą zmieniać stan procesów roboczych.
 */
async function executeVerbRequest(request: VerbRequest, backend: VerbBackend): Promise<VerbBatchResult> {
  const executions = await Promise.all(request.targets.map((token) => runOne(token, backend, request)));
  const results: VerbResult[] = executions.map((item) => ({ target: item.target, ok: item.ok, detail: item.detail }));
  const okCount = executions.filter((item) => item.ok).length;
  return { verb: request.verb, results, executions, okCount, failCount: executions.length - okCount };
}

export {
  DAEMON_VERBS,
  DEFAULT_VERB_LIMITS,
  STOP_SIGNALS,
  executeVerbRequest,
  normalizeVerbRequest,
};
export type {
  VerbBackend,
  VerbBatchResult,
  VerbError,
  VerbExecution,
  VerbLimits,
  VerbSignal,
  VerbTarget,
};

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
