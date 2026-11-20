// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// Danaco Code — moduł work-mode/command-exec.
//
// Odpowiedzialność: moduł realizuje wykonawców poleceń grup sesji, śledzenia, bramy oraz zasobów.
// Polecenie zmieniające stan zapisuje flagę w stanie sesji, a polecenie widokowe zwraca tekst
// przeznaczony dla Danaco Official bez tury modelu.
//
// Zależności: biblioteki standardowe node:fs, node:zlib i node:path, typy EnvSource i Clock, moduł
// shared/python-json oraz moduły pomocnicze work-mode.
//
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Holding Group Sp. z o.o.

import { existsSync, readFileSync, readdirSync, writeFileSync, mkdirSync } from "node:fs";
import { gzipSync } from "node:zlib";
import { join } from "node:path";
import type { EnvSource } from "../../../config/index.ts";
import type { Clock } from "../../../shared/clock.ts";
import { compareCodePoints } from "../../../shared/python-json.ts";
import { PythonTypeError, pythonErrorText } from "../guards/python-os.ts";
import { PYTHON_WORD_CLASS, pythonSplit, pythonStrip } from "../python-format.ts";
import { EXEC, HUBS } from "./exec-table.ts";
import type { ExecSpec } from "./exec-table.ts";
import { pythonIntFromDigits, pythonIsDigit } from "./python-digits.ts";
import { PythonKeyError } from "./python-errors.ts";
import { decodeUtf8, isOsError, osErrorName } from "./python-io.ts";
import { compactLocalStamp, ProcessTimeout } from "./python-process.ts";
import { dictStrict, isValueError, pyStrOf, subscript } from "./python-string-ops.ts";
import { PythonFloat, isPyDict, parsePythonJson, pyNumber, pyStr, pyTruthy, pythonDumps } from "./python-value.ts";
import type { PyDict, PyValue } from "./python-value.ts";
import { teraz } from "./state.ts";
import { programsPath } from "../guards/host-slots.ts";

const CONFIRM: readonly string[] = ["--tak", "potwierdzam"];
const OUTPUT_LIMIT = 6000;
const MACHINES: readonly string[] = ["windows", "android", "linux", "design-studio"];
const AGENT_TASK_MIN = 20;
const SOURCES: readonly string[] = ["sesja", "hook", "guard", "system", "audit"];

/** Wynik uruchomionego programu; `stdout` i `stderr` są już tekstem. */
interface RunResult {
  readonly returncode: number;
  readonly stdout: string;
  readonly stderr: string;
}

/** Moduł agentów w tle (background_agents.py), ładowany dopiero przy użyciu. */
interface BackgroundAgents {
  listText(session: string): string;
  sessionAgents(session: string): PyDict[];
  load(session: string, number: number): PyDict;
  agentCost(data: PyDict): number;
  previewText(session: string, number: number): string;
  result(session: string, number: number, wait: number): PyDict;
  withoutSignature(text: string): string;
  launch(session: string, model: string, task: string): PyDict;
  agentDescription(data: PyDict, short: boolean, options?: { withTask?: boolean }): string;
  stop(session: string, number: number): PyDict;
  isAgentError(failure: unknown): boolean;
}

/** Kontekst wywołania polecenia przygotowany przez obsługę zdarzeń. */
interface ExecContext {
  command: string;
  state: PyDict;
  magazyn: unknown;
  session: string;
  cwd?: string;
  catalog: PyDict[];
  gateView(alias: string): string | Promise<string>;
  costText(): string | Promise<string>;
  agentsModule(): BackgroundAgents | null;
  agentMessage(number: number, text: string): string | Promise<string>;
}

interface ExecDeps {
  readonly official: (key: string, group: string, values: Record<string, string | number>) => string;
  readonly env: EnvSource;
  readonly clock: Clock;
  readonly run: (argv: readonly string[], timeoutSeconds: number) => RunResult;
  readonly which: (program: string) => string | null;
  readonly workingDirectory: () => string;
  readonly registryDirectory: string;
  readonly costRatesFile: string;
  readonly logTail: (store: unknown, session: string, count: number) => string[];
  readonly logLimit: number;
  readonly loadSession: (store: unknown, session: string) => PyDict;
}

type View = (spec: ExecSpec, id: string, args: string[], ctx: ExecContext, deps: ExecDeps) => string | Promise<string>;

function splitArguments(argument: string | null): [string[], boolean] {
  const tokens = pythonSplit(argument || "");
  return [tokens.filter((token) => !CONFIRM.includes(token.toLowerCase())), tokens.some((token) => CONFIRM.includes(token.toLowerCase()))];
}

