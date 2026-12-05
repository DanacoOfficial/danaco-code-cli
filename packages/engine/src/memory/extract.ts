// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/memory/extract.ts
// Responsibility:   Moduł extract.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0
// License:          see the LICENSE file or https://www.danaco-group.pl

/**
 * Moduł: memory/extract — automatyczny wyciąg pamięci po turze.
 *
 * Odpowiedzialność: moduł prowadzi w tle przebieg wyciągu pamięci po turze wątku głównego.
 * Przebieg korzysta z tej samej bazy żądania co tura, aby trafić w prefiks pamięci podręcznej, a
 * narzędzia modelu są ograniczone do odczytu i zapisu w katalogach pamięci. Moduł łączy oczekujące
 * tury w pojedynczy przebieg, pomija przebieg po bezpośrednim zapisie do pamięci albo przy braku
 * treści Operatora i zachowuje rytm co ustaloną liczbę tur.
 *
 * Zależności: moduł korzysta z pętli wykonawczej Code CLI oraz jej typów, z typów warstwy modelu i
 * z funkcji promptu wyciągu modułu `auto-prompt`, a także z modułów `node:fs/promises` i `node:path`.
 *
 * Autor: Danaco Official — Danaco Agent.
 * Wersja: 1.1.0.
 * Licencja: oprogramowanie własnościowe Danaco; wszelkie prawa zastrzeżone.
 */

import { readFile } from "node:fs/promises";
import { isAbsolute, relative, resolve } from "node:path";
import { runLoop } from "../engine/loop.ts";
import type { PrepareHint, RequestRecovery, SentRequest, ToolCall, ToolOutcome } from "../engine/loop.ts";
import type { MessageStreamResult } from "@danaco-code-cli/sdk/messages.ts";
import type { MessageCreateParams, MessageParam, ToolDefinition, Usage } from "@danaco-code-cli/sdk/types.ts";
import { extractionPrompt } from "./auto-prompt.ts";

/** Baza żądania tury: wyciąg wysyła te same `model`, `system` i `tools`, aby trafić w prefiks cache. */
interface TurnRequest {
  model: string;
  maxTokens: number;
  system: string;
  tools: ToolDefinition[];
}

/** To droga żądań tury: plan cache, ponowienie po odmowie znacznika i zapis każdej odpowiedzi. */
interface ExtractionPort {
  request(): TurnRequest;
  send(params: MessageCreateParams, signal: AbortSignal): MessageStreamResult;
  prepare(params: MessageCreateParams, hint?: PrepareHint): MessageCreateParams;
  recovery?: RequestRecovery;
  settle?(sent: SentRequest): void;
}

const EXTRACT_SOURCE = "extract_memories";

/**
 * To wpis pamięci zapisany przez wyciąg: identyfikator, zakres, rodzaj i treść.
 */
interface SavedEntry {
  readonly id: string;
  readonly scope: "project" | "user";
  readonly kind: "user" | "feedback" | "project" | "reference";
  readonly text: string;
}

/**
 * To wynik zapisu pliku pamięci przez wyciąg: powodzenie wraz z zapisanym wpisem albo
 * niepowodzenie wraz z komunikatem o przyczynie.
 */
type WriteOutcome = { ok: true; entry: SavedEntry | undefined } | { ok: false; message: string };

/** To strona pamięci automatycznej widziana przez wyciąg. */
interface ExtractionHost {
  active(): boolean;
  directories(): readonly string[];
  manifest(): Promise<string>;
  write(path: string, content: string): Promise<WriteOutcome>;
  finish(entries: readonly SavedEntry[], written: number, durationMs: number): void;
  record(type: string, payload: Record<string, unknown>): void;
  notify(text: string): void;
}

/**
 * To ustawienia wyciągu wpisów pamięci: przełącznik włączenia, częstotliwość uruchamiania
 * wyrażona liczbą tur, największa liczba analizowanych tur oraz czas oczekiwania na przebiegi
 * w toku.
 */
