// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł klienta LSP po stdio. Odpowiada za jeden proces serwera języka: start z `initialize`,
// żądania z limitem czasu, kolejkę zapisu odporną na serwer nieczytający, odpowiedzi na żądania
// serwera, synchronizację dokumentów, diagnostykę i zamknięcie całej grupy procesów.

import { spawn } from "node:child_process";
import * as path from "node:path";
import type { ChildProcess } from "node:child_process";
import type { Clock } from "../../shared/index.ts";
import type { EnvSource } from "../../config/index.ts";
import { readText } from "./files.ts";
import { CAPABILITIES, FrameParser, LspError, SAFE_SETTINGS, configurationValue, encode, pathToUri } from "./protocol.ts";
import type { Message } from "./protocol.ts";
import { commandEnvironment } from "./settings.ts";
import type { LspSettings } from "./settings.ts";

// --- Typy pomocnicze ---
/** Oczekujące żądanie: funkcje rozstrzygnięcia i anulowanie odliczania. */
interface Pending {
  resolve(value: unknown): void;
  reject(error: LspError): void;
  cancel(): void;
}

/** Opcje klienta: zegar, środowisko, ustawienia, nazwa serwera (domyślnie nazwa polecenia). */
interface ClientOptions {
  clock: Clock;
  env: EnvSource;
  settings: LspSettings;
  name?: string;
}

/** Diagnostyka pojedynczego dokumentu w postaci surowej protokołu. */
type RawDiagnostics = Record<string, unknown>[];

// --- Klient ---
/**
 * Jeden proces serwera języka. Zapis idzie przez kolejkę o ograniczonej długości, odczyt przez
 * parser ramek; `lastUsed` niesie czas monotoniczny ostatniego użycia dla puli.
 */
class LspClient {
  readonly command: readonly string[];
  readonly root: string;
  readonly name: string;
  capabilities: Message = {};
  lastUsed: number;
  readonly #clock: Clock;
  readonly #settings: LspSettings;
  readonly #env: EnvSource;
  #process: ChildProcess | null = null;
  #exited = false;
  #exitWaiters: (() => void)[] = [];
  #nextId = 0;
  readonly #pending = new Map<number, Pending>();
  readonly #diagnostics = new Map<string, RawDiagnostics>();
  #diagnosticWaiters: (() => void)[] = [];
  readonly #versions = new Map<string, { version: number; text: string }>();
  #stderr: string[] = [];
  #outbox: Buffer[] = [];
  #writing = false;
  #writeFailed = false;

  constructor(command: readonly string[], root: string, options: ClientOptions) {
    this.command = command;
    this.root = root;
    this.name = options.name ?? path.basename(command[0] ?? "");
    this.#clock = options.clock;
    this.#settings = options.settings;
    this.#env = options.env;
    this.lastUsed = options.clock.monotonicNow();
  }

  /** Czy proces serwera działa. */
  get alive(): boolean {
    return this.#process !== null && !this.#exited;
  }

  /** Ostatnie wiersze stderr serwera (do komunikatu o awarii). */
  get stderrTail(): readonly string[] {
    return this.#stderr;
  }

