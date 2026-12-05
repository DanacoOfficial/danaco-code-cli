// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/memory/auto-memory.ts
// Responsibility:   Moduł auto-memory.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

/**
 * Moduł: memory/auto-memory — pamięć automatyczna sesji.
 *
 * Odpowiedzialność: moduł łączy składowe sektora pamięci w obsługę pamięci automatycznej jednej
 * sesji: magazyn stanu w jądrze sesji z dziennikiem, katalogi pamięci projektu i użytkownika,
 * sekcję `# auto memory` instrukcji, polecenie `/memory` z przeładowaniem instrukcji po zmianie
 * trybu, kontrolę lintu zapisu oraz automatyczny wyciąg pamięci po turze w tle. Moduł odtwarza stan
 * magazynu z plików katalogów pamięci oraz ze zdarzeń dziennika wznawianej sesji.
 *
 * Zależności: moduł korzysta z rejestru konfiguracji, z jądra sesji i magistrali zdarzeń sektora
 * rdzenia, z typów poleceń i warstwy modelu oraz z pozostałych modułów sektora pamięci, a także
 * z modułów `node:fs` i `node:path`.
 *
 * Autor: Danaco Official — Danaco Agent.
 * Wersja: 1.1.0.
 * Licencja: oprogramowanie własnościowe Danaco; wszelkie prawa zastrzeżone.
 */

import { resolvePlatformPaths } from "@danaco-code-cli/config/platform.ts";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { isAbsolute, join, relative, resolve } from "node:path";
import { defineGroup, readGroup } from "@danaco-code-cli/config/index.ts";
import type { EnvSource } from "@danaco-code-cli/config/index.ts";
import { EventBus, SessionKernel, VirtualClock, resolveCoreConfig } from "../core/index.ts";
import type { AppendOnlyJournal, EnvelopedEvent } from "../core/index.ts";
import { systemClock } from "@danaco-code-cli/shared/index.ts";
import type { CommandEffect, MemoryAction } from "../commands/types.ts";
import type { MessageParam } from "@danaco-code-cli/sdk/types.ts";
import { autoMemoryDirectory, resolveMemoryConfig } from "./keys.ts";
import type { MemoryConfig } from "./keys.ts";
import { createMemoryStore } from "./memory-store.ts";
import type { MemoryCommand, MemoryEntry, MemoryMode, MemoryModeReason, MemoryScope, MemoryState, MemoryView } from "./memory-store.ts";
import { MEMORY_TYPES, memoryManifest, parseMemoryFile, readMemoryDirectory, removeMemoryEntry, saveMemoryEntry, serializeMemoryFile, truncateIndex, writeAtomic } from "./memory-file.ts";
import type { MemoryType } from "./memory-file.ts";
import { lintMemoryWrite } from "./lint.ts";
import type { LintCaller } from "./lint.ts";
import { autoMemorySection, indexBlock } from "./auto-prompt.ts";
import { MemoryExtractor } from "./extract.ts";
import type { ExtractionPort, ExtractionSettings, SavedEntry, WriteOutcome } from "./extract.ts";

/** Stała dotyczy: grupa konfiguracyjna pamięci automatycznej: włączenie wyciągu, rytm co N tur, limit tur na przebieg, czas oczekiwania przy zamknięciu oraz lint zapisu. */
const MEMORY_AUTO = defineGroup("MEMORY", {
  EXTRACT_ENABLED: { kind: "boolean", fallback: true },
  EXTRACT_EVERY_TURNS: { kind: "number", fallback: 1 },
  EXTRACT_MAX_TURNS: { kind: "number", fallback: 5 },
  EXTRACT_DRAIN_MS: { kind: "number", fallback: 60000 },
  WRITE_LINT: { kind: "boolean", fallback: true },
});

const LINTED_TOOLS: ReadonlySet<string> = new Set(["Write", "Edit"]);
const MARKDOWN_FILE = /\.md[. ]*$/iu;

type Fields = Record<string, unknown>;

/** Typ dotyczy: cel zapisu pliku i wpisywany tekst. */
interface WriteTarget {
  path: string;
  text: string;
}

function recordsOf(value: unknown): Fields[] {
  return Array.isArray(value) ? value.filter((item): item is Fields => typeof item === "object" && item !== null && !Array.isArray(item)) : [];
}

function stringsOf(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];
}