interface ExtractionSettings {
  enabled: boolean;
  everyTurns: number;
  maxTurns: number;
  /** To czas oczekiwania na przebiegi w toku przy zamknięciu sesji, wyrażony w milisekundach. */
  drainMs: number;
}

/** Próg treści Operatora: wiadomość uznaje się za treściwą, gdy poza blokami kontekstu zawiera co najmniej trzy słowa. */
const MIN_PROSE_WORDS = 3;
const CONTEXT_BLOCKS = /<(system-reminder|task-notification)>[\s\S]*?<\/\1>/g;
const WRITE_TOOLS: ReadonlySet<string> = new Set(["Write", "Edit"]);
const DENIED = "Only Read of files inside the memory directory and Write/Edit of paths inside the memory directory are permitted for the memory extraction agent.";

function textBlocks(message: MessageParam): string[] {
  if (typeof message.content === "string") return [message.content];
  return message.content.flatMap((block) => (block.type === "text" ? [block.text] : []));
}

function isOperatorProse(text: string): boolean {
  return text.replace(CONTEXT_BLOCKS, " ").split(/\s+/).filter(Boolean).length >= MIN_PROSE_WORDS;
}

function hasProse(messages: readonly MessageParam[]): boolean {
  return messages.some((message) => message.role === "user" && textBlocks(message).some(isOperatorProse));
}

function inside(path: string, directory: string): boolean {
  const rel = relative(directory, path);
  return rel !== "" && !rel.startsWith("..") && !isAbsolute(rel);
}

function filePathOf(input: Record<string, unknown>, base: string): string | undefined {
  const raw = input["file_path"];
  if (typeof raw !== "string" || raw === "") return undefined;
  return isAbsolute(raw) ? resolve(raw) : resolve(base, raw);
}

/** Tura zapisała do pamięci, gdy model wywołał Write albo Edit na ścieżce w katalogu pamięci. */
function wroteToMemory(messages: readonly MessageParam[], directories: readonly string[]): boolean {
  for (const message of messages) {
    if (message.role !== "assistant" || typeof message.content === "string") continue;
    for (const block of message.content) {
      if (block.type !== "tool_use" || !WRITE_TOOLS.has(block.name)) continue;
      const path = filePathOf(block.input, directories[0] ?? "");
      if (path !== undefined && directories.some((directory) => inside(path, directory))) return true;
    }
  }
  return false;
}

function withPrompt(history: readonly MessageParam[], prompt: string): MessageParam[] {
  const messages = [...history];
  const last = messages.at(-1);
  if (last === undefined || last.role !== "user") return [...messages, { role: "user", content: prompt }];
  const own = typeof last.content === "string" ? [{ type: "text" as const, text: last.content }] : last.content;
  messages[messages.length - 1] = { role: "user", content: [...own, { type: "text", text: prompt }] };
  return messages;
}

function addUsage(total: Usage, usage: Usage): Usage {
  return {
    input_tokens: total.input_tokens + usage.input_tokens,
    output_tokens: total.output_tokens + usage.output_tokens,
    cache_creation_input_tokens: (total.cache_creation_input_tokens ?? 0) + (usage.cache_creation_input_tokens ?? 0),
    cache_read_input_tokens: (total.cache_read_input_tokens ?? 0) + (usage.cache_read_input_tokens ?? 0),
  };
}

/** Wynik narzędzia wyciągu; `path` wskazuje plik zapisany w katalogu pamięci. */
interface ToolRun {
  result: ToolOutcome;
  path?: string;
  entry?: SavedEntry;
}

const NO_USAGE: Usage = { input_tokens: 0, output_tokens: 0, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 };

/**
 * Koordynuje automatyczny wyciąg pamięci po turze. Gdy przebieg trwa, koniec kolejnej tury odkłada
 * migawkę historii do jednego przebiegu końcowego, co łączy oczekujące tury w pojedynczy przebieg.
 * Kursor wskazuje ostatnią wiadomość objętą przebiegiem; po kompakcji, która ją usunęła, kolejny
 * przebieg obejmuje całą historię.
 */
