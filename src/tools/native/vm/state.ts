// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł: trwały stan sesji maszyn wirtualnych w obszarze sesji Code CLI.
// Odpowiedzialność: moduł definiuje model stanu pojedynczych maszyn (czasy, przesyły, zrzuty oraz
// samoczynne zatrzymanie) i stanu całego pakietu, wyznacza klucze wpisów oraz odczytuje, zmienia
// i zapisuje stan jako jednostkę synchroniczną, w tym przeniesienie wpisu sandboxa studia.
// Zależności: moduł korzysta z funkcji systemu plików środowiska wykonawczego, z typu ToolContext
// rdzenia narzędzi oraz z wyboru profilu i typu wywołania modułu call.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { ToolContext } from "../core/index.ts";
import { profileOf } from "./call.ts";
import type { Call } from "./call.ts";

/** Nazwa obszaru pakietu w katalogu sesji Code CLI, rozwiązywanego w czasie uruchomienia. */
const AREA = "vm";
/** Nazwa pliku przechowującego stan pakietu w obszarze sesji. */
const STATE_FILE = "state.json";

/** Zapis ostatniego zrzutu ekranu maszyny: ścieżka pliku oraz wymiary obrazu. */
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
  /** Operacje w toku: czas startu przypisany do wywołania. */
  busy?: Record<string, number>;
}

/** Pełny stan pakietu: odczyty skilli maszyn, wpisy maszyn, skróty stanów pul oraz licznik numeracji. */
interface VmState {
  /** Odczyty skilli maszyn: czas odczytu przypisany do puli. */
  skills: Record<string, number>;
  machines: Record<string, MachineRecord>;
  /** Skróty ostatnich stanów pul do `unchanged_since`. */
  etags: Record<string, string>;
  counter: number;
}

/**
 * Tworzy pusty stan pakietu bez odczytów skilli, maszyn i skrótów.
 *
 * @returns Stan początkowy z pustymi mapami oraz zerowym licznikiem.
 */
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

/**
 * Odczytuje stan pakietu z pliku w obszarze sesji.
 *
 * @param context Kontekst narzędzia udostępniający katalog obszaru sesji.
 * @returns Stan odczytany z pliku uzupełniony wartościami domyślnymi, a przy braku lub błędzie stan pusty.
 */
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

/**
 * Tworzy wpis nowej maszyny z pustymi przesyłami oraz czasami startu i ostatniego użycia ustawionymi na podaną chwilę.
 *
 * @param pool Nazwa puli maszyny.
 * @param vmSession Identyfikator sesji maszyny.
 * @param now Bieżąca chwila jako znacznik czasu.
 * @returns Wpis maszyny w stanie początkowym.
 */
function newMachine(pool: string, vmSession: string, now: number): MachineRecord {
  return { pool, vmSession, startedAt: now, usedAt: now, ttlMin: null, getOnStop: [], getTarget: "", profile: "", uploaded: {}, fetched: {}, screen: null, launchedAt: null, launchStamp: null, busy: {} };
}

/**
 * Zmienia wpis maszyny w stanie, tworząc go przy braku, i zapisuje stan.
 *
 * @param context Kontekst narzędzia udostępniający obszar sesji oraz zegar.
 * @param pool Nazwa puli maszyny.
 * @param vmSession Identyfikator sesji maszyny.
 * @param change Funkcja zmieniająca wpis maszyny i zwracająca wartość wyniku.
 * @param profile Profil sandboxa studia składający się na klucz wpisu; w pozostałych pulach pusty.
 * @returns Wartość zwrócona przez funkcję zmieniającą.
 */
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

/**
 * Odnajduje wpis maszyny w bieżącym stanie.
 *
 * @param context Kontekst narzędzia udostępniający obszar sesji.
 * @param pool Nazwa puli maszyny.
 * @param vmSession Identyfikator sesji maszyny.
 * @param profile Profil sandboxa studia składający się na klucz wpisu; w pozostałych pulach pusty.
 * @returns Wpis maszyny albo wartość `undefined`, gdy wpis nie istnieje.
 */
function findMachine(context: ToolContext, pool: string, vmSession: string, profile = ""): MachineRecord | undefined {
  const state = loadState(context);
  return state.machines[resolveKey(state, pool, vmSession, profile)];
}

/**
 * Usuwa wpis maszyny ze stanu i zapisuje stan.
 *
 * @param context Kontekst narzędzia udostępniający obszar sesji.
 * @param pool Nazwa puli maszyny.
 * @param vmSession Identyfikator sesji maszyny.
 * @param profile Profil sandboxa studia składający się na klucz wpisu; w pozostałych pulach pusty.
 * @returns Nie zwraca wartości.
 */
function forgetMachine(context: ToolContext, pool: string, vmSession: string, profile = ""): void {
  updateState(context, (state) => {
    delete state.machines[resolveKey(state, pool, vmSession, profile)];
  });
}

export { AREA, STATE_FILE, emptyState, machineKey, resolveKey, loadState, updateState, updateMachine, updateCallMachine, moveSandbox, findMachine, forgetMachine, newMachine };
export type { VmState, MachineRecord, ScreenRecord };

// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe produktu Danaco Code udostępniane na warunkach licencji własnościowej;
// redystrybucja oraz modyfikacja bez pisemnej zgody podmiotu uprawnionego są zabronione.
// Wsparcie: support@danaco-group.pl.
// Koniec pliku.
