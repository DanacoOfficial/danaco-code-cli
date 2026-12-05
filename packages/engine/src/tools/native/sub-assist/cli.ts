#!/usr/bin/env bun
// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/tools/native/sub-assist/cli.ts
// Responsibility:   Moduł cli.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { processEnvironment } from "@danaco-code-cli/config/environment.ts";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { Executor, ToolRegistry, contextual, errorText } from "../core/index.ts";
import type { DeliveryChannel, DeliveryEvent, EnvSource, ResultEvent, ToolContext } from "../core/index.ts";
import { tools as queueTools } from "../prompt-query/index.ts";
import { tools } from "./index.ts";
import type { PromptQueuePort, QueuedPrompt } from "./prompt/dispatch.ts";
import { OperatorGate } from "./shared/access.ts";
import type { MainContextProvider, MainSessionContext } from "./shared/context.ts";
import { ASSISTANT_IDS, profileOf } from "./shared/profile.ts";
import type { AssistantId } from "./shared/profile.ts";
import { AREA, PREFIX, SERVICES } from "./shared/settings.ts";
import type { WindowEvent, WindowSink } from "./shared/window.ts";

const USAGE = [
  "Użycie: bun native/sub-assist/cli.ts [--assistant subprom|subcor|subver|all] [opcje] <polecenie> [argument]",
  "",
  "Okna: subprom (asystent promptu, domyślne), subcor (koordynator), subver (weryfikator); all dotyczy poleceń status, open, close.",
  "",
  "Polecenia wspólne:",
  "  status                    stan okna",
  "  open | close              otwiera albo zamyka okno boczne",
  "  events                    zdarzenia okna bocznego (--after N)",
  "",
  "Asystent promptu (subprom):",
  "  compose TREŚĆ             przekazuje treść do redakcji; „-” czyta treść ze standardowego wejścia",
  "  revise [UWAGI]            przycisk Popraw: nowa wersja według uwag; bez uwag ponawia redakcję po błędzie",
  "  edit TREŚĆ                przycisk Zmień: własne brzmienie propozycji; --handoff oddaje je asystentowi",
  "  approve queue|main        przycisk Zatwierdź: wysyła do kolejki (--position N) albo od razu do agenta głównego",
  "  reject [POWÓD]            przycisk Odrzuć",
  "  answer ODPOWIEDŹ          odpowiada na pytanie asystenta",
  "  list [all|open|closed]    wykaz propozycji",
  "  show                      podgląd propozycji (--version N)",
  "",
  "Koordynator i weryfikator (subcor, subver):",
  "  mode WARTOŚĆ...           przełączniki: watch | on_demand (tryb), auto | consent (samodzielność interwencji)",
  "  trigger WARTOŚĆ...        sposób uruchamiania ocen: parallel (subcor) | turn_end (subver) | periodic, liczba minut (odstęp oceny okresowej)",
  "  assess [PYTANIE]          ocena na żądanie Operatora, opcjonalnie z pytaniem",
  "  tell TREŚĆ                wiadomość Operatora natychmiast do agenta głównego; --stop zatrzymuje turę",
  "  approve | dismiss ID      decyzja o interwencji oczekującej (--reason POWÓD)",
  "  interventions             wykaz interwencji",
  "  ledger [ZAKRES]           rejestr ustaleń: open | active | pending | revoked | all",
  "  ledger_add TREŚĆ          nowa pozycja (--kind RODZAJ, --rule JSON)",
  "  ledger_edit TREŚĆ         poprawka pozycji (--agreement agreement-N, --kind RODZAJ, --rule JSON)",
  "  ledger_confirm | ledger_revoke ID   potwierdzenie albo uchylenie pozycji (--reason POWÓD)",
  "  process | review          koordynator: stan nadzorowanego procesu; przegląd rozmowy i uzupełnienie rejestru",
  "  verdicts [WYNIK]          weryfikator: wykaz werdyktów tur: all | ok | violation | unclear | failed",
  "  evidence | recheck        weryfikator: karta dowodowa tury; żądanie ponownej weryfikacji (--turn N)",
  "",
  "Opcje: --session KATALOG, --proposal proposal-N, --question question-N, --position N, --version N, --after N,",
  "       --handoff, --stop, --kind RODZAJ, --rule JSON, --agreement agreement-N, --reason POWÓD, --turn N,",
  "       --context PLIK.json (kontekst sesji głównej), --queue-command POLECENIE (własne polecenie kolejki zamiast kolejki sesji).",
  "Sesję wskazuje --session albo zmienna DANACO_SESSION. Polecenia wymagają terminala Operatora.",
].join("\n");