function banner(deps: ExecDeps, group: string, key: string, values: Record<string, string | number> = {}): string {
  return deps.official(key, group, values);
}

/** Skraca wynik do limitu, bo widok trafia do okna Danaco Official, a nie do modelu. */
function result(deps: ExecDeps, group: string, command: string, program: string, output: string | null): string {
  let text = pythonStrip(output || "") || "(brak wyjścia)";
  const points = Array.from(text);
  if (points.length > OUTPUT_LIMIT) text = points.slice(0, OUTPUT_LIMIT).join("") + "\n…";
  return banner(deps, group, "work_mode.exec.result", { command, program }) + "\n\n" + text;
}

/**
 * Brak programu daje kod 127, inny błąd uruchomienia kod 1 z nazwą błędu; wynik to kod i
 * połączone wyjście.
 */
function runProgram(deps: ExecDeps, argv: readonly string[], timeout: number): [number, string] {
  let done: RunResult;
  try {
    done = deps.run(argv, timeout);
  } catch (failure) {
    if (isOsError(failure) && (failure as NodeJS.ErrnoException).code === "ENOENT") return [127, ""];
    if (isOsError(failure)) return [1, osErrorName(failure)];
    if (failure instanceof ProcessTimeout) return [1, failure.name];
    throw failure;
  }
  const merged = (done.stdout || "") + (done.stderr && done.returncode !== 0 ? "\n" + done.stderr : "");
  return [done.returncode, pythonStrip(merged)];
}

function programAvailable(deps: ExecDeps, program: string): boolean {
  return Boolean(program) && deps.which(pythonSplit(program)[0] as string) !== null;
}

function workDirectory(deps: ExecDeps, ctx: ExecContext): string {
  const session = deps.env["DANACO_SESSION"];
  const base = session || ctx.cwd || deps.workingDirectory();
  return session ? join(base, "work") : base;
}

function applyFlag(state: PyDict, id: string, argument: string | null, command: string, deps: ExecDeps): [boolean, string] {
  const spec = EXEC[id] as ExecSpec;
  const group = spec.grupa;
  const [args, confirmed] = splitArguments(argument);
  if (spec.potwierdz && !confirmed) return [false, banner(deps, group, "work_mode.exec.confirm", { command })];
  if (spec.potwierdz && pyTruthy(dictStrict(subscript(state, "blokady"))["produkcja"])) return [false, banner(deps, group, "work_mode.exec.production_blocked", { command })];
  let value = spec["value"] as PyValue;
  const keys = Array.isArray(spec["key"]) ? (spec["key"] as string[]) : [spec["key"] as string];
  if (value === "arg") {
    if (args.length === 0) {
      if (pyTruthy(spec["required"] as PyValue)) return [false, banner(deps, group, "work_mode.exec.usage", { command, usage: spec["arg"] as string })];
      value = true;
    } else if (spec["arg"] === "account-N" && !/^account-[0-9]+$/u.test(args[0] as string)) {
      return [false, banner(deps, group, "work_mode.exec.usage", { command, usage: spec["arg"] as string })];
    } else value = args[0] as string;
  } else if (value === "teraz") value = teraz(deps.clock);
  if (!Object.hasOwn(state, "flagi")) state["flagi"] = {};
  const flags = dictStrict(state["flagi"]);
  for (const key of keys) {
    if (value === null) delete flags[key];
    else flags[key] = value;
  }
  const shown = value === null ? "usunięta" : pythonDumps(value, false, false);
  const text = banner(deps, group, value === null ? "work_mode.exec.flag_cleared" : "work_mode.exec.flag_saved", {
    command, flag: keys.map((key) => `flagi.${key}`).join(", "), value: shown,
  });
  return [true, text];
}

function runProgramView(spec: ExecSpec, args: string[], ctx: ExecContext, deps: ExecDeps): string {
  const group = spec.grupa;
  const command = ctx.command;
  const program = spec.program;
  if (!programAvailable(deps, program)) return banner(deps, group, "work_mode.exec.missing", { command, program });
  const required = pyNumber(spec["required"] as PyValue);
  if (pyTruthy(spec["required"] as PyValue) && args.length < required) return banner(deps, group, "work_mode.exec.usage", { command, usage: "argument" });
  const nDefault = Object.hasOwn(spec, "n_default") ? pyStr(spec["n_default"] as PyValue) : "30";
  const n = args.length > 0 && pythonIsDigit(args[0] as string) ? (args[0] as string) : nDefault;
  const limit = String(pythonIntFromDigits(n) < 200n ? pythonIntFromDigits(n) : 200n);
  const template = spec["argv"] as string[];
  const argv = [program, ...template.map((item) => item.replaceAll("{arg0}", args[0] ?? "").replaceAll("{n}", limit))];
  let [code, output] = runProgram(deps, argv, spec["timeout"] as number);
  if (code !== 0 && program === "journalctl") [code, output] = runProgram(deps, ["sudo", "-n", ...argv], spec["timeout"] as number);
  if (code !== 0 && !output) output = `kod wyjścia ${code}`;
  return result(deps, group, command, [program, ...template.slice(0, 2)].join(" ").replaceAll("{n}", "").trim(), output);
}