/** Funkcja dotyczy: tekst wpisywany narzędziem Edit: `new_string` albo `new_string` każdej zmiany z listy `edits`. */
function editedText(input: Fields): string {
  const edits = Array.isArray(input["edits"]) ? recordsOf(input["edits"]) : [input];
  return edits.map((edit) => edit["new_string"]).filter((text): text is string => typeof text === "string").join("\n");
}

/** Treść pozycji Write: `content` albo plik wskazany polem `content_from`; plik nieczytelny daje napis pusty, bo zapis i tak się nie powiedzie. */
function writtenText(item: Fields, cwd: string): string {
  if (typeof item["content"] === "string") return item["content"];
  const from = item["content_from"];
  if (typeof from !== "string" || from === "") return "";
  try {
    return readFileSync(isAbsolute(from) ? from : resolve(cwd, from), "utf8");
  } catch {
    return "";
  }
}

/** Funkcja dotyczy: wszystkie cele zapisu wywołania narzędzia natywnego: pojedynczy plik, lista `files` i pozycje `edits` z własnym `file_path`. */
function writeTargets(tool: string, input: Fields, cwd: string): WriteTarget[] {
  if (tool === "Write") {
    const items = Array.isArray(input["files"]) ? recordsOf(input["files"]) : [input];
    return items.flatMap((item) => (typeof item["file_path"] === "string" ? [{ path: item["file_path"], text: writtenText(item, cwd) }] : []));
  }
  const text = editedText(input);
  const own = recordsOf(input["edits"]).flatMap((edit) => (typeof edit["file_path"] === "string" ? [{ path: edit["file_path"], text: typeof edit["new_string"] === "string" ? edit["new_string"] : "" }] : []));
  const shared = [input["file_path"], ...stringsOf(input["files"])].filter((path): path is string => typeof path === "string");
  return [...shared.map((path) => ({ path, text })), ...own];
}

/**
 * Typ dotyczy: konfiguracja pamięci automatycznej, złożona z konfiguracji pamięci, ustawień wyciągu
 * wpisów oraz przełącznika kontroli treści zapisu.
 */
interface AutoMemoryConfig {
  memory: MemoryConfig;
  extraction: ExtractionSettings;
  writeLint: boolean;
}

/**
 * Rozwiązuje konfigurację pamięci automatycznej na podstawie zmiennych środowiskowych.
 * Liczby całkowite ustawień wyciągu są sprowadzane do wartości nie mniejszych niż jeden.
 *
 * @param env Źródło zmiennych środowiskowych, z którego odczytywane są klucze konfiguracji.
 * @returns Konfiguracja pamięci automatycznej wraz z konfiguracją pamięci i ustawieniami wyciągu.
 */
function resolveAutoMemoryConfig(env: EnvSource): AutoMemoryConfig {
  const values = readGroup(MEMORY_AUTO, env);
  const whole = (value: number): number => (Number.isFinite(value) ? Math.max(1, Math.floor(value)) : 1);
  return {
    memory: resolveMemoryConfig(env),
    extraction: {
      enabled: values.EXTRACT_ENABLED,
      everyTurns: whole(values.EXTRACT_EVERY_TURNS),
      maxTurns: whole(values.EXTRACT_MAX_TURNS),
      drainMs: Number.isFinite(values.EXTRACT_DRAIN_MS) ? Math.max(0, values.EXTRACT_DRAIN_MS) : 60000,
    },
    writeLint: values.WRITE_LINT,
  };
}

/**
 * Wyznacza katalog pamięci użytkownika w jego katalogu domowym.
 *
 * @param config Konfiguracja pamięci z nazwą katalogu konfiguracji produktu.
 * @param home Bezwzględna ścieżka katalogu domowego użytkownika.
 * @returns Bezwzględna ścieżka katalogu pamięci użytkownika.
 */
function userMemoryDirectory(_config: MemoryConfig, configDirectory: string): string {
  return join(configDirectory, "memory");
}

function slugOf(text: string): string {
  const ascii = text.replace(/[łŁ]/g, "l").normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase();
  const slug = ascii.replace(/[^a-z0-9]+/g, "-").replace(/^-+/, "").slice(0, 40).replace(/-+$/, "");
  return slug === "" ? "entry" : slug;
}

function uniqueFileName(dir: string, kind: MemoryType, text: string): string {
  const stem = `${kind}_${slugOf(text)}`;
  let name = `${stem}.md`;
  for (let attempt = 2; existsSync(join(dir, name)); attempt++) name = `${stem}-${attempt}.md`;
  return name;
}