  // --- Cykl życia ---
  /**
   * Uruchamia proces w osobnej grupie, wysyła `initialize` (z bezpiecznymi ustawieniami dla
   * serwerów z tabeli) i `initialized`; błąd albo przekroczenie czasu zamyka proces i rzuca dalej.
   */
  async start(timeoutS: number = this.#settings.INITIALIZE_TIMEOUT_S): Promise<void> {
    const [executable, ...args] = this.command;
    const child = spawn(executable ?? "", args, { cwd: this.root, env: commandEnvironment(this.#env), stdio: ["pipe", "pipe", "pipe"], detached: true });
    this.#process = child;
    this.#exited = false;
    const parser = new FrameParser();
    child.stdout?.on("data", (chunk: Buffer) => {
      for (const message of parser.push(chunk)) this.#dispatch(message);
    });
    child.stderr?.on("data", (chunk: Buffer) => this.#keepStderr(chunk.toString("utf-8")));
    child.stdin?.on("error", () => {
      this.#writeFailed = true;
    });
    child.on("error", () => this.#onExit());
    child.on("exit", () => this.#onExit());
    const params: Message = {
      processId: process.pid,
      rootUri: pathToUri(this.root),
      rootPath: this.root,
      capabilities: CAPABILITIES,
      workspaceFolders: [{ uri: pathToUri(this.root), name: path.basename(this.root) || "root" }],
      clientInfo: { name: "danaco-lsp", version: "1.0.0" },
    };
    if (this.name in SAFE_SETTINGS) params["initializationOptions"] = SAFE_SETTINGS[this.name];
    let result: unknown;
    try {
      result = await this.request("initialize", params, timeoutS);
    } catch (error) {
      await this.close();
      throw error;
    }
    const capabilities = result !== null && typeof result === "object" ? (result as Message)["capabilities"] : undefined;
    this.capabilities = capabilities !== null && typeof capabilities === "object" ? (capabilities as Message) : {};
    this.notify("initialized", {});
  }

  /**
   * Zamyka serwer: `shutdown` i `exit`, odczekanie `CLOSE_GRACE_S`, potem SIGTERM i SIGKILL całej
   * grupy procesów; wywołanie powtórne nic nie robi.
   */
  async close(): Promise<void> {
    const child = this.#process;
    this.#process = null;
    if (child === null) return;
    if (!this.#exited) {
      try {
        this.#send({ jsonrpc: "2.0", id: this.#takeId(), method: "shutdown" }, child);
        this.#send({ jsonrpc: "2.0", method: "exit" }, child);
      } catch {
        this.#writeFailed = true;
      }
      await this.#waitExit(this.#settings.CLOSE_GRACE_S * 1000);
    }
    await this.#killGroup(child);
    for (const stream of [child.stdin, child.stdout, child.stderr]) stream?.destroy();
    this.#failPending(new LspError("Language server is not running.", "not_found"));
  }

  /** Kończy grupę procesów serwera: SIGTERM, po odczekaniu SIGKILL; brak procesu ignorowany. */
  async #killGroup(child: ChildProcess): Promise<void> {
    const pid = child.pid;
    if (pid === undefined) return;
    const signalGroup = (signal: NodeJS.Signals): void => {
      try {
        process.kill(-pid, signal);
      } catch {
        try {
          child.kill(signal);
        } catch {
          return;
        }
      }
    };
    if (!this.#exited) {
      signalGroup("SIGTERM");
      await this.#waitExit(this.#settings.CLOSE_GRACE_S * 1000);
    }
    signalGroup("SIGKILL");
    if (!this.#exited) await this.#waitExit(this.#settings.CLOSE_GRACE_S * 1000);
  }

  /** Czeka na zakończenie procesu najwyżej `ms` milisekund. */
  #waitExit(ms: number): Promise<void> {
    if (this.#exited) return Promise.resolve();
    return new Promise((resolve) => {
      const cancel = this.#clock.setTimeout(resolve, ms, { unref: true });
      this.#exitWaiters.push(() => {
        cancel();
        resolve();
      });
    });
  }

  /** Reaguje na zakończenie procesu: budzi oczekujących i odrzuca żądania w toku. */
  #onExit(): void {
    if (this.#exited) return;
    this.#exited = true;
    const waiters = this.#exitWaiters;
    this.#exitWaiters = [];
    for (const waiter of waiters) waiter();
    this.#failPending(new LspError("Language server exited: " + (this.#stderr.slice(-3).join(" | ") || "no message") + ".", "not_found"));
    this.#wakeDiagnostics();
  }

  /** Odrzuca wszystkie oczekujące żądania podanym błędem. */
  #failPending(error: LspError): void {
    for (const [id, slot] of this.#pending) {
      this.#pending.delete(id);
      slot.cancel();
      slot.reject(error);
    }
  }

  /** Zachowuje ostatnie `STDERR_KEEP_LINES` wierszy stderr. */
  #keepStderr(text: string): void {
    const lines = text.split(/\r?\n/).filter((line) => line.length > 0);
    this.#stderr = [...this.#stderr, ...lines].slice(-this.#settings.STDERR_KEEP_LINES);
  }

  // --- Transport ---
  /** Kolejny identyfikator żądania. */
  #takeId(): number {
    this.#nextId += 1;
    return this.#nextId;
  }

  /**
   * Kolejkuje ramkę do zapisu; brak procesu albo zamknięte stdin → `not_found`, pełna kolejka →
   * `timeout`. Zapis właściwy biegnie asynchronicznie i nie blokuje wywołującego.
   */
  #send(message: Message, target: ChildProcess | null = this.#process): void {
    const stdin = target?.stdin ?? null;
    if (target === null || stdin === null || stdin.destroyed || this.#writeFailed) throw new LspError("Language server is not running.", "not_found");
    if (this.#outbox.length >= this.#settings.WRITE_QUEUE_LIMIT) throw new LspError("Language server is not receiving data (write queue is full).", "timeout");
    this.#outbox.push(encode(message));
    void this.#drain(target);
  }

  /** Opróżnia kolejkę zapisu z poszanowaniem przeciwciśnienia strumienia stdin. */
  async #drain(target: ChildProcess): Promise<void> {
    if (this.#writing) return;
    this.#writing = true;
    try {
      while (this.#outbox.length > 0 && !this.#writeFailed) {
        const stdin = target.stdin;
        if (stdin === null || stdin.destroyed) {
          this.#writeFailed = true;
          return;
        }
        const data = this.#outbox.shift()!;
        const accepted = stdin.write(data);
        if (!accepted) await new Promise<void>((resolve) => stdin.once("drain", resolve));
      }
    } catch {
      this.#writeFailed = true;
    } finally {
      this.#writing = false;
    }
  }

  /** Rozdziela komunikat: odpowiedź, diagnostyka, żądanie serwera albo powiadomienie ignorowane. */
  #dispatch(message: Message): void {
    const method = message["method"];
    const id = message["id"];
    if (method === undefined && id !== undefined) {
      const slot = this.#pending.get(Number(id));
      if (slot === undefined) return;
      this.#pending.delete(Number(id));
      slot.cancel();
      if ("error" in message) {
        const error = message["error"] as Message | null;
        slot.reject(new LspError(String(error?.["message"] ?? "language server error"), "invalid_argument"));
      } else slot.resolve(message["result"]);
    } else if (method === "textDocument/publishDiagnostics") {
      const params = (message["params"] ?? {}) as Message;
      const items = params["diagnostics"];
      this.#diagnostics.set(String(params["uri"] ?? ""), Array.isArray(items) ? (items as RawDiagnostics) : []);
      this.#wakeDiagnostics();
    } else if (typeof method === "string" && id !== undefined) {
      this.#answerServerRequest(method, id, (message["params"] ?? {}) as Message);
    }
  }

  /** Odpowiada na żądania serwera: konfiguracja, foldery obszaru roboczego, inaczej `null`. */
  #answerServerRequest(method: string, id: unknown, params: Message): void {
    let result: unknown = null;
    if (method === "workspace/configuration") {
      const items = Array.isArray(params["items"]) ? (params["items"] as unknown[]) : [];
      result = items.map((item) => configurationValue(item !== null && typeof item === "object" ? String((item as Message)["section"] ?? "") : "", this.name));
    } else if (method === "workspace/workspaceFolders") {
      result = [{ uri: pathToUri(this.root), name: path.basename(this.root) || "root" }];
    }
    try {
      this.#send({ jsonrpc: "2.0", id, result });
    } catch {
      return;
    }
  }