const viewModelList: View = (spec, _id, _args, ctx, deps) => {
  const data = parsePythonJson(decodeUtf8(readFileSync(deps.costRatesFile)));
  const models = pyTruthy(dictStrict(data)["models"]) ? dictStrict(dictStrict(data)["models"]) : {};
  const rows = Object.entries(models).map(([name, value]) => {
    const rate = dictStrict(value);
    const field = (key: string): string => (Object.hasOwn(rate, key) ? pyStr(rate[key]) : "None");
    return `- ${name}: wejście ${field("input")} USD, wyjście ${field("output")} USD za 1 mln tokenów`;
  });
  return result(deps, spec.grupa, ctx.command, "cost-rates.json", rows.join("\n"));
};

const viewModelCost: View = async (spec, _id, _args, ctx, deps) => result(deps, spec.grupa, ctx.command, "reports.py", await ctx.costText());

/**
 * Narzędzia z rejestru katalogu programów; nieczytelny plik pomijamy, bo rejestr jest
 * współdzielony.
 */
function registry(deps: ExecDeps): PyDict[] {
  const tools: PyDict[] = [];
  let names: string[] = [];
  try {
    names = readdirSync(deps.registryDirectory).filter((name) => name.endsWith(".json") && !name.startsWith("."));
  } catch (failure) {
    if (!isOsError(failure)) throw failure;
  }
  for (const name of names.sort(compareCodePoints)) {
    let data: PyValue;
    try {
      data = parsePythonJson(decodeUtf8(readFileSync(join(deps.registryDirectory, name))));
    } catch (failure) {
      if (isOsError(failure) || isValueError(failure)) continue;
      throw failure;
    }
    const list = isPyDict(data) ? (pyTruthy(data["tools"]) ? data["tools"] : []) : [];
    for (const tool of list as PyValue[]) {
      if (isPyDict(tool) && pyTruthy(tool["command"])) {
        if (!Object.hasOwn(tool, "category")) tool["category"] = isPyDict(data) && Object.hasOwn(data, "category") ? (data["category"] as PyValue) : "";
        tools.push(tool);
      }
    }
  }
  return tools;
}

/**
 * Porównanie jak operator `<` Pythona: napisy z napisami, liczby z liczbami; inne pary dają
 * `TypeError`.
 */
function compareCategories(left: PyValue, right: PyValue): number {
  if (typeof left === "string" && typeof right === "string") return compareCodePoints(left, right);
  const numeric = (value: PyValue): boolean => typeof value === "number" || typeof value === "boolean" || value instanceof PythonFloat;
  if (numeric(left) && numeric(right)) return pyNumber(left) - pyNumber(right);
  throw new PythonTypeError("'<' not supported between instances of different types");
}

/**
 * Liczy wystąpienia wartości w kolejności wartości jak `sorted(dict.items())` Pythona; kontenery
 * i mieszane typy dają `TypeError`.
 */
function countSorted(values: PyValue[]): [PyValue, number][] {
  const counts: [PyValue, number][] = [];
  for (const value of values) {
    if (Array.isArray(value) || isPyDict(value)) throw new PythonTypeError("unhashable type");
    const known = counts.find(([name]) => typeof name === typeof value && pyStr(name) === pyStr(value));
    if (known) known[1] += 1;
    else counts.push([value, 1]);
  }
  if (counts.length > 1) counts.sort((left, right) => compareCategories(left[0], right[0]) || left[1] - right[1]);
  return counts;
}

const viewProgramList: View = (spec, id, args, ctx, deps) => {
  const tools = registry(deps);
  if (id === "program-category" || args.length === 0) {
    const categories = countSorted(tools.map((tool) => tool["category"] as PyValue));
    const rows = categories.map(([name, count]) => `- ${pyStr(name)}: ${count}`);
    return result(deps, spec.grupa, ctx.command, "registry/*.json", `Kategorie (${categories.length}):\n` + rows.join("\n"));
  }
  const names = tools.filter((tool) => tool["category"] === args[0]).map((tool) => pyStr(tool["command"]));
  return result(deps, spec.grupa, ctx.command, "registry/*.json", `Kategoria ${args[0]}: ${names.length} programów\n` + names.slice(0, 80).join(", ") + (names.length > 80 ? " …" : ""));
};

