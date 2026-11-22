// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: lsp/client (sektor narzędzi natywnych Danaco Code).
// Odpowiedzialność: moduł udostępnia klienta jednego serwera języka ponad warstwą transportową
//   protokołu JSON-RPC. Klient wysyła żądania z limitem czasu i anulowaniem, odpowiada na żądania
//   serwera, synchronizuje dokumenty, zbiera diagnostykę publikowaną przez serwer, śledzi prace serwera
//   w toku oraz przeprowadza inicjalizację i zamknięcie połączenia.
// Zależności: konwersja ścieżki na adres pliku, typ błędu narzędzia oraz typ zegara z sektora rdzenia
//   i warstwa kodowania oraz dekodowania komunikatów z modułu protocol.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { pathToFileURL } from "node:url";
import { ToolError } from "../core/index.ts";
import type { Clock } from "../core/index.ts";
import { MessageDecoder, encodeMessage } from "./protocol.ts";
import type { RpcMessage, Transport } from "./protocol.ts";

/** Żądanie oczekujące na odpowiedź serwera: wywołania rozstrzygające, odrzucające oraz anulujące zegary i nasłuch. */
interface PendingRequest {
  resolve(value: unknown): void;
  reject(error: Error): void;
  cancel(): void;
}

interface OpenDocument {
  version: number;
  text: string;
  path: string;
  languageId: string;
  /** Znacznik stanu pliku na dysku w chwili synchronizacji; pusty dla treści spoza dysku. */
  stamp: string;
}

/** Wartość powiadomienia postępu serwera: faza pracy, tytuł, komunikat oraz procentowy postęp. */
interface ProgressValue {
  kind?: string;
  title?: string;
  message?: string;
  percentage?: number;
}

/** Diagnostyka opublikowana przez serwer dla dokumentu: wersja dokumentu oraz lista problemów. */
interface PublishedDiagnostics {
  version: number;
  items: unknown[];
}

const CLIENT_CAPABILITIES = {
  textDocument: {
    synchronization: { didSave: false },
    hover: { contentFormat: ["markdown", "plaintext"] },
    definition: { linkSupport: true },
    typeDefinition: { linkSupport: true },
    implementation: { linkSupport: true },
    documentSymbol: { hierarchicalDocumentSymbolSupport: true },
    publishDiagnostics: { versionSupport: true },
    rename: { prepareSupport: false },
    callHierarchy: {},
    codeAction: { codeActionLiteralSupport: { codeActionKind: { valueSet: ["quickfix", "refactor", "source"] } } },
  },
  workspace: { configuration: true, workspaceFolders: true, symbol: {}, workspaceEdit: { documentChanges: true } },
  window: { workDoneProgress: true },
  experimental: { serverStatusNotification: true },
};

const DIAGNOSTICS_QUIET_MS = 1500;

/**
 * Przekształca ścieżkę pliku w adres w schemacie `file:` wymagany przez protokół serwera języka.
 *
 * @param path Bezwzględna ścieżka pliku.
 * @returns Adres pliku w schemacie `file:`.
 */
function fileUri(path: string): string {
  return pathToFileURL(path).href;
}

/** Klient jednego serwera języka: żądania z limitem czasu, synchronizacja dokumentów i zbieranie diagnostyki. */
class LspClient {
  readonly name: string;
  readonly pid: number;
  capabilities: Record<string, unknown> = {};
  closed = false;
  /** Odbiorca notatek postępu indeksowania serwera; ustawiany na czas wywołania narzędzia. */
  onProgress: ((note: string) => void) | null = null;
  readonly #transport: Transport;
  readonly #clock: Clock;
  readonly #decoder = new MessageDecoder();
  readonly #pending = new Map<number, PendingRequest>();
  readonly #documents = new Map<string, OpenDocument>();
  readonly #published = new Map<string, PublishedDiagnostics>();
  readonly #waiters = new Map<string, Array<(items: unknown[]) => void>>();
  readonly #progress = new Set<string>();
  readonly #settlers = new Set<() => void>();
  #quiescent = true;
  #loads = 0;
  #nextId = 1;