/** Działanie `/memory` z efektu polecenia; `/pause-memory` przełącza wstrzymanie. */
function memoryActionOf(effect: CommandEffect | undefined): MemoryAction | undefined {
  if (effect?.kind === "memory") return effect.action;
  if (effect?.kind === "toggle" && effect.feature === "memory") return { kind: "mode", mode: "toggle" };
  return undefined;
}

type ModeTarget = Extract<MemoryAction, { kind: "mode" }>["mode"];

/** Wyznacza przejście trybu pamięci wraz z jego przyczyną albo zwraca komunikat, gdy przejście nie ma sensu. */
function transition(current: MemoryMode, target: ModeTarget): { mode: MemoryMode; reason: MemoryModeReason } | string {
  const wanted = target === "toggle" ? (current === "paused" ? "resume" : "pause") : target;
  if (wanted === "off") return current === "off" ? "Pamięć automatyczna jest już wyłączona." : { mode: "off", reason: "auto_memory_off" };
  if (wanted === "on") {
    if (current === "on") return "Pamięć automatyczna jest już włączona.";
    return { mode: "on", reason: current === "paused" ? "memory_resumed" : "auto_memory_back_on" };
  }
  if (wanted === "pause") {
    if (current === "on") return { mode: "paused", reason: "memory_paused" };
    return current === "paused" ? "Pamięć automatyczna jest już wstrzymana." : "Pamięć automatyczna jest wyłączona; włącz ją poleceniem /memory on.";
  }
  return current === "paused" ? { mode: "on", reason: "memory_resumed" } : "Pamięć automatyczna nie jest wstrzymana.";
}

/**
 * Typ dotyczy: opcje tworzenia modułu pamięci automatycznej: źródło zmiennych środowiskowych, katalogi
 * robocze, identyfikator sesji, dziennik zdarzeń, port modelu wyciągu oraz funkcje powiadamiania
 * i przeładowania instrukcji.
 */
interface AutoMemoryOptions {
  env: EnvSource;
  cwd: string;
  home: string;
  sessionId: string;
  journal: AppendOnlyJournal;
  model: ExtractionPort;
  notify(text: string): void;
  /** Metoda dotyczy: przeładowanie instrukcji po zmianie trybu pamięci z podaną przyczyną. */
  reload(reason: MemoryModeReason): Promise<void>;
}

/**
 * Typ dotyczy: moduł pamięci automatycznej udostępniający katalogi pamięci, tryb pracy, widok stanu,
 * sekcję promptu systemowego, wykonywanie akcji pamięci oraz wyciąg wpisów po zakończonej turze.
 */
interface AutoMemory {
  readonly directory: string;
  readonly userDirectory: string;
  mode(): MemoryMode;
  view(): MemoryView;
  /** Metoda dotyczy: sekcja `# auto memory` z indeksem pamięci użytkownika w trybie `on`; poza nim napis pusty. */
  section(): string;
  run(action: MemoryAction): Promise<string>;
  afterTurn(history: readonly MessageParam[]): void;
  extracting(): boolean;
  idle(): Promise<void>;
  /** Odmowa lintu dla zapisu wątku głównego narzędziem Write albo Edit; `undefined` dopuszcza zapis. */
  lintToolWrite(tool: string, input: Record<string, unknown>): string | undefined;
  /** `drain` czeka na wyciąg w toku do limitu czasu (tryb `-p` i usługa); bez niego wyciąg jest przerywany. */
  close(drain: boolean): Promise<void>;
}

interface Located {
  dir: string;
  scope: "project" | "user";
  name: string;
}

const STORE = "memory";

/** Wpisy z plików katalogów pamięci wchodzą do stanu bez zapisu w dzienniku, bo ich źródłem jest dysk. */
async function diskEntries(sessionId: string, dir: string, scope: "project" | "user", config: MemoryConfig): Promise<EnvelopedEvent[]> {
  const directory = await readMemoryDirectory(dir, config);
  return directory.files
    .filter((file) => file.body.trim() !== "")
    .map((file) => ({ seq: 0, logicalTs: 0, wallTs: 0, sessionId, type: "memory.entry.added", payload: { id: `${scope}/${file.fileName}`, scope, kind: file.frontmatter.type, text: file.body.trim(), tags: [], source: "model", pinned: false } }));
}

function readIndex(dir: string, config: MemoryConfig): string {
  try {
    return truncateIndex(readFileSync(join(dir, config.indexFile), "utf8"), config, config.indexFile).content;
  } catch {
    return "";
  }
}