  // --- Żądania ---
  /** Wysyła powiadomienie bez odpowiedzi. */
  notify(method: string, params: Message): void {
    this.#send({ jsonrpc: "2.0", method, params });
  }

  /**
   * Wysyła żądanie i czeka na odpowiedź najwyżej `timeoutS` sekund; odpowiedź z `error` →
   * `invalid_argument`, brak odpowiedzi → `timeout`, zakończony proces → `not_found`.
   */
  request(method: string, params: Message | null, timeoutS: number = this.#settings.REQUEST_TIMEOUT_S): Promise<unknown> {
    const id = this.#takeId();
    return new Promise<unknown>((resolve, reject) => {
      const cancel = this.#clock.setTimeout(() => {
        this.#pending.delete(id);
        reject(new LspError("Language server did not answer " + method + " within " + String(timeoutS) + " s.", "timeout"));
      }, timeoutS * 1000, { unref: true });
      this.#pending.set(id, { resolve, reject, cancel });
      if (this.#exited || this.#process === null) {
        this.#pending.delete(id);
        cancel();
        reject(new LspError(this.#process === null ? "Language server is not running." : "Language server exited: " + (this.#stderr.slice(-3).join(" | ") || "no message") + ".", "not_found"));
        return;
      }
      try {
        this.#send({ jsonrpc: "2.0", id, method, params: params ?? {} });
      } catch (error) {
        this.#pending.delete(id);
        cancel();
        reject(error instanceof LspError ? error : new LspError(String(error)));
      }
    }).then((value) => {
      this.lastUsed = this.#clock.monotonicNow();
      return value;
    });
  }

