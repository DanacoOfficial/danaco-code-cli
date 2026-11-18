// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł własnej kopii katalogu programów. Odpowiada za odświeżanie w tle pliku vms.json
// i skilli maszyn poleceniem rsync z nexusa w trybie remote bez programu Programs.

import { mkdirSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Clock } from "../../shared/index.ts";
import type { ToolContext } from "../tool.ts";
import { catalogDir, isLocal, programsEnabled, SKILLS_DIR, VMS_FILE } from "./catalog-dir.ts";
import { commandEnvironment } from "./client.ts";
import type { VmRuntime } from "./types.ts";

// --- Stałe synchronizacji ---
/** Plik znacznika udanej synchronizacji w katalogu kopii. */
const STAMP_FILE = ".synced-vm";
/** Polecenie synchronizacji plików. */
const SYNC_PROGRAM = "rsync";
/** Polecenie powłoki zdalnej przekazywane rsync. */
const REMOTE_SHELL: readonly string[] = ["ssh", "-o", "BatchMode=yes", "-o", "ConnectTimeout=15", "-o", "ServerAliveInterval=30"];
/** Wzorce plików kopii: vms.json, pliki SKILL.md i katalogi references skilli. */
const INCLUDES: readonly string[] = [
  "--include=/" + VMS_FILE,
  "--include=/" + SKILLS_DIR + "/",
  "--include=/" + SKILLS_DIR + "/*/",
  "--include=/" + SKILLS_DIR + "/*/SKILL.md",
  "--include=/" + SKILLS_DIR + "/*/references/***",
];

/** Stan synchronizacji procesu: czas ostatniej porażki i trwające odświeżenie. */
interface SyncState {
  failedAt: number;
  pending: Promise<void> | undefined;
}

/** Stan synchronizacji wspólny dla wywołań narzędzia. */
const SYNC_STATE: SyncState = { failedAt: Number.NEGATIVE_INFINITY, pending: undefined };

// --- Odświeżenie kopii ---
/**
 * Wykonuje rsync z nexusa do katalogu kopii i dotyka znacznika po powodzeniu; zwraca, czy
 * synchronizacja się udała. Limit czasu odlicza przekazany zegar.
 */
async function syncWorker(runtime: VmRuntime, clock: Clock, directory: string, stamp: string): Promise<boolean> {
  const { settings } = runtime;
  const env = commandEnvironment(runtime.env);
  const program = Bun.which(SYNC_PROGRAM, { PATH: env["PATH"] ?? "" });
  if (program === null) return false;
  try {
    mkdirSync(directory, { recursive: true });
    const command = [program, "-a", "-e", REMOTE_SHELL.join(" "), ...INCLUDES, "--exclude=*", settings.NEXUS_HOST + ":" + settings.NEXUS_CATALOG + "/", directory + "/"];
    const child = Bun.spawn({ cmd: command, env, stdin: "ignore", stdout: "ignore", stderr: "ignore" });
    let timedOut = false;
    const cancel = clock.setTimeout(
      () => {
        timedOut = true;
        child.kill();
      },
      settings.SYNC_TIMEOUT_S * 1000,
      { unref: true },
    );
    const code = await child.exited;
    cancel();
    if (timedOut || code !== 0) return false;
    writeFileSync(stamp, "");
    return true;
  } catch {
    return false;
  }
}

/**
 * Remote bez programu Programs: odświeża w tle własną kopię vms.json i skilli, z odstępem po
 * udanej synchronizacji i po porażce. Połączenie wymaga zgody bramki uprawnień; brak zgody
 * liczy się jak porażka i zostawia istniejącą kopię.
 */
async function syncOwnCopy(runtime: VmRuntime, ctx: ToolContext, tool: string): Promise<void> {
  if (isLocal(runtime) || programsEnabled(runtime.env)) return;
  const { settings } = runtime;
  const directory = catalogDir(runtime);
  const stamp = join(directory, STAMP_FILE);
  let fresh = false;
  try {
    fresh = ctx.clock.now() - statSync(stamp).mtimeMs < settings.SYNC_INTERVAL_S * 1000;
  } catch {
    fresh = false;
  }
  if (fresh || SYNC_STATE.pending !== undefined || ctx.clock.monotonicNow() - SYNC_STATE.failedAt < settings.SYNC_RETRY_S * 1000) return;
  const decision = await ctx.permission({ tool, sideEffects: "network", input: {}, target: settings.NEXUS_HOST + ":" + settings.NEXUS_CATALOG });
  if (decision.behavior !== "allow") {
    SYNC_STATE.failedAt = ctx.clock.monotonicNow();
    return;
  }
  if (SYNC_STATE.pending !== undefined) return;
  const clock = ctx.clock;
  SYNC_STATE.pending = syncWorker(runtime, clock, directory, stamp).then((done) => {
    SYNC_STATE.pending = undefined;
    if (!done) SYNC_STATE.failedAt = clock.monotonicNow();
  });
}

export { STAMP_FILE, SYNC_STATE, syncWorker, syncOwnCopy };
export type { SyncState };
