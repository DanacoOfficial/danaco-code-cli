// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/agents/keys.ts
// Responsibility:   moduł definiuje grupy kluczy konfiguracji sektora agentów obejmujące grupy zmiennych DANACO_AGENT, DANACO_AGENTS, DANACO_WORKFLOW oraz DANACO_JOB i udostępnia funkcje odczytu ich wartości. Grupa DANACO_SESSION ma jedyną definicję w rdzeniu i stamtąd jest odczytywana.
// Dependencies:     definicja i odczyt grupy konfiguracji z modułu config; grupa SESSION z modułu core.
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { defineGroup, readGroup } from "@danaco-code-cli/config/index.ts";
import type { EnvSource } from "@danaco-code-cli/config/index.ts";
import { SESSION } from "../core/index.ts";

/** Grupa konfiguracji pojedynczego agenta: model, poziom wysiłku, tryby oraz odstęp sygnału życia. */
const AGENT = defineGroup("AGENT", {
  DEFAULT_MODEL: { kind: "string", fallback: "s1" },
  DEFAULT_EFFORT: { kind: "string", fallback: "medium" },
  LAUNCH_MODE: { kind: "string", fallback: "nested" },
  ISOLATION: { kind: "string", fallback: "inherit" },
  ROLE_LIBRARY: { kind: "optional" },
  PAUSE_GRANULARITY: { kind: "string", fallback: "turn" },
  HEARTBEAT_MS: { kind: "number", fallback: 15000 },
});

/** Grupa konfiguracji zespołu agentów; wartość zero danej miary oznacza brak limitu tej miary. */
const AGENTS = defineGroup("AGENTS", {
  TREE_LAYOUT: { kind: "string", fallback: "vertical" },
  ROLE_PALETTE: { kind: "optional" },
  MAX_RUNNING: { kind: "number", fallback: 0 },
  MAX_DEPTH: { kind: "number", fallback: 0 },
  MAX_FANOUT: { kind: "number", fallback: 0 },
  MAX_LANES: { kind: "number", fallback: 0 },
});

/** Grupa konfiguracji przepływu pracy agentów: strategia, limit iteracji pętli oraz ustawienia jakości i wznowienia. */
const WORKFLOW = defineGroup("WORKFLOW", {
  DEFAULT_STRATEGY: { kind: "string", fallback: "pipeline" },
  MAX_LOOP_ITERATIONS: { kind: "number", fallback: 0 },
  QUALITY_DEFAULT: { kind: "boolean", fallback: false },
  RESUME_CACHE: { kind: "boolean", fallback: true },
  CAS_PATH: { kind: "optional" },
});