function describeEntry(entry: MemoryEntry): string {
  const line = entry.text.split("\n")[0] ?? "";
  return `- ${entry.id} [${entry.kind}] — ${line.length > 100 ? line.slice(0, 99) + "…" : line}`;
}

class AutoMemorySession implements AutoMemory {
  readonly directory: string;
  readonly userDirectory: string;
  readonly #config: AutoMemoryConfig;
  readonly #kernel: SessionKernel;
  readonly #sessionId: string;
  readonly #journal: AppendOnlyJournal;
  readonly #reload: (reason: MemoryModeReason) => Promise<void>;
  readonly #extractor: MemoryExtractor;
  readonly #cwd: string;
  #directoryReady = false;

  constructor(options: AutoMemoryOptions, config: AutoMemoryConfig, kernel: SessionKernel) {
    this.#config = config;
    this.#kernel = kernel;
    this.#cwd = options.cwd;
    this.#sessionId = options.sessionId;
    this.#journal = options.journal;
    this.#reload = options.reload;
    const platform = resolvePlatformPaths({ env: options.env, homeDir: options.home });
    this.directory = autoMemoryDirectory(config.memory, platform.dataHome, options.cwd);
    this.userDirectory = userMemoryDirectory(config.memory, platform.configHome);
    const host = {
      active: () => this.mode() === "on",
      directories: () => [this.directory, this.userDirectory],
      manifest: () => memoryManifest(this.directory, config.memory),
      write: (path: string, content: string) => this.#writeFile(path, content, "background"),
      finish: (entries: readonly SavedEntry[], written: number, durationMs: number) => this.#extracted(entries, written, durationMs),
      record: (type: string, payload: Record<string, unknown>) => this.#record(type, payload),
      notify: options.notify,
    };
    this.#extractor = new MemoryExtractor(host, options.model, config.extraction, () => Date.now());
  }

