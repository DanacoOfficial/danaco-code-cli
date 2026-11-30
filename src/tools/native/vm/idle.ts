// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł: samoczynne zatrzymanie sesji maszyn wirtualnych po okresie bezczynności.
// Odpowiedzialność: moduł oblicza czas pozostały do zatrzymania, planuje i odwołuje zadanie odroczone
// zatrzymania, oznacza początek i koniec operacji na maszynie, zatrzymuje sesje po upływie limitu wraz
// z pobraniem wskazanych ścieżek oraz prowadzi tor zapasowy dla sesji bez zaplanowanego zadania.
// Zależności: moduł korzysta z funkcji formatDuration i typu ToolError oraz ToolResult rdzenia narzędzi,
// z rozsyłania wywołań i odczytu pól wejścia, z wyboru i zwolnienia formy sesji, z nazewnictwa narzędzi,
// z funkcji skrótu, z operacji na stanie maszyn oraz z pobierania ścieżek modułu transfer.

import { formatDuration, ToolError } from "../core/index.ts";
import type { ToolResult } from "../core/index.ts";
import { dispatch, invalid, listOf, profileOf, textOf } from "./call.ts";
import type { Call } from "./call.ts";
import { releaseSession, sessionForm } from "./forms.ts";
import { toolName } from "./names.ts";
import { shortHash } from "./output.ts";
import { findMachine, forgetMachine, loadState, machineKey, updateCallMachine } from "./state.ts";
import type { MachineRecord } from "./state.ts";
import { fetchPaths } from "./transfer.ts";

const MINUTE_MS = 60_000;
/** Przedrostek nazwy zadania odroczonego rdzenia, które zatrzymuje sesję po bezczynności. */
const IDLE_PREFIX = "vm-ttl-";

/** Nazwa zadania odroczonego sesji maszyny (w puli studia także profilu); skrót zastępuje znaki niedozwolone w nazwie zadania. */
function idleName(pool: string, vmSession: string, profile = ""): string {
  const sandbox = pool === "design-studio" && profile !== "" ? "/" + profile : "";
  return IDLE_PREFIX + pool + "-" + shortHash(vmSession + sandbox, 12);
}

function machineIdleName(machine: MachineRecord): string {
  return idleName(machine.pool, machine.vmSession, machine.profile);
}

function labelOf(machine: MachineRecord): string {
  return machineKey(machine.pool, machine.vmSession, machine.profile);
}

/** Operacje w toku nie starsze niż najdłuższa operacja; starsze wpisy pochodzą z przerwanych wywołań. */
function activeCalls(call: Call, machine: MachineRecord): number {
  const { EXEC_TIMEOUT_MAX_S, CLIENT_MARGIN_S } = call.settings.numbers;
  const oldest = call.context.clock.now() - (EXEC_TIMEOUT_MAX_S + CLIENT_MARGIN_S) * 1000;
  return Object.values(machine.busy ?? {}).filter((since) => since >= oldest).length;
}

/** Czas do samoczynnego zatrzymania w ms; wartość niedodatnia oznacza przekroczony limit bezczynności. */
function idleLeftMs(call: Call, machine: MachineRecord): number {
  if (machine.ttlMin === null) return Number.POSITIVE_INFINITY;
  const limit = machine.ttlMin * MINUTE_MS;
  return activeCalls(call, machine) > 0 ? limit : limit - (call.context.clock.now() - machine.usedAt);
}

/** Funkcja dotyczy: wejście wywołania zatrzymującego: sesja, znacznik zatrzymania po bezczynności i profil sandboxa. */
function idleInput(machine: MachineRecord): Record<string, unknown> {
  const profile = machine.pool === "design-studio" && machine.profile !== "" ? { profile: machine.profile } : {};
  return { vm_session: machine.vmSession, idle_stop: true, ...profile };
}

/**
 * Ustawia na zegarze rdzenia zatrzymanie sesji po `ttl_min` bezczynności albo usuwa je, gdy sesja nie ma limitu.
 * Zwraca uwagę do wyniku, gdy zadania odroczonego nie dało się ustawić.
 */
function armIdle(call: Call, delayMs?: number): string {
  const machine = findMachine(call.context, call.pool, call.vmSession, profileOf(call));
  const name = idleName(call.pool, call.vmSession, machine?.profile ?? profileOf(call));
  if (machine === undefined || machine.ttlMin === null) {
    call.context.deferred.cancel(name);
    return "";
  }
  try {
    call.context.deferred.set({ name, delayMs: Math.max(Math.ceil(delayMs ?? machine.ttlMin * MINUTE_MS), 0), tool: toolName(call.pool, "stop"), input: idleInput(machine), delivery: "all" });
    return "";
  } catch (error) {
    if (!(error instanceof ToolError)) throw error;
    return "samoczynne zatrzymanie " + labelOf(machine) + " bez zegara (" + error.code + "): nastąpi przy najbliższym wywołaniu narzędzia maszyn po limicie bezczynności";
  }
}

/** Oznacza początek operacji na maszynie: czas użycia i wpis operacji w toku. */
function beginUse(call: Call): void {
  if (findMachine(call.context, call.pool, call.vmSession, profileOf(call)) === undefined) return;
  const now = call.context.clock.now();
  updateCallMachine(call, (machine) => {
    machine.usedAt = now;
    machine.busy = { ...machine.busy, [call.context.call.id]: now };
  });
}