  /**
   * Tworzy klienta serwera języka i podpina odbiór danych oraz obsługę zakończenia pracy serwera.
   *
   * @param transport Kanał transportowy do procesu serwera języka.
   * @param clock Zegar sesji wyznaczający limity czasu żądań i oczekiwań.
   * @param name Nazwa serwera języka stosowana w komunikatach.
   */
  constructor(transport: Transport, clock: Clock, name: string) {
    this.#transport = transport;
    this.#clock = clock;
    this.name = name;
    this.pid = transport.pid;
    transport.onData((chunk) => {
      for (const message of this.#decoder.push(chunk)) this.#handle(message);
    });
    transport.onExit((detail) => this.#fail("Serwer języka " + name + " zakończył pracę" + (detail === undefined ? "." : ": " + detail)));
  }

  #send(message: RpcMessage): void {
    if (!this.closed) this.#transport.write(encodeMessage({ jsonrpc: "2.0", ...message }));
  }

  #fail(reason: string): void {
    if (this.closed) return;
    this.closed = true;
    this.#progress.clear();
    this.#quiescent = true;
    this.#settle();
    for (const pending of this.#pending.values()) {
      pending.cancel();
      pending.reject(new ToolError("lsp_closed", reason));
    }
    this.#pending.clear();
  }