  #state(): MemoryState {
    return this.#kernel.state<MemoryState>(STORE);
  }

  #dispatch(command: MemoryCommand): string | undefined {
    const result = this.#kernel.dispatch(STORE, command);
    return result.ok ? undefined : result.error.message;
  }

  #record(type: string, payload: Record<string, unknown>): void {
    this.#kernel.ingest({ sessionId: this.#sessionId, type, payload, actor: "system" });
  }

  mode(): MemoryMode {
    return this.#state().mode;
  }

  view(): MemoryView {
    return this.#kernel.view<MemoryView>(STORE);
  }

  /** Indeks katalogu projektu wczytują instrukcje jako plik AutoMem; sekcja niesie indeks katalogu użytkownika. */
  section(): string {
    if (this.mode() !== "on") return "";
    if (!this.#directoryReady) this.#directoryReady = this.#ensureDirectory();
    const memory = this.#config.memory;
    const section = autoMemorySection(this.directory, memory.indexFile, memory.indexMaxLines);
    const user = readIndex(this.userDirectory, memory);
    return user === "" ? section : `${section}\n\n${indexBlock(`User ${memory.indexFile} (${this.userDirectory})`, user)}`;
  }

  async run(action: MemoryAction): Promise<string> {
    if (action.kind === "show") return this.#describe();
    if (action.kind === "add") return this.#add(action);
    if (action.kind === "forget") return this.#forget(action.id);
    return await this.#setMode(action.mode);
  }

  /** Katalog ma istnieć, bo sekcja tak go opisuje; błąd jego utworzenia nie przerywa tury. */
  #ensureDirectory(): boolean {
    try {
      mkdirSync(this.directory, { recursive: true });
      return true;
    } catch {
      return false;
    }
  }

  afterTurn(history: readonly MessageParam[]): void {
    this.#extractor.afterTurn(history);
  }

  extracting(): boolean {
    return this.#extractor.running;
  }

  /** Metoda dotyczy: koniec przebiegów wyciągu i zapis ich zdarzeń w dzienniku. */
  async idle(): Promise<void> {
    await this.#extractor.idle();
    await this.#journal.flush();
  }

  async close(drain: boolean): Promise<void> {
    await this.#extractor.close(drain);
    await this.#journal.flush();
  }

  /** Ocenia lintem zapis narzędziem pliku `.md` w katalogu pamięci projektu albo użytkownika i zwraca komunikat odmowy, gdy zapis jest odrzucony. */
  lintToolWrite(tool: string, input: Record<string, unknown>): string | undefined {
    if (!this.#config.writeLint || !LINTED_TOOLS.has(tool)) return undefined;
    for (const { path, text } of [...writeTargets(tool, input, this.#cwd), ...this.#globTargets(tool, input)]) {
      if (!MARKDOWN_FILE.test(path)) continue;
      const target = this.#locate(isAbsolute(path) ? resolve(path) : resolve(this.#cwd, path));
      if (target === undefined) continue;
      const verdict = lintMemoryWrite(target.name, text, "interactive");
      if (verdict.action !== "refused") continue;
      this.#record("memory.write_lint", { caller: "interactive", action: "refused", hidden_characters: verdict.findings.hidden, harness_tags: verdict.findings.tags });
      return verdict.message;
    }
    return undefined;
  }

  /** Plan Edit ze wzorcem `glob`: katalog pamięci pod katalogiem wzorca jest celem zapisu dla każdego pliku `.md` w nim. */
  #globTargets(tool: string, input: Fields): WriteTarget[] {
    if (tool !== "Edit" || typeof input["glob"] !== "string") return [];
    const root = resolve(this.#cwd, typeof input["path"] === "string" ? input["path"] : ".");
    const text = editedText(input);
    return [this.directory, this.userDirectory]
      .filter((dir) => {
        const below = relative(root, dir);
        return below === "" || (!below.startsWith("..") && !isAbsolute(below));
      })
      .map((dir) => ({ path: join(dir, "MEMORY.md"), text }));
  }

  #locate(path: string): Located | undefined {
    for (const [dir, scope] of [[this.directory, "project"], [this.userDirectory, "user"]] as const) {
      const name = relative(dir, path);
      if (name !== "" && !name.startsWith("..") && !isAbsolute(name)) return { dir, scope, name };
    }
    return undefined;
  }

  /** Metoda dotyczy: jedyna ścieżka zapisu plików pamięci: lint, potem indeks albo plik tematyczny ze wskaźnikiem. */
  async #writeFile(path: string, content: string, caller: LintCaller): Promise<WriteOutcome> {
    const target = this.#locate(path);
    if (target === undefined) return { ok: false, message: `The path ${path} is outside the memory directories.` };
    let text = content;
    if (this.#config.writeLint) {
      const verdict = lintMemoryWrite(target.name, content, caller);
      if (verdict.action !== "allowed") this.#record("memory.write_lint", { caller, action: verdict.action, hidden_characters: verdict.findings.hidden, harness_tags: verdict.findings.tags });
      if (verdict.action === "refused") return { ok: false, message: verdict.message };
      text = verdict.content;
    }
    if (target.name === this.#config.memory.indexFile) {
      await writeAtomic(join(target.dir, target.name), text);
      return { ok: true, entry: undefined };
    }
    const parsed = parseMemoryFile(target.name, text);
    if (!parsed.ok) return { ok: false, message: `${parsed.error.message}; write the frontmatter with name, description and type.` };
    const saved = await saveMemoryEntry(target.dir, target.name, parsed.value.frontmatter, parsed.value.body, this.#config.memory);
    if (!saved.ok) return { ok: false, message: `The memory file was not written: ${saved.error}.` };
    return { ok: true, entry: { id: `${target.scope}/${target.name}`, scope: target.scope, kind: parsed.value.frontmatter.type, text: parsed.value.body.trim() } };
  }

  #extracted(entries: readonly SavedEntry[], written: number, durationMs: number): void {
    const known = new Set(this.#state().entries.map((entry) => entry.id));
    for (const entry of entries.filter((item) => known.has(item.id) && item.text !== "")) this.#dispatch({ type: "memory.edit", payload: { id: entry.id, text: entry.text, kind: entry.kind }, actor: "model" });
    const fresh = entries.filter((entry) => !known.has(entry.id)).map((entry) => ({ ...entry, tags: [] }));
    this.#dispatch({ type: "memory.autoExtract", payload: { entries: fresh, written, durationMs }, actor: "model" });
  }

  #describe(): string {
    const view = this.view();
    const lines = [`Pamięć automatyczna: ${view.mode}; katalog projektu ${this.directory}; katalog użytkownika ${this.userDirectory}.`];
    if (this.extracting()) lines.push("Wyciąg pamięci w toku.");
    lines.push(view.entries.length === 0 ? "Brak wpisów pamięci." : `Wpisy pamięci (${view.entries.length}):`);
    lines.push(...view.entries.map(describeEntry));
    return lines.join("\n");
  }

  async #add(action: Extract<MemoryAction, { kind: "add" }>): Promise<string> {
    const mode = this.mode();
    if (mode !== "on") return `Pamięć automatyczna ma tryb ${mode}; wpis nie został zapisany.`;
    const kind = (action.type ?? (action.scope === "user" ? "user" : "project")) as MemoryType;
    if (!MEMORY_TYPES.includes(kind)) return `Typ wpisu musi być jednym z: ${MEMORY_TYPES.join(", ")}.`;
    if (action.scope === "session") return this.#addSession(kind, action.text);
    const dir = action.scope === "project" ? this.directory : this.userDirectory;
    const name = uniqueFileName(dir, kind, action.text);
    const line = (action.text.split("\n")[0] ?? "").trim();
    const content = serializeMemoryFile({ name: slugOf(action.text), description: line.length > 150 ? line.slice(0, 149) + "…" : line, type: kind }, action.text);
    const written = await this.#writeFile(join(dir, name), content, "interactive");
    if (!written.ok) return `Wpis nie został zapisany. ${written.message}`;
    const failed = this.#dispatch({ type: "memory.add", payload: { id: `${action.scope}/${name}`, scope: action.scope, kind, text: action.text, tags: [], source: "operator" }, actor: "operator" });
    return failed ?? `Zapisano wpis pamięci ${action.scope}/${name} w ${join(dir, name)}.`;
  }

  #addSession(kind: MemoryType, text: string): string {
    const used = this.#state().entries.filter((entry) => entry.scope === "session").map((entry) => Number.parseInt(entry.id.slice("session/".length), 10) || 0);
    const id = `session/${Math.max(0, ...used) + 1}`;
    const failed = this.#dispatch({ type: "memory.add", payload: { id, scope: "session" as MemoryScope, kind, text, tags: [], source: "operator" }, actor: "operator" });
    return failed ?? `Zapisano wpis pamięci ${id} na czas sesji.`;
  }

  async #forget(id: string): Promise<string> {
    const entry = this.#state().entries.find((item) => item.id === id);
    if (entry === undefined) return `Nie ma wpisu pamięci ${id}.`;
    if (entry.scope !== "session") {
      const dir = entry.scope === "project" ? this.directory : this.userDirectory;
      const removed = await removeMemoryEntry(dir, id.slice(entry.scope.length + 1), this.#config.memory);
      if (!removed.ok) return `Nie usunięto wpisu pamięci ${id}: ${removed.error}.`;
    }
    return this.#dispatch({ type: "memory.remove", payload: { id }, actor: "operator" }) ?? `Usunięto wpis pamięci ${id}.`;
  }

  async #setMode(target: ModeTarget): Promise<string> {
    const current = this.mode();
    const next = transition(current, target);
    if (typeof next === "string") return next;
    const failed = this.#dispatch({ type: "memory.setMode", payload: { mode: next.mode, reason: next.reason }, actor: "operator" });
    if (failed !== undefined) return failed;
    const enabled = next.mode !== "off";
    if (this.#state().autoEnabled !== enabled && (next.mode === "off" || current === "off")) this.#dispatch({ type: "memory.setAuto", payload: { enabled }, actor: "operator" });
    await this.#reload(next.reason);
    return `Pamięć automatyczna: ${next.mode} (${next.reason}).`;
  }
}

/** Stan magazynu powstaje z plików katalogów pamięci i zdarzeń `memory.*` dziennika wznawianej sesji. */
async function openAutoMemory(options: AutoMemoryOptions): Promise<AutoMemory> {
  const config = resolveAutoMemoryConfig(options.env);
  const kernel = new SessionKernel(options.sessionId, new EventBus(options.journal, new VirtualClock("wall", systemClock), "block", 100), resolveCoreConfig(options.env));
  kernel.register(createMemoryStore(config.memory));
  const session = new AutoMemorySession(options, config, kernel);
  kernel.replay([
    ...(await diskEntries(options.sessionId, session.directory, "project", config.memory)),
    ...(await diskEntries(options.sessionId, session.userDirectory, "user", config.memory)),
    ...options.journal.replay().filter((event) => event.type.startsWith("memory.")),
  ]);
  return session;
}

export { MEMORY_AUTO, memoryActionOf, openAutoMemory, resolveAutoMemoryConfig, userMemoryDirectory };
export type { AutoMemory, AutoMemoryConfig, AutoMemoryOptions };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