/** Kończy operację: czas użycia, usunięcie wpisu operacji w toku i odliczanie bezczynności od nowa. */
function endUse(call: Call): string {
  if (findMachine(call.context, call.pool, call.vmSession, profileOf(call)) !== undefined) {
    updateCallMachine(call, (machine) => {
      machine.usedAt = call.context.clock.now();
      const busy = { ...machine.busy };
      delete busy[call.context.call.id];
      machine.busy = busy;
    });
  }
  return armIdle(call);
}

interface IdleOutcome {
  text: string;
  stopped: boolean;
}

/** Zatrzymuje sesję po limicie bezczynności; nieudane pobranie `get_on_stop` zostawia maszynę. */
async function stopExpired(call: Call, machine: MachineRecord): Promise<IdleOutcome> {
  const pool = machine.pool as Call["pool"];
  const form = sessionForm(call, pool, machine.vmSession, machine.profile) ?? call.form;
  const other: Call = { ...call, pool, form, vmSession: machine.vmSession, input: { profile: machine.profile } };
  let fetched = "";
  if (machine.getOnStop.length > 0) {
    const outcome = await fetchPaths(other, machine.getOnStop, machine.getTarget, { newerOnly: false });
    if (outcome.isError === true) return { text: "sesja " + labelOf(machine) + " po limicie bezczynności: pobranie nieudane, maszyna działa nadal", stopped: false };
    fetched = "; " + (outcome.text.split("\n")[0] ?? "");
  }
  const result = await dispatch(other, { op: "stop" }, call.settings.numbers.STOP_TIMEOUT_S);
  const stopped = result.code === 0;
  if (stopped && releaseSession(other)) {
    forgetMachine(call.context, machine.pool, machine.vmSession, machine.profile);
    call.context.deferred.cancel(machineIdleName(machine));
  }
  call.context.audit({ event: "vm_idle_stop", pool: machine.pool, vm_session: machine.vmSession, ok: stopped });
  return { text: (stopped ? "samoczynnie zatrzymano " : "nie udało się zatrzymać ") + labelOf(machine) + " (bezczynność ponad " + String(machine.ttlMin) + " min)" + fetched, stopped };
}

/**
 * Zatrzymanie zlecone zegarem rdzenia (`idle_stop=true`): działa wyłącznie po upływie `ttl_min`,
 * a wcześniej jedynie przesuwa odliczanie, więc nie omija planu zatrzymania.
 */
async function idleStop(call: Call): Promise<ToolResult> {
  if (textOf(call.input, "plan_id") !== "" || listOf(call.input, "get_paths").length > 0) throw invalid("Pole idle_stop wyklucza pola plan_id i get_paths.");
  const machine = findMachine(call.context, call.pool, call.vmSession, profileOf(call));
  if (machine === undefined || machine.ttlMin === null) throw invalid("Pole idle_stop dotyczy wyłącznie sesji uruchomionej z ttl_min.", "Zatrzymanie ręczne: wywołanie bez plan_id zwraca plan.");
  const left = idleLeftMs(call, machine);
  const data = { pool: machine.pool, vm_session: machine.vmSession };
  if (left > 0) {
    const reason = activeCalls(call, machine) > 0 ? "trwa operacja" : "użyta " + formatDuration(call.context.clock.now() - machine.usedAt) + " temu";
    const note = armIdle(call, left);
    return { text: ["sesja " + labelOf(machine) + " nie jest bezczynna (" + reason + "); samoczynne zatrzymanie za " + formatDuration(left), ...(note === "" ? [] : [note])].join("\n"), data: { ...data, state: "running" } };
  }
  const outcome = await stopExpired(call, machine);
  return { text: outcome.text, ...(outcome.stopped ? {} : { isError: true }), data: { ...data, state: outcome.stopped ? "stopped" : "running", reason: "idle" } };
}

/**
 * Tor zapasowy: zatrzymuje inne sesje po limicie bezczynności, które nie mają zadania odroczonego
 * (limit zadań rdzenia albo stan sprzed wprowadzenia zegara); zwraca wiersze informacji do wyniku.
 */
async function sweepIdle(call: Call): Promise<string[]> {
  const own = idleName(call.pool, call.vmSession, findMachine(call.context, call.pool, call.vmSession, profileOf(call))?.profile ?? profileOf(call));
  const expired = Object.values(loadState(call.context).machines).filter(
    (machine) => machine.ttlMin !== null && machineIdleName(machine) !== own && idleLeftMs(call, machine) < 0 && call.context.deferred.get(machineIdleName(machine)) === undefined,
  );
  const notes: string[] = [];
  for (const machine of expired) notes.push((await stopExpired(call, machine)).text);
  return notes;
}

export { IDLE_PREFIX, idleName, idleLeftMs, armIdle, beginUse, endUse, stopExpired, idleStop, sweepIdle };

// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe produktu Danaco Code udostępniane na warunkach licencji własnościowej;
// redystrybucja oraz modyfikacja bez pisemnej zgody podmiotu uprawnionego są zabronione.
// Wsparcie: support@danaco-group.pl.
// Koniec pliku.