/** Program i narzędzie kolejki promptów sesji; bez --queue-command zatwierdzona propozycja trafia do niej z rolą Operatora. */
const QUEUE_PROGRAM = "prompt-query";
const QUEUE_TOOL = "PromptQuery";
/** Stała dotyczy: limit znaków wyjścia polecenia kolejki czytanego po identyfikator pozycji. */
const QUEUE_OUTPUT_CHARS = 4000;

const COMMON: readonly string[] = ["status", "open", "close", "events"];
const PROMPT_COMMANDS: readonly string[] = [...COMMON, "compose", "revise", "edit", "approve", "reject", "answer", "list", "show"];
const GUARD_COMMANDS: readonly string[] = [...COMMON, "mode", "trigger", "assess", "tell", "approve", "dismiss", "interventions", "ledger", "ledger_add", "ledger_edit", "ledger_confirm", "ledger_revoke"];
/** Polecenia z argumentem tekstowym i nazwa parametru narzędzia, do którego trafia. */
const PROMPT_TEXT: Record<string, string> = { compose: "content", revise: "remarks", edit: "content", approve: "target", reject: "reason", answer: "answer", list: "scope" };
/** Stała dotyczy: polecenia własne asystentów nadzorujących, poza poleceniami wspólnymi. */
const ROLE_COMMANDS: Record<string, readonly string[]> = { subcor: ["process", "review"], subver: ["verdicts", "evidence", "recheck"] };
const GUARD_TEXT: Record<string, string> = { verdicts: "outcome", assess: "question", tell: "content", approve: "intervention_id", dismiss: "intervention_id", ledger: "scope", ledger_add: "content", ledger_edit: "content", ledger_confirm: "agreement_id", ledger_revoke: "agreement_id" };
const VALUE_OPTIONS: Record<string, string> = {
  "--assistant": "assistant",
  "--session": "session",
  "--proposal": "proposal_id",
  "--question": "question_id",
  "--position": "position",
  "--version": "version",
  "--after": "after",
  "--kind": "kind",
  "--rule": "rule",
  "--agreement": "agreement_id",
  "--reason": "reason",
  "--turn": "turn",
  "--context": "context",
  "--queue-command": "queue_command",
};
const FLAG_OPTIONS: Record<string, string> = { "--handoff": "handoff", "--stop": "stop" };
const NUMERIC: readonly string[] = ["position", "version", "after", "turn"];
const LOCAL_OPTIONS: readonly string[] = ["assistant", "session", "context", "queue_command"];
const MODE_WORDS: Record<string, [string, string]> = { watch: ["mode", "watch"], on_demand: ["mode", "on_demand"], auto: ["autonomy", "auto"], consent: ["autonomy", "consent"] };
const TRIGGER_WORDS: readonly string[] = ["parallel", "turn_end", "periodic"];
const CLI_LIMIT = 200_000;

/** Typ dotyczy: wejście i wyjście polecenia; w testach podstawiane w pamięci. */
interface CliIo {
  env: EnvSource;
  interactive: boolean;
  out(text: string): void;
  err(text: string): void;
  /** Wypisuje fragment odpowiedzi asystenta bez końca wiersza. */
  write(text: string): void;
  input(): Promise<string>;
  /** Pole dotyczy: interfejsy podstawiane w miejsce domyślnych (klient modelu, narzędzia asystentów, kolejka, sterowanie). */
  services?: Record<string, unknown>;
  run?(argv: string[], stdin: string): Promise<{ code: number; stdout: string }>;
}

interface Parsed {
  command: string;
  args: string[];
  options: Record<string, string>;
  flags: string[];
  help: boolean;
  /** Okna, których dotyczy polecenie. */
  assistants: AssistantId[];
}

class UsageError extends Error {}

function assistantsOf(parsed: Parsed): AssistantId[] {
  const chosen = parsed.options["assistant"] ?? "subprom";
  if (chosen === "all") {
    if (!COMMON.includes(parsed.command) || parsed.command === "events") throw new UsageError("Wartość all opcji --assistant dotyczy poleceń status, open i close.");
    return [...ASSISTANT_IDS];
  }
  const found = ASSISTANT_IDS.find((id) => id === chosen);
  if (found === undefined) throw new UsageError("Nieznany asystent " + chosen + ".");
  return [found];
}

