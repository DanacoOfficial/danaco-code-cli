// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/engine/instructions.ts
// Responsibility:   moduł wczytuje instrukcje projektu (pliki `DANACO.md`) na start sesji oraz przeładowuje je przed turą po zmianie pliku, zmianie katalogu roboczego i dodaniu katalogu, dołącza instrukcje zagnieżdżone przy dotknięciu ścieżki, emituje zdarzenia dziennika oraz hooki i kontroluje limity treści względem okna kontekstu modelu.
// Dependencies:     moduł korzysta z node:crypto, node:fs, node:os i node:path oraz z warstw config, core, memory, permissions i sdk.
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { resolvePlatformPaths } from "@danaco-code-cli/config/platform.ts";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import type { EnvSource } from "@danaco-code-cli/config/index.ts";
import type { EventInput } from "../core/index.ts";
import {
  autoMemoryDirectory,
  charsPerToken,
  contentLimits,
  hashInstructions,
  instructionSegments,
  instructionWatchList,
  instructionsLoadedEvents,
  loadInstructions,
  nestedInstructions,
  nestedMarker,
  nestedReminder,
  nodeInstructionFs,
  resolveMemoryConfig,
  segmentsText,
  toolPaths,
} from "../memory/index.ts";
import type {
  ContentLimitReport,
  InstructionFile,
  InstructionFs,
  InstructionSegments,
  InstructionSources,
  InstructionStats,
  InstructionsLoadedPayload,
  LoadReason,
  MemoryConfig,
  WithheldFile,
} from "../memory/index.ts";
import { settingsLocations } from "../permissions/settings-sources.ts";
import type { MessageParam } from "@danaco-code-cli/sdk/types.ts";

/** Typ dotyczy: nazwa hooka instrukcji wyzwalanego przy wczytaniu, zmianie katalogu roboczego albo dodaniu katalogu. */
type InstructionsHook = "InstructionsLoaded" | "CwdChanged" | "DirectoryAdded";

/** Typ dotyczy: wywołanie narzędzia w kształcie potrzebnym do wykrycia instrukcji zagnieżdżonych. */
interface ToolInvocation {
  name: string;
  input: Record<string, unknown>;
}

/** Typ dotyczy: wynik narzędzia w kształcie potrzebnym do dołączenia przypomnień o instrukcjach zagnieżdżonych. */
interface ToolResult {
  content: string;
  isError: boolean;
}

/** Porty sesji; `hook` nie odrzuca obietnicy, a `model` zwraca model bieżący sesji. */
interface InstructionsOptions {
  env: EnvSource;
  cwd: string;
  model(): string;
  /** Metoda dotyczy: okno kontekstu modelu z katalogu modeli sesji (limit treści plików instrukcji). */
  window(model: string): number;
  sessionId(): string;
  hook(target: InstructionsHook, payload: Record<string, unknown>): Promise<void>;
  record(event: EventInput<unknown>): void;
  notify(text: string): void;
  fs?: InstructionFs;
  autoMemory?: AutoMemorySegment;
}

/** Pamięć automatyczna sesji; poza trybem `on` drugi segment instrukcji nie ma indeksu MEMORY.md ani sekcji `# auto memory`. */
interface AutoMemorySegment {
  active(): boolean;
  section(): string;
}

/** Sekcja `# auto memory` otwiera drugi segment instrukcji przed indeksem MEMORY.md. */
function withAutoMemorySection(segments: InstructionSegments, section: string): InstructionSegments {
  if (section === "") return segments;
  const text = segments.T2 === undefined ? section : `${section}\n\n${segments.T2.text}`;
  return { ...segments, T2: { text, files: segments.T2?.files ?? [], hash: createHash("sha256").update(text).digest("hex") } };
}

/** Widok instrukcji sesji; operacje zmieniające stan wykonują się po kolei. */
interface InstructionsView {
  files(): readonly InstructionFile[];
  segments(): InstructionSegments;
  text(): string;
  cwd(): string;
  refresh(): Promise<void>;
  reload(reason: LoadReason): Promise<void>;
  compacted(): void;
  setCwd(path: string): Promise<void>;
  addDirectory(path: string): Promise<void>;
  nested<C extends ToolInvocation, O extends ToolResult>(execute: (call: C, signal: AbortSignal) => Promise<O>, history: readonly MessageParam[]): (call: C, signal: AbortSignal) => Promise<O>;
}