class MemoryExtractor {
  readonly #host: ExtractionHost;
  readonly #port: ExtractionPort;
  readonly #settings: ExtractionSettings;
  readonly #controller = new AbortController();
  readonly #now: () => number;
  #cursor: MessageParam | undefined;
  #turnsSince = 0;
  #running: Promise<void> | undefined;
  #stashed: readonly MessageParam[] | undefined;
  #closing = false;

  constructor(host: ExtractionHost, port: ExtractionPort, settings: ExtractionSettings, now: () => number) {
    this.#host = host;
    this.#port = port;
    this.#settings = settings;
    this.#now = now;
  }

  get running(): boolean {
    return this.#running !== undefined;
  }

  /** Wywołanie po turze Operatora wątku głównego; nie czeka na przebieg. */
  afterTurn(history: readonly MessageParam[]): void {
    if (!this.#settings.enabled || !this.#host.active() || this.#closing) return;
    if (this.#running !== undefined) {
      this.#stashed = [...history];
      this.#host.record("memory.auto.coalesced", {});
      return;
    }
    this.#start([...history], false);
  }

  /** To oczekiwanie na koniec przebiegów, także końcowego. */
  async idle(): Promise<void> {
    while (this.#running !== undefined) await this.#running;
  }

  /**
   * Zamyka wyciąg pamięci. Przy wartości `drain` przebiegi w toku, w tym przebieg końcowy, mają czas
   * na dokończenie w granicy czasu oczekiwania; po jej upływie oraz bez `drain` są przerywane.
   *
   * @param drain Gdy prawdziwe, oczekuje na dokończenie przebiegów do granicy czasu.
   */
  async close(drain: boolean): Promise<void> {
    this.#closing = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const deadline = new Promise<void>((resolve) => {
      timer = setTimeout(resolve, drain ? this.#settings.drainMs : 0);
    });
    await Promise.race([this.idle(), deadline]);
    clearTimeout(timer);
    this.#controller.abort();
    this.#stashed = undefined;
    await this.idle();
  }

  #start(snapshot: readonly MessageParam[], trailing: boolean): void {
    this.#running = this.#pass(snapshot, trailing).finally(() => this.#settle());
  }

  #settle(): void {
    this.#running = undefined;
    const stashed = this.#stashed;
    this.#stashed = undefined;
    if (stashed !== undefined && this.#settings.everyTurns <= 1 && !this.#controller.signal.aborted) this.#start(stashed, true);
  }