/** Funkcja dotyczy: słowo wiersza poleceń niebędące opcją z wartością: flaga, pomoc, polecenie albo argument. */
function takeWord(parsed: Parsed, word: string): void {
  const flag = FLAG_OPTIONS[word];
  if (word === "--help" || word === "-h") parsed.help = true;
  else if (flag !== undefined) parsed.flags.push(flag);
  else if (word.startsWith("--")) throw new UsageError("Nieznana opcja " + word + ".");
  else if (parsed.command === "") parsed.command = word;
  else parsed.args.push(word);
}

function checkCommand(parsed: Parsed): void {
  const first = parsed.assistants[0] ?? "subprom";
  const commands = first === "subprom" ? PROMPT_COMMANDS : [...GUARD_COMMANDS, ...(ROLE_COMMANDS[first] ?? [])];
  if (!commands.includes(parsed.command)) throw new UsageError(parsed.command === "" ? "Brak polecenia." : "Nieznane polecenie " + parsed.command + ".");
}

function parse(argv: readonly string[]): Parsed {
  const parsed: Parsed = { command: "", args: [], options: {}, flags: [], help: false, assistants: ["subprom"] };
  for (let index = 0; index < argv.length; index += 1) {
    const word = argv[index] ?? "";
    const option = VALUE_OPTIONS[word];
    if (option === undefined) {
      takeWord(parsed, word);
      continue;
    }
    const value = argv[index + 1];
    if (value === undefined) throw new UsageError("Opcja " + word + " wymaga wartości.");
    parsed.options[option] = value;
    index += 1;
  }
  if (parsed.help) return parsed;
  parsed.assistants = assistantsOf(parsed);
  checkCommand(parsed);
  return parsed;
}

function optionValue(name: string, value: string): unknown {
  if (NUMERIC.includes(name)) return Number(value);
  if (name !== "rule") return value;
  try {
    return JSON.parse(value) as unknown;
  } catch {
    throw new UsageError("Opcja --rule wymaga obiektu JSON.");
  }
}

/** Funkcja dotyczy: polecenie mode: słowa watch, on_demand, auto, consent jako wartości przełączników. */
function modeInput(parsed: Parsed, input: Record<string, unknown>): Record<string, unknown> {
  for (const word of parsed.args) {
    const pair = MODE_WORDS[word];
    if (pair === undefined) throw new UsageError("Polecenie mode przyjmuje wartości: " + Object.keys(MODE_WORDS).join(", ") + ".");
    input[pair[0]] = pair[1];
  }
  return input;
}

/** Funkcja dotyczy: polecenie trigger: słowo sposobu uruchamiania oraz liczba minut odstępu oceny okresowej. */
function triggerInput(parsed: Parsed, input: Record<string, unknown>): Record<string, unknown> {
  for (const word of parsed.args) {
    if (/^\d+$/.test(word)) input["every_min"] = Number(word);
    else if (TRIGGER_WORDS.includes(word)) input["trigger"] = word;
    else throw new UsageError("Polecenie trigger przyjmuje wartości: " + TRIGGER_WORDS.join(", ") + " oraz liczbę minut.");
  }
  return input;
}

/** Funkcja dotyczy: wejście narzędzia z argumentów wiersza poleceń. */
async function toolInput(parsed: Parsed, io: CliIo, assistant: AssistantId): Promise<Record<string, unknown>> {
  const input: Record<string, unknown> = { action: parsed.command, max_chars: CLI_LIMIT };
  for (const [name, value] of Object.entries(parsed.options)) if (!LOCAL_OPTIONS.includes(name)) input[name] = optionValue(name, value);
  for (const flag of parsed.flags) input[flag] = true;
  if (assistant !== "subprom" && parsed.command === "mode") return modeInput(parsed, input);
  if (assistant !== "subprom" && parsed.command === "trigger") return triggerInput(parsed, input);
  const parameter = (assistant === "subprom" ? PROMPT_TEXT : GUARD_TEXT)[parsed.command];
  const joined = parsed.args.join(" ");
  if (parameter === undefined && joined !== "") throw new UsageError("Polecenie " + parsed.command + " nie przyjmuje argumentu.");
  if (parameter !== undefined && joined !== "") input[parameter] = joined === "-" ? (await io.input()).trim() : joined;
  return input;
}

