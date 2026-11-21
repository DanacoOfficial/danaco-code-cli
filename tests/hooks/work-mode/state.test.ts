// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
import { afterAll, expect, test } from "bun:test";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  Store,
  active,
  agentState,
  agentsDescription,
  clientLocksLimit,
  consumeApproval,
  descriptionWhole,
  empty,
  grantApproval,
  logTail,
  newState,
  overrideAgents,
  removeOverridesAgents,
  safeSession,
  startupLocks,
  timeIso,
} from "../../../src/hooks/danaco/work-mode/state.ts";
import { PythonFloat } from "../../../src/hooks/danaco/work-mode/python-value.ts";

const FIXED_MS = 1763467200000; // Chwila 2025-11-18T12:00:00Z; strefa czasowa nie wpływa na wynik, ponieważ podpis jest liczony z treści.
const clock = { now: () => FIXED_MS, monotonicNow: () => 0, setTimeout: () => () => {} };
const randomBytes = (n: number): Uint8Array => new Uint8Array(n).fill(0xab);
const messages = { text: (k: string) => k } as never;
const chatSilence = { publishGate: () => {}, statusLine: () => "LINIA-CZATU" };

function deps(env: Record<string, string | undefined> = {}): never {
  return { messages, clock, randomBytes, env, chatSilence } as never;
}

const roots: string[] = [];
function freshStore(): Store {
  const root = mkdtempSync(join(tmpdir(), "wm-state-"));
  roots.push(root);
  mkdirSync(join(root, "sesje"), { recursive: true, mode: 0o700 });
  writeFileSync(join(root, "klucz"), Buffer.alloc(32, 0x4b));
  chmodSync(join(root, "klucz"), 0o600);
  return new Store(root, deps());
}

function allEqual(locks: Record<string, boolean>, value: boolean): boolean {
  return Object.values(locks).every((v) => v === value);
}

afterAll(() => {
  for (const root of roots) rmSync(root, { recursive: true, force: true });
});

test("a new session with no managed locks and no account module carries no locks", () => {
  const state: any = newState("sesja-1", deps({}));
  expect(allEqual(state.blokady, false)).toBe(true);
});

test("default locks are read from DANACO_WORK_DEFAULT_LOCKS keeping only known state keys", () => {
  const state: any = newState("sesja-2", deps({ DANACO_WORK_DEFAULT_LOCKS: "bash,python,nieznane, git" }));
  const on = Object.entries(state.blokady as Record<string, boolean>).filter(([, v]) => v).map(([k]) => k);
  expect(on.sort()).toEqual(["bash", "git", "python"]);
});

test("startup locks fall back to the server standard when nothing is configured", () => {
  expect(startupLocks(deps({}))).toEqual(["sleep", "kopie", "masowe", "sudo"]);
});

test("startup locks from the environment drop names that are not state keys", () => {
  expect(startupLocks(deps({ DANACO_WORK_DEFAULT_LOCKS: "bash,python,nieznane, git" }))).toEqual(["bash", "python", "git"]);
});

test("a safe session name replaces foreign characters, trims dots and caps at 120 code points", () => {
  expect(["", "a/b łąka", "...hi...", "x".repeat(130)].map((x) => safeSession(x))).toEqual([
    "bez-sesji",
    "a_b___ka",
    "hi",
    "x".repeat(120),
  ]);
});

test("a null or false session name yields the placeholder bez-sesji", () => {
  expect([safeSession(null), safeSession(false)]).toEqual(["bez-sesji", "bez-sesji"]);
});

test("the client lock limit honours the environment and treats zero or negative as no limit", () => {
  expect(clientLocksLimit({})).toBe(8);
  expect(clientLocksLimit({ DANACO_STOP_HOOK_BLOCK_CAP: "0" })).toBeNull();
  expect(clientLocksLimit({ DANACO_STOP_HOOK_BLOCK_CAP: "3" })).toBe(3);
  expect(clientLocksLimit({ DANACO_STOP_HOOK_BLOCK_CAP: "-5" })).toBeNull();
  expect(clientLocksLimit({ DANACO_STOP_HOOK_BLOCK_CAP: "xx" })).toBe(8);
  expect(clientLocksLimit({ DANACO_STOP_HOOK_BLOCK_CAP: " 4 " })).toBe(4);
});

test("an ISO timestamp parses to epoch seconds and a non-date yields null", () => {
  expect(timeIso("2026-11-18T12:00:00+00:00")).toBe(1795003200);
  expect(timeIso("nie-data")).toBeNull();
  expect(timeIso("2026-13-01")).toBeNull();
});