/** Składa komunikat o plikach instrukcji, które nie zostały wczytane, wraz z przyczyną pominięcia. */
function describeWithheld(withheld: readonly WithheldFile[]): string {
  if (withheld.length === 0) return "";
  return `Some instruction files were not loaded:\n${withheld.map((file) => `- ${file.path}: ${file.why}`).join("\n")}`;
}

/** Pole `danacoMd` pliku polityki odpowiada polu `claudeMd` pierwowzoru. */
function policyInstructions(text: string): string | undefined {
  try {
    const parsed = JSON.parse(text) as { danacoMd?: unknown } | null;
    return typeof parsed?.danacoMd === "string" ? parsed.danacoMd : undefined;
  } catch {
    return undefined;
  }
}

/** Przekształca ładunek zdarzenia wczytania instrukcji na pola ładunku hooka. */
function hookPayload(payload: InstructionsLoadedPayload): Record<string, unknown> {
  return {
    file_path: payload.filePath,
    memory_type: payload.memoryType,
    load_reason: payload.loadReason,
    ...(payload.globs !== undefined && { globs: payload.globs }),
    ...(payload.triggerFilePath !== undefined && { trigger_file_path: payload.triggerFilePath }),
    ...(payload.parentFilePath !== undefined && { parent_file_path: payload.parentFilePath }),
  };
}

/** Wydobywa teksty z bloków treści wiadomości, obejmując bloki tekstowe oraz wyniki narzędzi. */
function blockTexts(content: MessageParam["content"]): string[] {
  if (typeof content === "string") return [content];
  return content.flatMap((block) => {
    if (block.type === "text") return [block.text];
    if (block.type !== "tool_result" || block.content === undefined) return [];
    return typeof block.content === "string" ? [block.content] : block.content.flatMap((part) => (part.type === "text" ? [part.text] : []));
  });
}

/** Plik zagnieżdżony obecny w rozmowie nie wchodzi drugi raz aż do kompakcji. */
function mentioned(history: readonly MessageParam[], marker: string): boolean {
  return history.some((message) => blockTexts(message.content).some((text) => text.includes(marker)));
}

/** Składa komunikat o przekroczeniu limitu znaków przez pliki instrukcji oraz limitu łącznego. */
function limitNotice(report: ContentLimitReport, files: readonly InstructionFile[]): string {
  const size = (path: string): number => files.find((file) => file.path === path)?.content.length ?? 0;
  const lines = report.filesOverLimit.map((path) => `**${path}** is over the ${report.limitChars}-char limit (${size(path)} chars) · /memory to free up context`);
  if (report.totalOverLimit) {
    const largest = report.largest.map((file) => `${file.path} (${file.content.length})`).join(", ");
    lines.unshift(`**Instruction files** add up to ${report.totalChars} chars, over the ${report.totalLimitChars}-char total limit · largest: ${largest} · /memory to free up context`);
  }
  return lines.join("\n");
}

/**
 * Klasa dotyczy: implementacja widoku instrukcji sesji. Wczytuje i przeładowuje pliki instrukcji, utrzymuje źródła
 * oraz warstwę polityki, emituje zdarzenia i hooki wczytania, zgłasza przekroczenia limitów treści oraz
 * dołącza przypomnienia o instrukcjach zagnieżdżonych; operacje zmieniające stan biegną po kolei.
 */
class SessionInstructions implements InstructionsView {
  readonly #options: InstructionsOptions;
  readonly #config: MemoryConfig;
  readonly #fs: InstructionFs;
  readonly #home: string;
  readonly #nestedSent = new Set<string>();
  #sources: InstructionSources;
  #policyFile: string | undefined;
  #files: readonly InstructionFile[] = [];
  #stats: InstructionStats | undefined;
  #signature = "";
  #withheldNotice = "";
  #limitSignature = "\u0000false";
  #initial = true;
  #queue: Promise<unknown> = Promise.resolve();