function words(command: string): string[] {
  return command.split(/\s+/).filter((word) => word !== "");
}

/** Funkcja dotyczy: proces polecenia kolejki drogą rdzenia (`context.spawn`): proces zadania z limitem wyjścia i zatrzymaniem razem z zadaniem. */
async function runProcess(context: ToolContext, argv: string[], stdin: string, io: CliIo): Promise<{ code: number; stdout: string }> {
  const done = await context.spawn({ argv, stdin, captureChars: QUEUE_OUTPUT_CHARS });
  if (done.stderr.trim() !== "") io.err(done.stderr.trim());
  return { code: done.exitCode ?? 1, stdout: done.stdout };
}

/** Funkcja dotyczy: kolejka przez polecenie zewnętrzne: `POLECENIE [--position N] add -` z treścią na wejściu. */
function commandQueue(command: string, io: CliIo, context: ToolContext): PromptQueuePort {
  return {
    async add(content, position): Promise<QueuedPrompt> {
      const argv = [...words(command), ...(position === undefined ? [] : ["--position", String(position)]), "add", "-"];
      const outcome = io.run === undefined ? await runProcess(context, argv, content, io) : await io.run(argv, content);
      const match = /(prompt-\d+)(?: nr (\d+))?/.exec(outcome.stdout);
      if (outcome.code !== 0 || match === null) throw new Error("polecenie kolejki zakończyło się kodem " + outcome.code);
      return { id: match[1] ?? "", number: Number(match[2] ?? 0) };
    },
  };
}

type QueueCall = (input: Record<string, unknown>) => Promise<ResultEvent>;

/** Kolejka sesji przez narzędzie kolejki z rolą Operatora: polecenie wpisał Operator w swoim terminalu. */
function nativeQueue(call: QueueCall): PromptQueuePort {
  return {
    async add(content, position): Promise<QueuedPrompt> {
      const event = await call({ action: "add", content, ...(position === undefined ? {} : { position }) });
      const data = (event.data ?? {}) as { items?: string[]; order?: string[] };
      const id = data.items?.[0];
      if (event.isError || id === undefined) throw new Error(event.text.split("\n")[0] ?? "kolejka nie przyjęła pozycji");
      return { id, number: (data.order ?? []).indexOf(id) + 1 };
    },
  };
}

function fileContext(path: string): MainContextProvider {
  return { snapshot: () => JSON.parse(readFileSync(resolve(path), "utf8")) as MainSessionContext };
}

const EVENT_LINES: Partial<Record<WindowEvent["type"], (data: Record<string, unknown>) => string>> = {
  tool_call: (data) => "[sprawdzenie] " + String(data["name"]) + " " + String(data["input"]),
  tool_result: (data) => "[wynik sprawdzenia] " + String(data["name"]) + (data["is_error"] === true ? " (błąd)" : "") + ", " + String(data["chars"]) + " zn.",
  question: (data) => "[pytanie " + String(data["question_id"]) + "] " + String(data["text"]),
  error: (data) => "[błąd] " + String(data["message"]),
  mode_changed: (data) => "[tryb] " + String(data["mode"]) + ", " + String(data["autonomy"]),
  trigger_changed: (data) => "[oceny] " + String(data["trigger"]) + (data["trigger"] === "periodic" ? " co " + String(data["every_min"]) + " min" : ""),
  rule_violation: (data) => "[reguła] " + String(data["agreement_id"]) + ": " + String(data["reason"]),
  ledger_changed: (data) => "[rejestr] " + String(data["change"]),
  integrity_violation: (data) => "[pieczęć] " + String(data["text"]),
};

function eventLine(event: WindowEvent): string | null {
  const line = EVENT_LINES[event.type]?.(event.data);
  return line === undefined ? null : "{" + event.window + "} " + line;
}

/** Funkcja dotyczy: okno boczne w terminalu: odpowiedź strumieniowana fragmentami i wiersze zdarzeń z identyfikatorem okna. */
function terminalWindow(io: CliIo): WindowSink {
  let streaming = false;
  return {
    push(event) {
      if (event.type === "assistant_chunk") {
        streaming = true;
        io.write(String(event.data["text"] ?? ""));
        return;
      }
      const line = eventLine(event);
      if (line === null) return;
      io.out((streaming ? "\n" : "") + line);
      streaming = false;
    },
  };
}