test("uzupelnij fills missing keys and replaces non-dict values that should be dictionaries", () => {
  const part: any = { sesja: "s-part", blokady: { bash: true }, praca: { wlaczona: true }, agenci: "zle", limit: 7, cost: { usd: 1.5 } };
  const state: any = Store.uzupelnij(part, "s-part");
  expect(state.blokady.git).toBe(false);
  expect(state.agenci.ustawione).toBe(false);
  expect(state.limit.enabled).toBe(false);
  expect(state.cost.usd).toBe(1.5);
});

test("the subagent state inherits main locks unless a per-mode override replaces them", () => {
  const ag: any = empty("s-ag");
  ag.blokady.bash = true;
  ag.agenci.praca = true;
  ag.agenci.nadpisane = { python: true, czytanie: true };
  const result: any = agentState(ag);
  expect(result.blokady.bash).toBe(true);
  expect(result.blokady.python).toBe(true);
  expect(result.praca.wlaczona).toBe(true);
  expect(result.praca.czytanie).toBe(true);
});

test("granting then consuming approval counts down and removes the grant on the last unit", () => {
  const gr: any = empty("s-gr");
  grantApproval(gr, 3, 1000, 15);
  expect(consumeApproval(gr, 1000)).toBe(2);
  expect(consumeApproval(gr, 1000)).toBe(1);
  expect(consumeApproval(gr, 1000)).toBe(0);
  expect(gr.agenci.zgoda).toBeUndefined();
});

test("an expired approval is rejected and removed", () => {
  const exp: any = empty("x");
  grantApproval(exp, 5, 1000, 15);
  expect(consumeApproval(exp, 999999)).toBeNull();
});

test("removing a subagent override makes that mode inherit the main session again", () => {
  const ov: any = empty("s-ov");
  overrideAgents(ov, "bash", true);
  overrideAgents(ov, "czytanie", true);
  removeOverridesAgents(ov, ["bash"]);
  expect(ov.agenci.nadpisane).toEqual({ czytanie: true });
});

test("active restrictions list the work mode and every enabled lock", () => {
  const ag: any = empty("s-ag");
  ag.blokady.bash = true;
  ag.praca.wlaczona = true;
  expect(active(ag)).toEqual(["praca", "bash"]);
});

test("a fresh load on an existing state directory returns a new session state", () => {
  const store = freshStore();
  const state: any = store.load("live-1");
  expect(allEqual(state.blokady, false)).toBe(true);
});

test("a saved session file is byte-identical to the original Python implementation", () => {
  const store = freshStore();
  const state: any = store.load("live-1");
  state.blokady.git = true;
  store.save(state, { zdarzenie: "zmiana", powod: "test" } as never);
  const expected =
    '{"stan": {"wersja": 1, "sesja": "live-1", "praca": {"wlaczona": false, "zlecenie": "", "od": null, "oddania": 0, "obsluzone": null, "czytanie": false, "zastosowane": [], "zastosowane_id": {}}, "flagi": {}, "blokady": {"bash": false, "python": false, "masowe": false, "reczne": false, "sleep": false, "podagenci": false, "sudo": false, "siec": false, "zapis": false, "pytania": false, "kopie": false, "usuwanie": false, "git": true, "produkcja": false}, "agenci": {"ustawione": false, "praca": false, "czytanie": false, "blokady": {"bash": false, "python": false, "masowe": false, "reczne": false, "sleep": false, "podagenci": false, "sudo": false, "siec": false, "zapis": false, "pytania": false, "kopie": false, "usuwanie": false, "git": false, "produkcja": false}}, "nadzor": {"wlaczony": false, "minuty": null, "model": "", "model_nazwa": "", "wytyczne": "", "od": null, "wylaczony": null}, "debug": {"wlaczony": false, "model": "", "model_nazwa": "", "uwagi": "", "zakres": [], "repo": "", "od": null, "wylaczony": null}, "limit": {"enabled": false, "usd": null, "turns": null, "minutes": null, "tokens_m": null, "initial": {}, "since": null, "base": {}, "warned": false, "reached": false, "case": null, "resume": null}, "scope": {"enabled": false, "dirs": [], "since": null}, "cost": {"usd": 0.0, "tokens": 0, "turns": 0, "offsets": {}, "ids": {}, "by_model": {}}, "team": {"active": false, "id": null, "since": null, "budget_usd": null, "stopped_at": null, "refreshed_at": 0.0}, "zmieniono": "2025-11-18T12:00:00+00:00"}, "podpis": "6afd28d0a7be88f454006941448cd8d735f1a7a75c9f1b1fdfb2be1f612169c3"}';
  expect(readFileSync(store.file("live-1"), "utf8")).toBe(expected);
});