  #since(snapshot: readonly MessageParam[]): readonly MessageParam[] {
    const at = this.#cursor === undefined ? -1 : snapshot.indexOf(this.#cursor);
    return snapshot.slice(at + 1);
  }

  /** Zwraca `true`, gdy przebieg ma się odbyć; pominięcie z powodu bezpośredniego zapisu albo braku treści przesuwa kursor. */
  #due(snapshot: readonly MessageParam[], trailing: boolean): boolean {
    const recent = this.#since(snapshot);
    if (wroteToMemory(recent, this.#host.directories())) {
      this.#cursor = snapshot.at(-1);
      this.#host.record("memory.auto.skipped", { reason: "direct_write", messageCount: recent.length });
      return false;
    }
    if (!hasProse(recent)) {
      this.#cursor = snapshot.at(-1);
      this.#host.record("memory.auto.skipped", { reason: "no_prose", messageCount: recent.length });
      return false;
    }
    if (trailing) return true;
    this.#turnsSince += 1;
    if (this.#turnsSince < this.#settings.everyTurns) return false;
    this.#turnsSince = 0;
    return true;
  }

  async #pass(snapshot: readonly MessageParam[], trailing: boolean): Promise<void> {
    if (!this.#due(snapshot, trailing)) return;
    const started = this.#now();
    const messageCount = this.#since(snapshot).length;
    const written = new Map<string, SavedEntry | undefined>();
    let usage = NO_USAGE;
    try {
      const prompt = extractionPrompt(messageCount, await this.#host.manifest());
      const base = this.#port.request();
      const result = await runLoop({
        model: base.model,
        maxTokens: base.maxTokens,
        maxTurns: this.#settings.maxTurns,
        system: base.system,
        tools: base.tools,
        history: withPrompt(snapshot, prompt),
        querySource: EXTRACT_SOURCE,
        send: (params, signal) => this.#port.send(params, signal),
        prepare: (params, hint) => this.#port.prepare(params, hint),
        ...(this.#port.recovery !== undefined && { recovery: this.#port.recovery }),
        settle: (sent) => {
          usage = addUsage(usage, sent.message.usage);
          this.#port.settle?.(sent);
        },
        execute: async (call) => {
          const outcome = await this.#execute(call);
          if (outcome.path !== undefined) written.set(outcome.path, outcome.entry);
          return outcome.result;
        },
        signal: this.#controller.signal,
      });
      this.#cursor = snapshot.at(-1);
      this.#finish(written, started, { turns: result.turns, end: result.end, usage });
    } catch (failure) {
      if (!this.#controller.signal.aborted) this.#host.record("memory.auto.extract_failed", { error: failure instanceof Error ? failure.message : String(failure), durationMs: this.#now() - started });
    }
  }

  /** Ścieżka zapisana kilka razy liczy się raz, z ostatnią treścią. */
  #finish(written: ReadonlyMap<string, SavedEntry | undefined>, started: number, run: { turns: number; end: string; usage: Usage }): void {
    const durationMs = this.#now() - started;
    const saved = [...written.values()].filter((entry): entry is SavedEntry => entry !== undefined);
    this.#host.finish(saved, written.size, durationMs);
    this.#host.record("memory.auto.extraction", { written: written.size, memoriesSaved: saved.length, turnCount: run.turns, end: run.end, durationMs, usage: run.usage });
    if (saved.length > 0) this.#host.notify(`Saved ${saved.length} ${saved.length === 1 ? "memory" : "memories"}: ${saved.map((entry) => entry.id).join(", ")}`);
  }

  async #execute(call: ToolCall): Promise<ToolRun> {
    const denied = (content: string): ToolRun => ({ result: { content, isError: true } });
    if (!this.#host.active()) return denied("Automatic memory is paused or off for this session; nothing was written.");
    const directories = this.#host.directories();
    const path = filePathOf(call.input, directories[0] ?? "");
    if (path === undefined || !directories.some((directory) => inside(path, directory))) return denied(DENIED);
    if (call.name === "Read") return { result: await this.#read(path) };
    if (call.name === "Write") return this.#write(path, call.input["content"]);
    if (call.name === "Edit") return this.#edit(path, call.input);
    return denied(DENIED);
  }

  async #read(path: string): Promise<ToolOutcome> {
    try {
      const lines = (await readFile(path, "utf8")).split("\n");
      return { content: lines.map((line, index) => `${String(index + 1).padStart(6)}\t${line}`).join("\n"), isError: false };
    } catch {
      return { content: `File does not exist: ${path}`, isError: true };
    }
  }

  async #write(path: string, content: unknown): Promise<ToolRun> {
    if (typeof content !== "string") return { result: { content: "Write requires a string content.", isError: true } };
    const outcome = await this.#host.write(path, content);
    if (!outcome.ok) return { result: { content: outcome.message, isError: true } };
    return { result: { content: `File written: ${path}`, isError: false }, path, ...(outcome.entry !== undefined && { entry: outcome.entry }) };
  }

  async #edit(path: string, input: Record<string, unknown>): Promise<ToolRun> {
    const before = await readFile(path, "utf8").catch(() => undefined);
    const search = input["old_string"];
    const replacement = input["new_string"];
    if (before === undefined || typeof search !== "string" || typeof replacement !== "string" || !before.includes(search))
      return { result: { content: "Edit requires an existing file that contains old_string.", isError: true } };
    const after = input["replace_all"] === true ? before.split(search).join(replacement) : before.replace(search, () => replacement);
    return this.#write(path, after);
  }
}

export { MemoryExtractor, wroteToMemory };
export type { ExtractionHost, ExtractionPort, ExtractionSettings, SavedEntry, TurnRequest, WriteOutcome };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