  constructor(options: InstructionsOptions) {
    this.#options = options;
    this.#config = resolveMemoryConfig(options.env);
    this.#fs = options.fs ?? nodeInstructionFs;
    this.#home = options.env["HOME"]?.trim() || homedir();
    const cwd = resolve(options.cwd);
    this.#sources = {
      cwd,
      homeDir: this.#home,
      userConfigDir: resolvePlatformPaths({ env: options.env, homeDir: this.#home }).configHome,
      autoMemoryDir: autoMemoryDirectory(this.#config, resolvePlatformPaths({ env: options.env, homeDir: this.#home }).dataHome, cwd),
    };
  }

  files(): readonly InstructionFile[] {
    return this.#autoMemoryOn() ? this.#files : this.#files.filter((file) => file.type !== "AutoMem");
  }

  segments(): InstructionSegments {
    const segments = instructionSegments(this.files());
    return this.#autoMemoryOn() ? withAutoMemorySection(segments, this.#options.autoMemory?.section() ?? "") : segments;
  }

  #autoMemoryOn(): boolean {
    return this.#options.autoMemory?.active() ?? true;
  }

  text(): string {
    return segmentsText(this.segments());
  }

  cwd(): string {
    return this.#sources.cwd;
  }

  async open(): Promise<void> {
    await this.#read();
  }

  refresh(): Promise<void> {
    return this.#enqueue(async () => {
      this.#nestedSent.clear();
      if (this.#initial) this.#start();
      if ((await this.#stamp()) !== this.#signature) await this.#load("file_changed");
    }, undefined);
  }

  reload(reason: LoadReason): Promise<void> {
    return this.#enqueue(() => this.#load(reason), undefined);
  }

  compacted(): void {
    this.#nestedSent.clear();
    void this.reload("compact");
  }

  setCwd(path: string): Promise<void> {
    return this.#enqueue(async () => {
      const previous = this.#sources.cwd;
      const next = resolve(previous, path);
      if (next === previous) return;
      if ((await this.#fs.info(next)).kind !== "directory") {
        this.#options.notify(`Instructions not reloaded: ${next} is not a directory.`);
        return;
      }
      this.#sources = { ...this.#sources, cwd: next };
      await this.#options.hook("CwdChanged", { old_cwd: previous, new_cwd: next });
      await this.#load("cwd_changed");
    }, undefined);
  }

  addDirectory(path: string): Promise<void> {
    return this.#enqueue(async () => {
      const directory = resolve(this.#sources.cwd, path);
      const known = this.#sources.additionalDirectories ?? [];
      if (known.includes(directory)) return;
      this.#sources = { ...this.#sources, additionalDirectories: [...known, directory] };
      await this.#options.hook("DirectoryAdded", { directory, source: "slash_command" });
      await this.#load("directory_added");
    }, undefined);
  }

  nested<C extends ToolInvocation, O extends ToolResult>(execute: (call: C, signal: AbortSignal) => Promise<O>, history: readonly MessageParam[]): (call: C, signal: AbortSignal) => Promise<O> {
    return async (call, signal) => {
      const outcome = await execute(call, signal);
      if (outcome.isError || signal.aborted) return outcome;
      const reminders = await this.#enqueue(() => this.#nestedFor(call.input, history), []);
      return reminders.length === 0 ? outcome : { ...outcome, content: [outcome.content, ...reminders].join("\n\n") };
    };
  }

