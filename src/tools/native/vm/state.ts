// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0

import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { ToolContext } from "../core/index.ts";

/** Obszar programu w katalogu sesji: `$DANACO_SESSION/native/vm`. */
const AREA = "vm";
const STATE_FILE = "state.json";

interface ScreenRecord {
  path: string;
  width: number;
  height: number;
}

/** Stan jednej sesji maszyny znany narzędziom: czasy, przesyły, zrzuty i samoczynne zatrzymanie. */
interface MachineRecord {
  pool: string;
  vmSession: string;
  startedAt: number;
  usedAt: number;
  ttlMin: number | null;
  getOnStop: string[];
  getTarget: string;
  profile: string;
  uploaded: Record<string, string>;
  fetched: Record<string, string>;
  screen: ScreenRecord | null;
  launchedAt: number | null;
  /** Czas urządzenia z chwili uruchomienia aplikacji. */
  launchStamp?: string | null;
  /** Operacje w toku: wywołanie → czas startu. */
  busy?: Record<string, number>;
}

interface VmState {
  /** Odczyty skilli maszyn: pula → czas odczytu. */
  skills: Record<string, number>;
  machines: Record<string, MachineRecord>;
  /** Skróty ostatnich stanów pul do `unchanged_since`. */
  etags: Record<string, string>;
  counter: number;
}

function emptyState(): VmState {
  return { skills: {}, machines: {}, etags: {}, counter: 0 };
}

function machineKey(pool: string, vmSession: string): string {
  return pool + "/" + vmSession;
}

function loadState(context: ToolContext): VmState {
  try {
    const parsed = JSON.parse(readFileSync(join(context.session.area(AREA), STATE_FILE), "utf8")) as Partial<VmState>;
    return { ...emptyState(), ...parsed };
  } catch {
    return emptyState();
  }
}

/** Odczyt, zmiana i zapis stanu w jednym kroku synchronicznym; zwraca wartość funkcji zmieniającej. */
function updateState<T>(context: ToolContext, change: (state: VmState) => T): T {
  const state = loadState(context);
  const value = change(state);
  context.session.write(AREA + "/" + STATE_FILE, JSON.stringify(state));
  return value;
}

function newMachine(pool: string, vmSession: string, now: number): MachineRecord {
  return { pool, vmSession, startedAt: now, usedAt: now, ttlMin: null, getOnStop: [], getTarget: "", profile: "", uploaded: {}, fetched: {}, screen: null, launchedAt: null, launchStamp: null, busy: {} };
}

function updateMachine<T>(context: ToolContext, pool: string, vmSession: string, change: (machine: MachineRecord) => T): T {
  return updateState(context, (state) => {
    const key = machineKey(pool, vmSession);
    const machine = state.machines[key] ?? newMachine(pool, vmSession, context.clock.now());
    state.machines[key] = machine;
    return change(machine);
  });
}

function findMachine(context: ToolContext, pool: string, vmSession: string): MachineRecord | undefined {
  return loadState(context).machines[machineKey(pool, vmSession)];
}

function forgetMachine(context: ToolContext, pool: string, vmSession: string): void {
  updateState(context, (state) => {
    delete state.machines[machineKey(pool, vmSession)];
  });
}

export { AREA, STATE_FILE, emptyState, machineKey, loadState, updateState, updateMachine, findMachine, forgetMachine, newMachine };
export type { VmState, MachineRecord, ScreenRecord };