function findTool(deps: ExecDeps, name: string): PyDict | null {
  return registry(deps).find((tool) => tool["command"] === name) ?? null;
}

const viewProgramInfo: View = (spec, _id, args, ctx, deps) => {
  if (args.length === 0) return banner(deps, spec.grupa, "work_mode.exec.usage", { command: ctx.command, usage: "nazwa programu" });
  const tool = findTool(deps, args[0] as string);
  if (tool === null) return banner(deps, spec.grupa, "work_mode.exec.not_found", { command: ctx.command, name: args[0] as string });
  const field = (key: string): string => (Object.hasOwn(tool, key) ? pyStr(tool[key]) : "None");
  const short = pyTruthy(tool["short_description"]) ? pyStr(tool["short_description"]) : "";
  let body: string;
  if (spec["pole"] === "doc") body = pyTruthy(tool["detailed_description"]) ? pyStr(tool["detailed_description"]) : "";
  else if (spec["pole"] === "skill") {
    // Wiersz z plikiem SKILL.md występuje tylko wtedy, gdy katalog skilli katalogu programów istnieje.
    const skills = programsPath("catalog/skills", deps.env);
    body = `skill: ${field("skill")}` + (existsSync(skills) ? `\nplik: ${skills}/${field("skill")}/SKILL.md` : "");
  }
  else if (spec["pole"] === "version") body = `ścieżka: ${field("path")}\nzweryfikowano: ${field("verified")}`;
  else body = `kategoria: ${field("category")}\nścieżka: ${field("path")}\n${short}`;
  return result(deps, spec.grupa, ctx.command, "registry/*.json", body);
};

const viewProgramSearch: View = (spec, _id, args, ctx, deps) => {
  if (args.length === 0) return banner(deps, spec.grupa, "work_mode.exec.usage", { command: ctx.command, usage: "słowa kluczowe" });
  const words = args.map((word) => word.toLowerCase());
  const short = (tool: PyDict): string => (pyTruthy(tool["short_description"]) ? pyStr(tool["short_description"]) : "");
  const hits = registry(deps).filter((tool) => words.every((word) => (pyStr(tool["command"]) + " " + short(tool)).toLowerCase().includes(word)));
  const rows = hits.slice(0, 25).map((tool) => `- ${pyStr(tool["command"])} (${pyStr(tool["category"])}): ${Array.from(short(tool)).slice(0, 90).join("")}`);
  return result(deps, spec.grupa, ctx.command, "registry/*.json", `Trafienia: ${hits.length}\n` + rows.join("\n"));
};

const viewProgramCheck: View = (spec, _id, args, ctx, deps) => {
  if (args.length === 0) return banner(deps, spec.grupa, "work_mode.exec.usage", { command: ctx.command, usage: "nazwa programu" });
  const tool = findTool(deps, args[0] as string);
  const path = deps.which(args[0] as string);
  return result(deps, spec.grupa, ctx.command, "registry/*.json", `w rejestrze katalogu: ${tool ? "tak" : "nie"}\nw PATH: ${path || "nie"}`);
};

function vm(deps: ExecDeps, argv: readonly string[], timeout = 25): [number, string] {
  return runProgram(deps, ["danaco-vm", ...argv], timeout);
}

const viewVmZones: View = (spec, _id, args, ctx, deps) => {
  if (!programAvailable(deps, "danaco-vm")) return banner(deps, spec.grupa, "work_mode.exec.missing", { command: ctx.command, program: "danaco-vm" });
  const [code, out] = args.length > 0 && MACHINES.includes(args[0] as string) ? vm(deps, [args[0] as string, pyTruthy(spec["kolejka"] as PyValue) ? "kolejka" : "stan"]) : vm(deps, ["strefy"]);
  return result(deps, spec.grupa, ctx.command, "danaco-vm", out || `kod wyjścia ${code}`);
};