function services(parsed: Parsed, io: CliIo, call: QueueCall): Record<string, unknown> {
  const main: DeliveryChannel = { deliver: (event) => io.out("[agent główny] tryb konsolowy: treść zapisano w " + (event.type === "result" ? event.resultPath : "")) };
  const connected: Record<string, unknown> = { [SERVICES.window]: terminalWindow(io), [SERVICES.mainAgent]: main };
  const queueCommand = parsed.options["queue_command"] ?? (io.env[PREFIX + "CLI_QUEUE_COMMAND"] ?? "").trim();
  connected[SERVICES.queue] = queueCommand === "" ? nativeQueue(call) : contextual((context) => commandQueue(queueCommand, io, context));
  const contextFile = parsed.options["context"];
  if (contextFile !== undefined) connected[SERVICES.mainContext] = fileContext(contextFile);
  return { ...connected, ...(io.services ?? {}) };
}

/** Wywołuje polecenie w jednym oknie i czeka na zdarzenie wyniku tego wywołania. */
async function callWindow(executor: Executor, gate: OperatorGate, results: Map<string, (event: ResultEvent) => void>, assistant: AssistantId, input: Record<string, unknown>, io: CliIo, labelled: boolean): Promise<number> {
  const receipt = gate.submit((tool, value, role) => executor.submit(tool, value, role), input, assistant);
  if (!receipt.accepted || receipt.id === null) {
    io.err(receipt.text);
    return 1;
  }
  const id = receipt.id;
  const event = await new Promise<ResultEvent>((done) => results.set(id, done));
  (event.isError ? io.err : io.out)((labelled ? "== " + profileOf(assistant).tool + " ==\n" : "") + event.text);
  return event.isError ? 1 : 0;
}

async function execute(parsed: Parsed, io: CliIo): Promise<number> {
  if (!io.interactive) throw new UsageError("Polecenia asystentów bocznych wymagają terminala Operatora.");
  const env: EnvSource = { ...io.env };
  if (parsed.options["session"] !== undefined) env["DANACO_SESSION"] = resolve(parsed.options["session"]);
  const registry = new ToolRegistry();
  registry.registerAll(AREA, tools);
  registry.registerAll(QUEUE_PROGRAM, queueTools);
  const gate = new OperatorGate();
  const results = new Map<string, (event: ResultEvent) => void>();
  const call: QueueCall = (input) =>
    new Promise((done, fail) => {
      const receipt = executor.submit(QUEUE_TOOL, input, { role: "operator" });
      if (!receipt.accepted || receipt.id === null) fail(new Error(receipt.text));
      else results.set(receipt.id, done);
    });
  const channel: DeliveryChannel = { deliver: (event: DeliveryEvent) => (event.type === "result" ? results.get(event.id)?.(event) : undefined) };
  const executor = new Executor({ registry, env, cwd: process.cwd(), channel, services: services(parsed, io, call) });
  try {
    let code = 0;
    for (const assistant of parsed.assistants) code = Math.max(code, await callWindow(executor, gate, results, assistant, await toolInput(parsed, io, assistant), io, parsed.assistants.length > 1));
    return code;
  } finally {
    await executor.shutdown();
  }
}

/** Wykonuje polecenie; kod 0 po sukcesie, 1 po błędzie polecenia, 2 po błędnym użyciu. */
async function main(argv: readonly string[], io: CliIo): Promise<number> {
  try {
    const parsed = parse(argv);
    if (parsed.help) {
      io.out(USAGE);
      return 0;
    }
    return await execute(parsed, io);
  } catch (failure) {
    if (failure instanceof UsageError) {
      io.err(failure.message + "\n" + USAGE);
      return 2;
    }
    io.err(errorText(failure));
    return 1;
  }
}

function processIo(): CliIo {
  return {
    env: processEnvironment(),
    interactive: (process.stdin.isTTY === true || process.stdout.isTTY === true || process.stderr.isTTY === true),
    out: (text) => void process.stdout.write(text + "\n"),
    err: (text) => void process.stderr.write(text + "\n"),
    write: (text) => void process.stdout.write(text),
    input: () => Bun.stdin.text(),
  };
}

if (import.meta.main) process.exit(await main(process.argv.slice(2), processIo()));

export { USAGE, main, parse };
export type { CliIo };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