test("a deleted session file is restored from the signed snapshot in the journal", () => {
  const store = freshStore();
  const state: any = store.load("live-1");
  state.blokady.git = true;
  store.save(state, { zdarzenie: "zmiana", powod: "test" } as never);
  unlinkSync(store.file("live-1"));
  const restored: any = store.load("live-1");
  expect(restored.blokady.git).toBe(true);
});

test("a tampered session file with no journal snapshot falls back to the fully locked safe state", () => {
  const store = freshStore();
  writeFileSync(store.file("tamper-1"), '{"stan": {"sesja": "tamper-1"}, "podpis": "zle"}');
  const state: any = store.load("tamper-1");
  expect(allEqual(state.blokady, true)).toBe(true);
  expect(state.praca.wlaczona).toBe(true);
});

test("the journal tail lists the recorded session events newest last", () => {
  const store = freshStore();
  const state: any = store.load("live-1");
  state.blokady.git = true;
  store.save(state, { zdarzenie: "zmiana", powod: "test" } as never);
  unlinkSync(store.file("live-1"));
  store.load("live-1");
  expect(logTail(store, "live-1", messages)).toEqual([
    "  2025-11-18T12:00:00  zmiana              test",
    "  2025-11-18T12:00:00  naruszenie-stanu",
  ]);
});

test("the whole state description matches the original under identity message templates", () => {
  const desc: any = empty("s-desc12");
  desc.praca.wlaczona = true;
  desc.praca.zlecenie = "zrób\nto";
  desc.blokady.bash = true;
  desc.limit = { enabled: true, usd: new PythonFloat(2.5), turns: null, minutes: 30, tokens_m: null, reached: false };
  desc.scope = { enabled: true, dirs: ["/a", "/b"] };
  desc.nadzor = { wlaczony: true, minuty: 10, model: "m", model_nazwa: "M" };
  desc.debug = { wlaczony: true, model: "d", model_nazwa: "D" };
  const expected =
    "work_mode.state.main_header\n\nwork_mode.state.work_on\nwork_mode.state.work_order\nwork_mode.state.client_cap\nwork_mode.state.read_only_off\nLINIA-CZATU\nwork_mode.state.lock_on\nwork_mode.state.lock_off\nwork_mode.state.lock_off\nwork_mode.state.lock_off\nwork_mode.state.lock_sleep_work\nwork_mode.state.lock_off\nwork_mode.state.lock_off\nwork_mode.state.lock_off\nwork_mode.state.lock_off\nwork_mode.state.lock_questions_work\nwork_mode.state.lock_off\nwork_mode.state.lock_off\nwork_mode.state.lock_off\nwork_mode.state.lock_off\nwork_mode.state.scope_on\nwork_mode.state.limit_on\n\nwork_mode.state.agents_header\n\nwork_mode.state.agents_work_off\nwork_mode.state.agents_read_only_off\nwork_mode.state.lock_on\nwork_mode.state.lock_off\nwork_mode.state.lock_off\nwork_mode.state.lock_off\nwork_mode.state.lock_off\nwork_mode.state.lock_off\nwork_mode.state.lock_off\nwork_mode.state.lock_off\nwork_mode.state.lock_off\nwork_mode.state.lock_off\nwork_mode.state.lock_off\nwork_mode.state.lock_off\nwork_mode.state.lock_off\nwork_mode.state.lock_off\n\nwork_mode.state.supervisor_on\nwork_mode.state.debugger_on";
  expect(descriptionWhole(desc, { messages, env: {}, chatSilence } as never)).toBe(expected);
});

test("the subagent description lists both work modes and the subagent lock rows", () => {
  const ag: any = empty("s-ag");
  ag.blokady.bash = true;
  ag.agenci.praca = true;
  ag.agenci.nadpisane = { python: true, czytanie: true };
  const expected =
    "work_mode.state.agents_header\n\nwork_mode.state.agents_work_on\nwork_mode.state.agents_read_only_on\nwork_mode.state.lock_on\nwork_mode.state.lock_on\nwork_mode.state.lock_off\nwork_mode.state.lock_off\nwork_mode.state.lock_sleep_work\nwork_mode.state.lock_off\nwork_mode.state.lock_off\nwork_mode.state.lock_off\nwork_mode.state.lock_off\nwork_mode.state.lock_questions_work\nwork_mode.state.lock_off\nwork_mode.state.lock_off\nwork_mode.state.lock_off\nwork_mode.state.lock_off";
  expect(agentsDescription(ag, messages)).toBe(expected);
});
