// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0

import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { ToolContext } from "../core/index.ts";
import { profileOf } from "./call.ts";
import type { Call } from "./call.ts";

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

/** Klucz stanu maszyny: pula i sesja, a w puli studia także profil, bo każdy profil jest osobnym sandboxem. */
function machineKey(pool: string, vmSession: string, profile = ""): string {
  return pool + "/" + vmSession + (pool === "design-studio" && profile !== "" ? "/" + profile : "");
}

/** Klucz istniejącego wpisu; w puli studia bez profilu wskazuje jedyny otwarty sandbox sesji. */
function resolveKey(state: VmState, pool: string, vmSession: string, profile: string): string {
  if (pool !== "design-studio" || profile !== "") return machineKey(pool, vmSession, profile);
  const keys = Object.keys(state.machines).filter((key) => state.machines[key]?.pool === pool && state.machines[key]?.vmSession === vmSession);
  return keys.length === 1 && keys[0] !== undefined ? keys[0] : machineKey(pool, vmSession);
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

function updateMachine<T>(context: ToolContext, pool: string, vmSession: string, change: (machine: MachineRecord) => T, profile = ""): T {
  return updateState(context, (state) => {
    const key = resolveKey(state, pool, vmSession, profile);
    const machine = state.machines[key] ?? { ...newMachine(pool, vmSession, context.clock.now()), profile };
    state.machines[key] = machine;
    return change(machine);
  });
}

/** Zmiana wpisu maszyny wywołania: pula, sesja i profil sandboxa studia. */
function updateCallMachine<T>(call: Call, change: (machine: MachineRecord) => T): T {
  return updateMachine(call.context, call.pool, call.vmSession, change, profileOf(call));
}

/** Przenosi wpis sandboxa studia pod klucz nowego profilu; zwraca poprzedni profil albo `undefined`, gdy wpisu nie ma. */
function moveSandbox(context: ToolContext, vmSession: string, profile: string, next: string): string | undefined {
  return updateState(context, (state) => {
    const key = resolveKey(state, "design-studio", vmSession, profile);
    const machine = state.machines[key];
    if (machine === undefined) return undefined;
    const previous = machine.profile;
    delete state.machines[key];
    state.machines[machineKey("design-studio", vmSession, next)] = { ...machine, profile: next };
    return previous;
  });
}

function findMachine(context: ToolContext, pool: string, vmSession: string, profile = ""): MachineRecord | undefined {
  const state = loadState(context);
  return state.machines[resolveKey(state, pool, vmSession, profile)];
}

function forgetMachine(context: ToolContext, pool: string, vmSession: string, profile = ""): void {
  updateState(context, (state) => {
    delete state.machines[resolveKey(state, pool, vmSession, profile)];
  });
}

export { AREA, STATE_FILE, emptyState, machineKey, resolveKey, loadState, updateState, updateMachine, updateCallMachine, moveSandbox, findMachine, forgetMachine, newMachine };
export type { VmState, MachineRecord, ScreenRecord };