const viewVmOperation: View = (spec, _id, args, ctx, deps) => {
  const group = spec.grupa;
  const command = ctx.command;
  const operation = spec["operacja"] as string;
  if (!programAvailable(deps, "danaco-vm")) return banner(deps, group, "work_mode.exec.missing", { command, program: "danaco-vm" });
  if (args.length === 0 || !MACHINES.includes(args[0] as string)) return banner(deps, group, "work_mode.exec.usage", { command, usage: MACHINES.join("|") });
  const machine = args[0] as string;
  const rest = args.slice(1);
  const base = join(workDirectory(deps, ctx), "vm-" + machine);
  let argv: string[];
  if (operation === "start") argv = [...(rest.length > 0 ? ["--zadanie", rest[0] as string] : []), machine, "start"];
  else if (operation === "stop") argv = [machine, "stop"];
  else if (operation === "ekran") argv = [machine, "ekran", base + "-ekran.png"];
  else if (operation === "przeslij") {
    if (rest.length === 0) return banner(deps, group, "work_mode.exec.usage", { command, usage: "katalog" });
    argv = [machine, "przeslij", rest[0] as string];
  } else if (operation === "pobierz") {
    if (rest.length === 0) return banner(deps, group, "work_mode.exec.usage", { command, usage: "ścieżki" });
    argv = [machine, "pobierz", ...rest, "--do", base + "-pobrane"];
  } else if (operation === "exec") {
    if (rest.length === 0) return banner(deps, group, "work_mode.exec.usage", { command, usage: "polecenie" });
    const line = rest.join(" ");
    const shells: Record<string, string[]> = { windows: [machine, "ssh", line], linux: [machine, "shell", line], android: [machine, "shell", line] };
    if (!Object.hasOwn(shells, machine)) return banner(deps, group, "work_mode.exec.missing", { command, program: `danaco-vm ${machine} shell` });
    argv = shells[machine] as string[];
  } else {
    const [code, out] = vm(deps, [machine, "stop"]);
    const [code2, out2] = vm(deps, [machine, "start"], 60);
    return result(deps, group, command, "danaco-vm", `stop: ${out || code}\nstart: ${out2 || code2}`);
  }
  const [code, out] = vm(deps, argv, operation === "start" || operation === "exec" ? 60 : 30);
  return result(deps, group, command, "danaco-vm", out || `kod wyjścia ${code}`);
};

function sessionLog(ctx: ExecContext, deps: ExecDeps): string[] {
  return deps.logTail(ctx.magazyn, ctx.session, 200).map((line) => String(line));
}

function journal(deps: ExecDeps, tags: string[], count: number): string {
  const argv = ["journalctl", "--no-pager", "-q", "-n", String(count), ...tags.flatMap((tag) => ["-t", tag])];
  let [code, out] = runProgram(deps, argv, 15);
  if (code !== 0 || !out) [code, out] = runProgram(deps, ["sudo", "-n", ...argv], 15);
  return code === 0 && out ? out : "(brak wpisów albo brak uprawnień do dziennika systemowego)";
}

const viewLogShow: View = (spec, _id, args, ctx, deps) => {
  let source = spec["zrodlo"] as string;
  let rest = args;
  if (rest.length > 0 && SOURCES.includes(rest[0] as string)) {
    source = rest[0] as string;
    rest = rest.slice(1);
  }
  const requested = rest.length > 0 && pythonIsDigit(rest[0] as string) ? Number(pythonIntFromDigits(rest[0] as string)) : 20;
  const count = Math.max(1, Math.min(requested, 200));
  let text: string;
  if (source === "sesja") text = sessionLog(ctx, deps).slice(-count).join("\n") || "(dziennik sesji jest pusty)";
  else if (source === "audit") {
    const rows = sessionLog(ctx, deps).filter((row) => row.includes("polecenie") || row.includes("odmow"));
    text = rows.slice(-count).join("\n") || "(brak wpisów audytowych)";
  } else if (source === "hook") text = journal(deps, ["danaco-work-hook", "danaco-session-hook", "dcc_work_hook"], count);
  else if (source === "guard") text = journal(deps, ["danaco-guard-hook", "dcc_guard_hook"], count);
  else {
    const [code, out] = runProgram(deps, ["journalctl", "--no-pager", "-q", "-p", "warning", "-n", String(count)], 15);
    text = code === 0 && out ? out : "(brak wpisów albo brak uprawnień do dziennika systemowego)";
  }
  return result(deps, spec.grupa, ctx.command, "dziennik: " + source, text);
};

const viewLogSearch: View = (spec, _id, args, ctx, deps) => {
  let level: string | null = null;
  let event: string | null = null;
  const words: string[] = [];
  for (const token of args) {
    if (token.startsWith("poziom=")) level = token.slice(token.indexOf("=") + 1).toLowerCase();
    else if (token.startsWith("zdarzenie=")) event = token.slice(token.indexOf("=") + 1).toLowerCase();
    else words.push(token.toLowerCase());
  }
  const rows = sessionLog(ctx, deps).filter((row) => words.every((word) => row.toLowerCase().includes(word)) && (!level || row.toLowerCase().includes(level)) && (!event || row.toLowerCase().includes(event)));
  return result(deps, spec.grupa, ctx.command, "dziennik: sesja", `Trafienia: ${rows.length}\n` + rows.slice(-30).join("\n"));
};