  #enqueue<T>(operation: () => Promise<T>, fallback: T): Promise<T> {
    const run = this.#queue.then(operation).catch((failure: unknown) => {
      this.#options.notify(`Instruction files were not reloaded: ${failure instanceof Error ? failure.message : String(failure)}`);
      return fallback;
    });
    this.#queue = run;
    return run;
  }

  /** Metoda dotyczy: warstwa polityki: katalog pliku ustawień zarządzanych i jego pole `danacoMd`. */
  async #readPolicy(): Promise<void> {
    const managed = settingsLocations({ env: this.#options.env, cwd: this.#sources.cwd, home: this.#home }).managed;
    this.#policyFile = managed;
    const { managedDir: _dir, managedContent: _content, ...rest } = this.#sources;
    if (managed === undefined) {
      this.#sources = rest;
      return;
    }
    const content = await readFile(managed, "utf8").then(policyInstructions, () => undefined);
    this.#sources = { ...rest, managedDir: dirname(managed), ...(content !== undefined && { managedContent: content }) };
  }

  async #read(): Promise<readonly InstructionFile[]> {
    await this.#readPolicy();
    const result = await loadInstructions(this.#sources, this.#config, this.#fs);
    this.#files = result.loaded;
    this.#stats ??= result.stats;
    this.#signature = await this.#stamp();
    const notice = describeWithheld(result.withheld);
    if (notice !== this.#withheldNotice && notice !== "") this.#options.notify(notice);
    this.#withheldNotice = notice;
    return result.loaded;
  }

  async #load(reason: LoadReason): Promise<void> {
    const before = new Map(this.#files.map((file) => [file.path, hashInstructions([file])]));
    if (this.#initial) this.#start();
    const loaded = await this.#read();
    const announced = reason === "file_changed" ? loaded.filter((file) => before.get(file.path) !== hashInstructions([file])) : loaded;
    this.#announce(announced, reason);
    this.#reportLimits();
  }

  /** Zdarzenia startu sesji idą przy pierwszej turze, gdy dziennik i hooki sesji są gotowe. */
  #start(): void {
    this.#initial = false;
    const stats = this.#stats;
    if (stats !== undefined && stats.fileCount > 0) this.#options.record({ sessionId: this.#options.sessionId(), type: "memory.instructions_initial_load", actor: "system", payload: stats });
    this.#announce(this.#files, "session_start");
    this.#reportLimits();
  }

  #announce(files: readonly InstructionFile[], reason: LoadReason, trigger?: string): void {
    for (const event of instructionsLoadedEvents(this.#options.sessionId(), files, reason, trigger)) {
      this.#options.record(event);
      void this.#options.hook("InstructionsLoaded", hookPayload(event.payload));
    }
  }

  #limits(): ContentLimitReport {
    const model = this.#options.model();
    return contentLimits(this.#files, this.#config, this.#options.window(model), charsPerToken(model));
  }

  #reportLimits(): void {
    const report = this.#limits();
    const signature = report.filesOverLimit.join("\n") + "\u0000" + String(report.totalOverLimit);
    if (signature === this.#limitSignature) return;
    this.#limitSignature = signature;
    if (report.filesOverLimit.length === 0 && !report.totalOverLimit) return;
    const { largest: _largest, ...payload } = report;
    this.#options.record({ sessionId: this.#options.sessionId(), type: "memory.instructions_limit", actor: "system", payload });
    this.#options.notify(limitNotice(report, this.#files));
  }

  async #stamp(): Promise<string> {
    const paths = [...instructionWatchList(this.#sources, this.#config, this.#files), ...(this.#policyFile === undefined ? [] : [this.#policyFile])];
    const parts = await Promise.all(
      paths.map(async (path) => {
        const info = await this.#fs.info(path);
        return [path, info.kind, info.bytes, info.mtimeMs ?? 0].join("\u0000");
      }),
    );
    return parts.join("\n");
  }

  async #nestedFor(input: Record<string, unknown>, history: readonly MessageParam[]): Promise<string[]> {
    const targets = toolPaths(input, this.#sources.cwd);
    if (targets.length === 0) return [];
    const known = new Set(this.#files.map((file) => file.path));
    const limit = this.#limits().limitChars;
    const reminders: string[] = [];
    for (const target of targets) {
      for (const file of await nestedInstructions(this.#sources, this.#config, target, known, this.#fs)) {
        known.add(file.path);
        if (this.#nestedSent.has(file.path) || mentioned(history, nestedMarker(file.path))) continue;
        this.#nestedSent.add(file.path);
        reminders.push(nestedReminder(file, limit).text);
        this.#announce([file], "nested_traversal", target);
      }
    }
    return reminders;
  }
}

/** Wczytuje instrukcje na start sesji; zdarzenia i hooki startu idą przy pierwszym `refresh`. */
async function openInstructions(options: InstructionsOptions): Promise<InstructionsView> {
  const instructions = new SessionInstructions(options);
  await instructions.open();
  return instructions;
}

export { describeWithheld, openInstructions };
export type { AutoMemorySegment, InstructionsHook, InstructionsOptions, InstructionsView };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