/** Grupa konfiguracji zadań pracujących w tle, obejmująca limity czasu, rozmiarów oraz zachowania procesu roboczego. */
const JOB = defineGroup("JOB", {
  ORPHAN_GRACE_MS: { kind: "number", fallback: 5000 },
  DEAD_EPOCH_MS: { kind: "number", fallback: 172800000 },
  STATE_MAX_BYTES: { kind: "number", fallback: 8388608 },
  ROSTER_MAX_BYTES: { kind: "number", fallback: 8388608 },
  TERMINAL_MAX_CELLS: { kind: "number", fallback: 10000 },
  REQUEST_MAX_BYTES: { kind: "number", fallback: 1048576 },
  REQUEST_IDLE_MS: { kind: "number", fallback: 30000 },
  ACK_MAX_WAIT_MS: { kind: "number", fallback: 30000 },
  ACK_POLL_MS: { kind: "number", fallback: 25 },
  ATTACH_READY_WAIT_MS: { kind: "number", fallback: 2500 },
  ATTACH_STALL_MS: { kind: "number", fallback: 5000 },
  ATTACH_STALL_MIN_MS: { kind: "number", fallback: 2000 },
  ATTACH_STALL_WRAPPED_MIN_MS: { kind: "number", fallback: 12000 },
  STALL_RESPAWN_LIMIT: { kind: "number", fallback: 2 },
  STALL_SETTLE_WAIT_MS: { kind: "number", fallback: 6000 },
  SETTLED_DISPATCH_TTL_MS: { kind: "number", fallback: 30000 },
  SUBSCRIBE_TAIL_LINES: { kind: "number", fallback: 200 },
  RECENT_INPUT_MS: { kind: "number", fallback: 3600000 },
  ADOPT_BUSY_MS: { kind: "number", fallback: 120000 },
  HEARTBEAT_STALL_MS: { kind: "number", fallback: 120000 },
  SHUTDOWN_GRACE_MS: { kind: "number", fallback: 5000 },
  REPLY_ENTER_DELAY_MS: { kind: "number", fallback: 10 },
  TERMINAL_COLS: { kind: "number", fallback: 200 },
  TERMINAL_ROWS: { kind: "number", fallback: 50 },
  BIND_RETRY_MS: { kind: "number", fallback: 10000 },
  BIND_RETRY_STEP_MS: { kind: "number", fallback: 100 },
  RESPAWN_BACKOFF_MS: { kind: "number", fallback: 10000 },
  RESPAWN_PROBE_MS: { kind: "number", fallback: 3000 },
  RESPAWN_ATTEMPT_LIMIT: { kind: "number", fallback: 20 },
  SETTLED_RESTART_LIMIT: { kind: "number", fallback: 3 },
  FAST_CRASH_MS: { kind: "number", fallback: 5000 },
  FAST_CRASH_LIMIT: { kind: "number", fallback: 3 },
  STABLE_UPTIME_MS: { kind: "number", fallback: 300000 },
  HOST_WAKE_WINDOW_MS: { kind: "number", fallback: 60000 },
  PID_POLL_MS: { kind: "number", fallback: 5000 },
  PID_POLL_GAP_MS: { kind: "number", fallback: 15000 },
  PID_RECYCLE_EVERY: { kind: "number", fallback: 12 },
  STREAM_BUFFER_CHARS: { kind: "number", fallback: 262144 },
  ERROR_TAIL_CHARS: { kind: "number", fallback: 200 },
  CAUSE_DETAIL_CHARS: { kind: "number", fallback: 300 },
  DISPATCH_STRING_MAX: { kind: "number", fallback: 4096 },
  EMPTY_IDLE_GRACE_MS: { kind: "number", fallback: 300000 },
  LAUNCHER_EXIT_MS: { kind: "number", fallback: 12000 },
  PROC_START_WAIT_MS: { kind: "number", fallback: 1000 },
  AUTH_REKEY_LIMIT: { kind: "number", fallback: 3 },
  EXEC_LINE_CHARS: { kind: "number", fallback: 800 },
  EXEC_TRACK_MS: { kind: "number", fallback: 2000 },
  MARKS_KEPT: { kind: "number", fallback: 2 },
  EXIT_FILE_MAX_BYTES: { kind: "number", fallback: 65536 },
  EXIT_DETAIL_MAX_CHARS: { kind: "number", fallback: 20000 },
  PROCESS_WRAPPER: { kind: "optional" },
  REVIVAL_GUARD: { kind: "boolean", fallback: true },
  SETTLED_CRASH_RESTART: { kind: "boolean", fallback: true },
  REPLY_QUEUE_ONLY: { kind: "boolean", fallback: true },
  KEEP_EMPTY_SESSIONS: { kind: "boolean", fallback: false },
});

/**
 * Odczytuje wartości grupy konfiguracji pojedynczego agenta.
 *
 * @param env Opcjonalne źródło zmiennych konfiguracyjnych; przy jego braku stosowane jest źródło domyślne.
 * @returns Wartości grupy konfiguracji agenta.
 */
function readAgentConfig(env?: EnvSource) {
  return readGroup(AGENT, env);
}

/**
 * Odczytuje wartości grupy konfiguracji zespołu agentów.
 *
 * @param env Opcjonalne źródło zmiennych konfiguracyjnych; przy jego braku stosowane jest źródło domyślne.
 * @returns Wartości grupy konfiguracji zespołu agentów.
 */
function readAgentsConfig(env?: EnvSource) {
  return readGroup(AGENTS, env);
}

/**
 * Odczytuje wartości grupy konfiguracji przepływu pracy agentów.
 *
 * @param env Opcjonalne źródło zmiennych konfiguracyjnych; przy jego braku stosowane jest źródło domyślne.
 * @returns Wartości grupy konfiguracji przepływu pracy.
 */
function readWorkflowConfig(env?: EnvSource) {
  return readGroup(WORKFLOW, env);
}

/**
 * Odczytuje wartości grupy konfiguracji sesji zdefiniowanej w rdzeniu.
 *
 * @param env Opcjonalne źródło zmiennych konfiguracyjnych; przy jego braku stosowane jest źródło domyślne.
 * @returns Wartości grupy konfiguracji sesji.
 */
function readSessionConfig(env?: EnvSource) {
  return readGroup(SESSION, env);
}

/**
 * Odczytuje wartości grupy konfiguracji zadań pracujących w tle.
 *
 * @param env Opcjonalne źródło zmiennych konfiguracyjnych; przy jego braku stosowane jest źródło domyślne.
 * @returns Wartości grupy konfiguracji zadań w tle.
 */
function readJobConfig(env?: EnvSource) {
  return readGroup(JOB, env);
}

export {
  AGENT,
  AGENTS,
  WORKFLOW,
  JOB,
  readAgentConfig,
  readAgentsConfig,
  readWorkflowConfig,
  readSessionConfig,
  readJobConfig,
};

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