const viewLogStats: View = (spec, _id, _args, ctx, deps) => {
  const counts = new Map<string, number>();
  for (const row of sessionLog(ctx, deps)) {
    const match = new RegExp(`zdarzenie[^${PYTHON_WORD_CLASS.replace("\\p{L}\\p{N}_", "")}\\p{L}\\p{N}_]+([\\p{L}\\p{N}_.\\-]+)`, "u").exec(row);
    const key = match ? (match[1] as string) : "inne";
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  const body = [...counts].sort((left, right) => compareCodePoints(left[0], right[0])).map(([key, value]) => `- ${key}: ${value}`).join("\n") || "(brak wpisów)";
  let total = 0;
  for (const value of counts.values()) total += value;
  return result(deps, spec.grupa, ctx.command, "dziennik: sesja", `Wpisów: ${total}\n` + body);
};

function exportPath(deps: ExecDeps, ctx: ExecContext, suffix: string): string {
  const directory = workDirectory(deps, ctx);
  mkdirSync(directory, { recursive: true });
  return join(directory, "dziennik-" + compactLocalStamp(deps.clock.now()) + suffix);
}

const viewLogExport: View = (spec, _id, _args, ctx, deps) => {
  const path = exportPath(deps, ctx, ".txt");
  writeFileSync(path, sessionLog(ctx, deps).join("\n") + "\n", "utf8");
  return result(deps, spec.grupa, ctx.command, "dziennik: sesja", `Zapisano plik: ${path}`);
};

const viewLogArchive: View = (spec, _id, _args, ctx, deps) => {
  const path = exportPath(deps, ctx, ".txt.gz");
  writeFileSync(path, gzipSync(Buffer.from(sessionLog(ctx, deps).join("\n") + "\n", "utf8")));
  return result(deps, spec.grupa, ctx.command, "dziennik: sesja", `Zapisano archiwum: ${path}`);
};

const viewLogRotate: View = (spec, _id, args, ctx, deps) => {
  if (args.length > 0 && args[0] === "wymuś") return banner(deps, spec.grupa, "work_mode.exec.missing", { command: ctx.command, program: "danaco-log-rotate" });
  return result(deps, spec.grupa, ctx.command, "state.py", `Rotacja dziennika stanu jest automatyczna po przekroczeniu ${deps.logLimit} bajtów.`);
};

const viewLogCheck: View = (spec, _id, _args, ctx, deps) => {
  let verdict: string;
  try {
    deps.loadSession(ctx.magazyn, ctx.session);
    verdict = "podpis dziennika stanu: poprawny";
  } catch (failure) {
    if (!isOsError(failure) && !isValueError(failure)) throw failure;
    verdict = "podpis dziennika stanu: niepoprawny (" + (isOsError(failure) ? osErrorName(failure) : (failure as Error).name) + ")";
  }
  return result(deps, spec.grupa, ctx.command, "state.py", verdict);
};

const viewLogPurge: View = (spec, _id, _args, ctx, deps) => {
  const directory = workDirectory(deps, ctx);
  let names: string[] = [];
  try {
    names = readdirSync(directory);
  } catch (failure) {
    if (!isOsError(failure)) throw failure;
  }
  const visible = names.filter((name) => !name.startsWith("."));
  const files = [...visible.filter((name) => name.startsWith("dziennik-") && name.endsWith(".txt")), ...visible.filter((name) => name.startsWith("dziennik-") && name.endsWith(".txt.gz"))].map((name) => join(directory, name));
  for (const path of files) runProgram(deps, ["rm", "-f", path], 15);
  return result(deps, spec.grupa, ctx.command, "rm", `Usunięto eksporty dzienników: ${files.length}; dziennik stanu pozostaje.`);
};

function agentNumber(args: string[]): number | null {
  if (args.length === 0) return null;
  const text = (args[0] as string).replace(/^#+/u, "");
  return pythonIsDigit(text) ? Number(pythonIntFromDigits(text)) : null;
}

function missingAgents(spec: ExecSpec, ctx: ExecContext, deps: ExecDeps): string {
  return banner(deps, spec.grupa, "work_mode.exec.missing", { command: ctx.command, program: "background_agents.py" });
}

const viewAgentList: View = (spec, _id, _args, ctx, deps) => {
  const module = ctx.agentsModule();
  return module === null ? missingAgents(spec, ctx, deps) : result(deps, spec.grupa, ctx.command, "background_agents.py", module.listText(ctx.session));
};

const viewAgentStats: View = (spec, _id, _args, ctx, deps) => {
  const module = ctx.agentsModule();
  if (module === null) return missingAgents(spec, ctx, deps);
  const states = countSorted(module.sessionAgents(ctx.session).map((agent) => (Object.hasOwn(agent, "stan") ? (agent["stan"] as PyValue) : "?")));
  const body = states.map(([key, value]) => `- ${pyStr(key)}: ${value}`).join("\n") || "(brak agentów)";
  return result(deps, spec.grupa, ctx.command, "background_agents.py", body);
};

const viewAgentInfo: View = (spec, _id, args, ctx, deps) => {
  const module = ctx.agentsModule();
  const number = agentNumber(args);
  if (module === null) return missingAgents(spec, ctx, deps);
  if (number === null) return banner(deps, spec.grupa, "work_mode.exec.usage", { command: ctx.command, usage: "numer agenta" });
  const data = module.load(ctx.session, number);
  let body: string;
  if (spec["pole"] === "cost") body = `koszt agenta ${number}: ${module.agentCost(data).toFixed(2)} USD`;
  else if (spec["pole"] === "worktree") body = `drzewo robocze: ${pyTruthy(data["worktree"]) ? pyStrOf(data["worktree"]) : pyTruthy(data["katalog"]) ? pyStrOf(data["katalog"]) : "brak"}`;
  else body = ["typ", "stan", "model", "katalog", "zadanie"].filter((key) => Object.hasOwn(data, key)).map((key) => `${key}: ${pyStrOf(data[key])}`).join("\n");
  return result(deps, spec.grupa, ctx.command, "background_agents.py", body);
};

const viewAgentLogs: View = (spec, _id, args, ctx, deps) => {
  const module = ctx.agentsModule();
  const number = agentNumber(args);
  if (module === null || number === null) return banner(deps, spec.grupa, "work_mode.exec.usage", { command: ctx.command, usage: "numer agenta" });
  return result(deps, spec.grupa, ctx.command, "background_agents.py", module.previewText(ctx.session, number));
};

const viewAgentSend: View = async (spec, _id, args, ctx, deps) => {
  const number = agentNumber(args);
  const usage = (): string => banner(deps, spec.grupa, "work_mode.exec.usage", { command: ctx.command, usage: "numer agenta, treść" });
  if (number === null) return usage();
  const text = args.slice(1).join(" ") || (Object.hasOwn(spec, "tekst") ? pyStr(spec["tekst"] as PyValue) : "");
  if (!text) return usage();
  return result(deps, spec.grupa, ctx.command, "background_agents.py", await ctx.agentMessage(number, text));
};

const viewAgentResult: View = (spec, _id, args, ctx, deps) => {
  const module = ctx.agentsModule();
  const number = agentNumber(args);
  if (module === null || number === null) return banner(deps, spec.grupa, "work_mode.exec.usage", { command: ctx.command, usage: "numer agenta" });
  const data = module.result(ctx.session, number, 0);
  const text = pyTruthy(data["wynik"]) ? pyStrOf(data["wynik"]) : pyTruthy(data["blad"]) ? pyStrOf(data["blad"]) : "(wynik jeszcze niedostępny)";
  return result(deps, spec.grupa, ctx.command, "background_agents.py", module.withoutSignature(text));
};

const viewAgentStart: View = (spec, _id, args, ctx, deps) => {
  const module = ctx.agentsModule();
  if (module === null) return missingAgents(spec, ctx, deps);
  const task = pythonStrip(args.join(" "));
  if (Array.from(task).length < AGENT_TASK_MIN) {
    return banner(deps, spec.grupa, "work_mode.exec.usage", { command: ctx.command, usage: `zadanie agenta (co najmniej ${AGENT_TASK_MIN} znaków: cel, zakres, oczekiwany wynik)` });
  }
  let data: PyDict;
  try {
    data = module.launch(ctx.session, "", task);
  } catch (failure) {
    if (!module.isAgentError(failure)) throw failure;
    return banner(deps, spec.grupa, "work_mode.exec.error", { command: ctx.command, error: Array.from((failure as Error).message).slice(0, 300).join("") });
  }
  return result(deps, spec.grupa, ctx.command, "background_agents.py", module.agentDescription(data, false, { withTask: true }));
};

const viewAgentStop: View = (spec, _id, args, ctx, deps) => {
  const module = ctx.agentsModule();
  const number = agentNumber(args);
  if (module === null) return missingAgents(spec, ctx, deps);
  if (number === null) return banner(deps, spec.grupa, "work_mode.exec.usage", { command: ctx.command, usage: "numer agenta" });
  let data: PyDict;
  try {
    data = module.stop(ctx.session, number);
  } catch (failure) {
    if (!module.isAgentError(failure)) throw failure;
    return banner(deps, spec.grupa, "work_mode.exec.error", { command: ctx.command, error: Array.from((failure as Error).message).slice(0, 300).join("") });
  }
  return result(deps, spec.grupa, ctx.command, "background_agents.py", module.agentDescription(data, false));
};

const viewHub: View = (spec, _id, args, ctx, deps) => {
  const words = args.map((word) => word.toLowerCase());
  const rows: string[] = [];
  for (const item of ctx.catalog) {
    if (item["notice_group"] !== spec["grupa_huba"] || Object.hasOwn(HUBS, pyStr(item["id"]))) continue;
    const legacy = Array.isArray(item["legacy_names"]) ? (item["legacy_names"] as string[]) : [];
    const description = Object.hasOwn(item, "description") ? pyStr(item["description"]) : "";
    const haystack = (pyStr(item["name"]) + " " + description + " " + legacy.join(" ")).toLowerCase();
    if (words.every((word) => haystack.includes(word))) rows.push(`- /${pyStr(item["name"])}: ${description}`);
  }
  return result(deps, spec.grupa, ctx.command, "command-catalog.json", `Polecenia grupy: ${rows.length}\n` + rows.slice(0, 60).join("\n"));
};

/** Widoki wywoływane po nazwie z pola `funkcja` wpisu tabeli wykonawców. */
const VIEWS: Readonly<Record<string, View>> = {
  model_list: viewModelList, model_cost: viewModelCost, program_list: viewProgramList, program_info: viewProgramInfo,
  program_search: viewProgramSearch, program_check: viewProgramCheck, vm_zones: viewVmZones, vm_operation: viewVmOperation,
  log_show: viewLogShow, log_search: viewLogSearch, log_stats: viewLogStats, log_export: viewLogExport, log_archive: viewLogArchive,
  log_rotate: viewLogRotate, log_check: viewLogCheck, log_purge: viewLogPurge, agent_list: viewAgentList, agent_stats: viewAgentStats,
  agent_info: viewAgentInfo, agent_logs: viewAgentLogs, agent_send: viewAgentSend, agent_result: viewAgentResult,
  agent_start: viewAgentStart, agent_stop: viewAgentStop, hub: viewHub,
};

/** Baner wyniku polecenia klasy widok; nie zmienia stanu sesji. */
async function run(id: string, argument: string | null, ctx: ExecContext, deps: ExecDeps): Promise<string> {
  const spec = EXEC[id] as ExecSpec;
  const group = spec.grupa;
  const command = ctx.command;
  const [args, confirmed] = splitArguments(argument);
  if (spec.rodzaj === "removed") return banner(deps, group, "work_mode.exec.removed", { command });
  if (spec.potwierdz) {
    if (!confirmed) return banner(deps, group, "work_mode.exec.confirm", { command });
    if (pyTruthy(dictStrict(subscript(ctx.state, "blokady"))["produkcja"])) return banner(deps, group, "work_mode.exec.production_blocked", { command });
  }
  if (spec.rodzaj === "missing") return banner(deps, group, "work_mode.exec.missing", { command, program: spec.program });
  if (spec.rodzaj === "gate-view") return await ctx.gateView(spec["alias"] as string);
  if (spec.rodzaj === "program") return runProgramView(spec, args, ctx, deps);
  if (!Object.hasOwn(spec, "funkcja")) throw new PythonKeyError("funkcja");
  const view = VIEWS[spec["funkcja"] as string];
  if (view === undefined) throw new PythonTypeError("'NoneType' object is not callable");
  try {
    return await view(spec, id, args, ctx, deps);
  } catch (failure) {
    const keyError = failure instanceof Error && failure.name === "KeyError";
    if (!isOsError(failure) && !isValueError(failure) && !keyError) throw failure;
    const name = isOsError(failure) ? osErrorName(failure) : (failure as Error).name;
    const text = isOsError(failure) ? pythonErrorText(failure) : keyError ? `'${(failure as Error).message}'` : (failure as Error).message;
    return banner(deps, group, "work_mode.exec.error", { command, error: name + ": " + Array.from(text).slice(0, 160).join("") });
  }
}

export { CONFIRM, OUTPUT_LIMIT, MACHINES, AGENT_TASK_MIN, VIEWS, splitArguments, result, runProgram, programAvailable, workDirectory, applyFlag, registry, run };
export type { RunResult, BackgroundAgents, ExecContext, ExecDeps, View };

// Copyright (c) 2026 Danaco Holding Group Sp. z o.o. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe; wykorzystanie i redystrybucja wyłącznie na podstawie odrębnej licencji.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