  // --- Dokumenty i diagnostyka ---
  /**
   * Otwiera dokument (`didOpen`, wersja 1) albo wysyła pełną zmianę, gdy treść na dysku się
   * zmieniła (wersja +1, diagnostyka URI czyszczona); zwraca URI. Plik nieczytelny → `too_large`.
   */
  syncDocument(filePath: string, languageId: string): string {
    const uri = pathToUri(filePath);
    const text = readText(filePath, this.#settings.MAX_FILE_BYTES);
    if (text === null) throw new LspError("File is unreadable, not a regular file or larger than " + this.#settings.MAX_FILE_BYTES + " bytes.", "too_large");
    const known = this.#versions.get(uri);
    if (known === undefined) {
      this.#versions.set(uri, { version: 1, text });
      this.notify("textDocument/didOpen", { textDocument: { uri, languageId, version: 1, text } });
    } else if (known.text !== text) {
      const version = known.version + 1;
      this.#versions.set(uri, { version, text });
      this.#diagnostics.delete(uri);
      this.notify("textDocument/didChange", { textDocument: { uri, version }, contentChanges: [{ text }] });
    }
    return uri;
  }

  /**
   * Diagnostyka dokumentu: żądanie `textDocument/diagnostic` przy `diagnosticProvider` (błąd
   * żądania jest ignorowany), inaczej oczekiwanie na `publishDiagnostics` do `timeoutS`; brak → [].
   */
  async diagnostics(uri: string, timeoutS: number): Promise<RawDiagnostics> {
    if (this.capabilities["diagnosticProvider"]) {
      try {
        const report = await this.request("textDocument/diagnostic", { textDocument: { uri } }, timeoutS);
        if (report !== null && typeof report === "object" && Array.isArray((report as Message)["items"])) return (report as Message)["items"] as RawDiagnostics;
      } catch {
        void 0;
      }
    }
    const deadline = this.#clock.monotonicNow() + timeoutS * 1000;
    while (!this.#diagnostics.has(uri)) {
      const remaining = deadline - this.#clock.monotonicNow();
      if (remaining <= 0 || !this.alive) break;
      await new Promise<void>((resolve) => {
        const cancel = this.#clock.setTimeout(resolve, Math.min(remaining, 500), { unref: true });
        this.#diagnosticWaiters.push(() => {
          cancel();
          resolve();
        });
      });
    }
    return [...(this.#diagnostics.get(uri) ?? [])];
  }

  /** Budzi oczekujących na diagnostykę. */
  #wakeDiagnostics(): void {
    const waiters = this.#diagnosticWaiters;
    this.#diagnosticWaiters = [];
    for (const waiter of waiters) waiter();
  }
}

export { LspClient };
export type { ClientOptions, RawDiagnostics };