  #handle(message: RpcMessage): void {
    if (message.method !== undefined && message.id !== undefined && message.id !== null) return this.#answer(message);
    if (message.method !== undefined) return this.#notification(message.method, message.params);
    const pending = typeof message.id === "number" ? this.#pending.get(message.id) : undefined;
    if (pending === undefined || typeof message.id !== "number") return;
    this.#pending.delete(message.id);
    pending.cancel();
    if (message.error !== undefined) pending.reject(new ToolError("lsp_error", message.error.message ?? "błąd serwera języka"));
    else pending.resolve(message.result ?? null);
  }

  /** Odpowiada na żądania serwera, bez których część serwerów wstrzymuje pracę. */
  #answer(message: RpcMessage): void {
    const id = message.id ?? null;
    if (message.method === "workspace/configuration") {
      const items = (message.params as { items?: unknown[] } | undefined)?.items ?? [];
      this.#send({ id, result: items.map(() => null) });
      return;
    }
    this.#send({ id, result: null });
  }

  #notification(method: string, params: unknown): void {
    if (method === "textDocument/publishDiagnostics") return this.#onDiagnostics(params as { uri?: string; version?: number; diagnostics?: unknown[] });
    if (method === "$/progress") return this.#onProgress(params as { token?: string | number; value?: ProgressValue } | undefined);
    if (method === "experimental/serverStatus") {
      this.#quiescent = (params as { quiescent?: boolean } | undefined)?.quiescent !== false;
      if (!this.#quiescent) this.#loads += 1;
      this.#settle();
    }
  }

  #onDiagnostics(data: { uri?: string; version?: number; diagnostics?: unknown[] }): void {
    if (typeof data.uri !== "string") return;
    const items = Array.isArray(data.diagnostics) ? data.diagnostics : [];
    this.#published.set(data.uri, { version: data.version ?? this.#documents.get(data.uri)?.version ?? 0, items });
    for (const waiter of this.#waiters.get(data.uri) ?? []) waiter(items);
    this.#waiters.delete(data.uri);
  }

  /** Śledzi prace serwera w toku (ładowanie projektu, indeksowanie) i przekazuje notatkę postępu. */
  #onProgress(data: { token?: string | number; value?: ProgressValue } | undefined): void {
    const value = data?.value;
    const token = String(data?.token ?? "");
    if (value?.kind === "begin") {
      this.#progress.add(token);
      this.#loads += 1;
    }
    if (value?.kind === "end") {
      this.#progress.delete(token);
      this.#settle();
    }
    if (this.onProgress === null) return;
    const note = [value?.title, value?.message, value?.percentage === undefined ? undefined : String(value.percentage) + "%"].filter((part) => part !== undefined && part !== "").join(" ");
    if (note !== "") this.onProgress(this.name + ": " + note);
  }

  #settle(): void {
    if (this.busy()) return;
    for (const settler of [...this.#settlers]) settler();
  }

  /** Licznik rozpoczętych prac serwera; zmiana między wysłaniem żądania a odpowiedzią oznacza odpowiedź z okresu ładowania. */
  get loads(): number {
    return this.#loads;
  }

  /** `true`, gdy serwer zgłosił pracę w toku: ładowanie projektu albo indeksowanie. */
  busy(): boolean {
    return !this.closed && (this.#progress.size > 0 || !this.#quiescent);
  }

  /** Kończy się, gdy serwer zakończy prace w toku (`true`), albo po limicie czasu lub sygnale zatrzymania (`false`). */
  settled(timeoutMs: number, signal?: AbortSignal): Promise<boolean> {
    if (!this.busy()) return Promise.resolve(true);
    if (signal?.aborted === true) return Promise.resolve(false);
    return new Promise<boolean>((resolve) => {
      const finish = (value: boolean): void => {
        cancel();
        signal?.removeEventListener("abort", onAbort);
        this.#settlers.delete(onSettled);
        resolve(value);
      };
      const onSettled = (): void => finish(true);
      const onAbort = (): void => finish(false);
      const cancel = this.#clock.setTimeout(() => finish(false), timeoutMs);
      signal?.addEventListener("abort", onAbort, { once: true });
      this.#settlers.add(onSettled);
    });
  }

  /** Wysyła żądanie; po limicie czasu albo sygnale zatrzymania anuluje je po stronie serwera i zgłasza `lsp_timeout` albo `lsp_stopped`. */
  request(method: string, params: unknown, timeoutMs: number, signal?: AbortSignal): Promise<unknown> {
    if (this.closed) return Promise.reject(new ToolError("lsp_closed", "Serwer języka " + this.name + " nie działa."));
    if (signal?.aborted === true) return Promise.reject(new ToolError("lsp_stopped", "Zadanie zatrzymane przed wysłaniem żądania do serwera języka."));
    const id = this.#nextId;
    this.#nextId += 1;
    return new Promise<unknown>((resolve, reject) => {
      const abandon = (error: ToolError): void => {
        if (!this.#pending.has(id)) return;
        this.#pending.delete(id);
        release();
        this.#send({ method: "$/cancelRequest", params: { id } });
        reject(error);
      };
      const onAbort = (): void => abandon(new ToolError("lsp_stopped", "Zadanie zatrzymane; żądanie do serwera języka " + this.name + " anulowane."));
      const cancelTimer = this.#clock.setTimeout(() => abandon(new ToolError("lsp_timeout", "Serwer języka " + this.name + " nie odpowiedział w limicie czasu.")), timeoutMs);
      const release = (): void => {
        cancelTimer();
        signal?.removeEventListener("abort", onAbort);
      };
      signal?.addEventListener("abort", onAbort, { once: true });
      this.#pending.set(id, { resolve, reject, cancel: release });
      this.#send({ id, method, params });
    });
  }

  /**
   * Wysyła do serwera powiadomienie bez oczekiwania na odpowiedź.
   *
   * @param method Nazwa metody powiadomienia protokołu serwera języka.
   * @param params Parametry powiadomienia.
   */
  notify(method: string, params: unknown): void {
    this.#send({ method, params });
  }

  /**
   * Przeprowadza inicjalizację połączenia z serwerem i zapamiętuje zgłoszone możliwości serwera.
   *
   * @param root Korzeń projektu przekazywany serwerowi jako obszar roboczy.
   * @param timeoutMs Limit czasu odpowiedzi serwera na żądanie inicjalizacji w milisekundach.
   * @param initializationOptions Opcje inicjalizacji przekazywane serwerowi, gdy są wyznaczone.
   * @returns Obietnica spełniana po potwierdzeniu inicjalizacji przez serwer.
   */
  async initialize(root: string, timeoutMs: number, initializationOptions?: unknown): Promise<void> {
    const rootUri = fileUri(root);
    const result = (await this.request("initialize", { processId: process.pid, rootUri, rootPath: root, workspaceFolders: [{ uri: rootUri, name: root }], capabilities: CLIENT_CAPABILITIES, ...(initializationOptions === undefined ? {} : { initializationOptions }) }, timeoutMs)) as { capabilities?: Record<string, unknown> } | null;
    this.capabilities = result?.capabilities ?? {};
    this.notify("initialized", {});
  }

  /**
   * Rozstrzyga, czy serwer zgłosił obsługę wskazanej możliwości protokołu.
   *
   * @param capability Nazwa możliwości protokołu serwera języka.
   * @returns Wartość `true`, gdy serwer zgłosił obsługę możliwości, w przeciwnym razie `false`.
   */
  supports(capability: string): boolean {
    const value = this.capabilities[capability];
    return value !== undefined && value !== null && value !== false;
  }

  /** Otwiera dokument albo przesyła nową treść; zwraca `true`, gdy treść została wysłana. `stamp` opisuje stan pliku na dysku. */
  sync(path: string, languageId: string, text: string, stamp = ""): boolean {
    const uri = fileUri(path);
    const known = this.#documents.get(uri);
    if (known === undefined) {
      this.#documents.set(uri, { version: 1, text, path, languageId, stamp });
      this.notify("textDocument/didOpen", { textDocument: { uri, languageId, version: 1, text } });
      return true;
    }
    known.stamp = stamp;
    if (known.text === text) return false;
    known.version += 1;
    known.text = text;
    this.notify("textDocument/didChange", { textDocument: { uri, version: known.version }, contentChanges: [{ text }] });
    return true;
  }

  /** Dokumenty otwarte w serwerze: ścieżka, identyfikator języka i znacznik stanu pliku z ostatniej synchronizacji. */
  documents(): Array<{ path: string; languageId: string; stamp: string }> {
    return [...this.#documents.values()].map((item) => ({ path: item.path, languageId: item.languageId, stamp: item.stamp }));
  }

  /** Zamyka dokument w serwerze; serwer wraca do treści z dysku. */
  forget(path: string): void {
    const uri = fileUri(path);
    if (!this.#documents.delete(uri)) return;
    this.#published.delete(uri);
    this.notify("textDocument/didClose", { textDocument: { uri } });
  }

  /**
   * Diagnostyka dokumentu zsynchronizowanego wcześniej; `null`, gdy serwer nie przysłał jej w limicie czasu.
   * Serwer, który nie publikuje diagnostyki niezmienionej, milczy po zmianie treści bez nowych problemów: po `DIAGNOSTICS_QUIET_MS`
   * ciszy serwera bez prac w toku obowiązuje ostatnia publikacja dokumentu.
   */
  async diagnostics(path: string, timeoutMs: number, signal?: AbortSignal): Promise<unknown[] | null> {
    const uri = fileUri(path);
    if (this.supports("diagnosticProvider")) {
      const report = (await this.request("textDocument/diagnostic", { textDocument: { uri } }, timeoutMs, signal)) as { items?: unknown[] } | null;
      return Array.isArray(report?.items) ? report.items : [];
    }
    const version = this.#documents.get(uri)?.version ?? 0;
    const published = this.#published.get(uri);
    if (published !== undefined && published.version >= version) return published.items;
    if (signal?.aborted === true) return null;
    return new Promise<unknown[] | null>((resolve) => {
      let cancelQuiet = (): void => undefined;
      const settle = (items: unknown[] | null): void => {
        cancel();
        cancelQuiet();
        signal?.removeEventListener("abort", onAbort);
        resolve(items);
      };
      const onAbort = (): void => settle(null);
      const onQuiet = (): void => {
        if (this.busy()) cancelQuiet = this.#clock.setTimeout(onQuiet, DIAGNOSTICS_QUIET_MS);
        else settle(published?.items ?? null);
      };
      const cancel = this.#clock.setTimeout(() => settle(null), timeoutMs);
      if (published !== undefined) cancelQuiet = this.#clock.setTimeout(onQuiet, DIAGNOSTICS_QUIET_MS);
      signal?.addEventListener("abort", onAbort, { once: true });
      const waiters = this.#waiters.get(uri) ?? [];
      waiters.push(settle);
      this.#waiters.set(uri, waiters);
    });
  }

  /** Zamyka połączenie z serwerem: wysyła żądanie wyłączenia i powiadomienie wyjścia, odrzuca żądania oczekujące i kończy proces. */
  close(): void {
    if (this.closed) return;
    this.#send({ id: this.#nextId, method: "shutdown", params: null });
    this.#send({ method: "exit", params: null });
    this.#fail("Serwer języka " + this.name + " został zamknięty.");
    this.#transport.kill();
  }
}

export { LspClient, fileUri };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
