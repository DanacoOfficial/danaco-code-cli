// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł: klient połączenia z serwerem programowym uruchomionym jako proces potomny.
// Odpowiedzialność: moduł obsługuje połączenie z serwerem programowym uruchomionym jako proces potomny,
// wymieniając wiadomości JSON-RPC 2.0 przez standardowe wejście i wyjście, po jednej wiadomości w wierszu.
// Odpowiedzi mogą przychodzić w dowolnej kolejności, dlatego każde żądanie oczekuje na odpowiedź o swoim
// identyfikatorze; moduł udostępnia inicjalizację, wywołania, powiadomienia, stronicowany wykaz narzędzi
// oraz zamknięcie połączenia.
// Zależności: moduł korzysta z typu procesu potomnego oraz mechanizmu uruchamiania procesów potomnych
// środowiska uruchomieniowego.

import type { Subprocess } from "bun";

/** Opis serwera uruchamianego jako proces potomny: polecenie, argumenty, zmienne środowiskowe oraz katalog roboczy. */
interface StdioServer {
  command: string;
  args?: string[];
  env?: Record<string, string>;
  cwd?: string;
}

/** Dane klienta zgłaszane podczas inicjalizacji: wersja protokołu, nazwa, wersja oraz limit czasu wywołania. */
interface ClientInfo {
  protocolVersion: string;
  name: string;
  version: string;
  callTimeoutMs: number;
}

interface Pending {
  resolve(value: unknown): void;
  reject(error: Error): void;
  cancel(): void;
}

/** Błąd połączenia z serwerem programowym uruchomionym jako proces potomny. */
class McpConnectionError extends Error {
  override name = "McpConnectionError";
}

// Wyjście błędów serwera jest jedynym śladem jego awarii, dlatego ostatnie wiersze są przechowywane do komunikatu.
const STDERR_TAIL_LINES = 20;

/**
 * Połączenie z serwerem programowym uruchomionym jako proces potomny. Klasa uruchamia proces, czyta
 * wiadomości ze standardowego wyjścia, koreluje odpowiedzi z żądaniami po identyfikatorze, przekazuje
 * powiadomienia serwera oraz udostępnia inicjalizację, wywołania, stronicowany wykaz narzędzi i
 * zamknięcie połączenia.
 */
class StdioMcpConnection {
  readonly #process: Subprocess<"pipe", "pipe", "pipe">;
  readonly #pending = new Map<number, Pending>();
  readonly #stderr: string[] = [];
  readonly #info: ClientInfo;
  #nextId = 1;
  #closed = false;
  onNotification: ((method: string, params: unknown) => void) | undefined;

  constructor(server: StdioServer, baseEnv: Record<string, string | undefined>, info: ClientInfo) {
    this.#info = info;
    const env = { ...baseEnv, ...(server.env ?? {}) };
    this.#process = Bun.spawn([server.command, ...(server.args ?? [])], {
      stdin: "pipe",
      stdout: "pipe",
      stderr: "pipe",
      env,
      ...(server.cwd !== undefined ? { cwd: server.cwd } : {}),
    });
    void this.#readLines(this.#process.stdout, (line) => this.#receive(line));
    void this.#readLines(this.#process.stderr, (line) => {
      this.#stderr.push(line);
      if (this.#stderr.length > STDERR_TAIL_LINES) this.#stderr.shift();
    });
    void this.#process.exited.then((code) => this.#fail(new McpConnectionError(`MCP server exited with code ${code}. ${this.stderrTail()}`.trim())));
  }

  /** Zwraca zachowane końcowe wiersze wyjścia błędów serwera połączone znakiem nowego wiersza. */
  stderrTail(): string {
    return this.#stderr.join("\n");
  }

  async #readLines(stream: ReadableStream<Uint8Array>, onLine: (line: string) => void): Promise<void> {
    const decoder = new TextDecoder();
    let buffer = "";
    for await (const chunk of stream) {
      buffer += decoder.decode(chunk, { stream: true });
      let newline = buffer.indexOf("\n");
      while (newline >= 0) {
        const line = buffer.slice(0, newline).replace(/\r$/, "");
        buffer = buffer.slice(newline + 1);
        if (line.trim() !== "") onLine(line);
        newline = buffer.indexOf("\n");
      }
    }
  }

  // Powiadomienia serwera są przekazywane dalej, a żądania serwera i wiersze bez znaczenia są
  // pomijane, ponieważ Code CLI nie obsługuje żądań wysyłanych przez serwer.
  #receive(line: string): void {
    let message: unknown;
    try {
      message = JSON.parse(line);
    } catch {
      return;
    }
    if (typeof message !== "object" || message === null) return;
    const record = message as { id?: unknown; method?: unknown; params?: unknown; result?: unknown; error?: { message?: unknown; code?: unknown } };
    if (record.id === undefined && typeof record.method === "string") {
      this.onNotification?.(record.method, record.params);
      return;
    }
    if (typeof record.id !== "number") return;
    const pending = this.#pending.get(record.id);
    if (pending === undefined) return;
    this.#pending.delete(record.id);
    pending.cancel();
    if (record.error !== undefined) pending.reject(new McpConnectionError(`MCP error ${String(record.error.code ?? "")}: ${String(record.error.message ?? "")}`));
    else pending.resolve(record.result);
  }

  #fail(error: Error): void {
    this.#closed = true;
    for (const pending of this.#pending.values()) {
      pending.cancel();
      pending.reject(error);
    }
    this.#pending.clear();
  }

  #send(message: Record<string, unknown>): void {
    if (this.#closed) throw new McpConnectionError("MCP server connection is closed.");
    this.#process.stdin.write(JSON.stringify(message) + "\n");
    this.#process.stdin.flush();
  }

  /**
   * Wysyła żądanie o wskazanej metodzie i parametrach oraz zwraca obietnicę rozwiązywaną odpowiedzią
   * serwera. Gdy limit czasu jest dodatni, brak odpowiedzi w zadanym czasie odrzuca obietnicę błędem
   * połączenia; błąd zgłoszony przez serwer również odrzuca obietnicę.
   *
   * @param method Nazwa metody żądania wysyłanego do serwera.
   * @param params Opcjonalne parametry żądania; ich brak pomija pole parametrów wiadomości.
   * @param timeoutMs Limit czasu oczekiwania na odpowiedź w milisekundach; wartość niedodatnia wyłącza limit.
   * @returns Obietnica rozwiązywana wynikiem odpowiedzi serwera.
   */
  request(method: string, params?: unknown, timeoutMs = this.#info.callTimeoutMs): Promise<unknown> {
    const id = this.#nextId++;
    return new Promise((resolve, reject) => {
      let timer: ReturnType<typeof setTimeout> | undefined;
      if (timeoutMs > 0) {
        timer = setTimeout(() => {
          this.#pending.delete(id);
          reject(new McpConnectionError(`MCP request ${method} did not answer within ${timeoutMs} ms.`));
        }, timeoutMs);
      }
      this.#pending.set(id, { resolve, reject, cancel: () => clearTimeout(timer) });
      try {
        this.#send(params === undefined ? { jsonrpc: "2.0", id, method } : { jsonrpc: "2.0", id, method, params });
      } catch (error) {
        this.#pending.delete(id);
        clearTimeout(timer);
        reject(error instanceof Error ? error : new McpConnectionError(String(error)));
      }
    });
  }

  /**
   * Wysyła do serwera powiadomienie o wskazanej metodzie i parametrach, bez oczekiwania na odpowiedź.
   *
   * @param method Nazwa metody powiadomienia wysyłanego do serwera.
   * @param params Opcjonalne parametry powiadomienia; ich brak pomija pole parametrów wiadomości.
   */
  notify(method: string, params?: unknown): void {
    this.#send(params === undefined ? { jsonrpc: "2.0", method } : { jsonrpc: "2.0", method, params });
  }

  /**
   * Wykonuje inicjalizację połączenia: wysyła żądanie inicjalizacji z danymi klienta, a następnie
   * wysyła powiadomienie o zakończeniu inicjalizacji i zwraca wynik żądania inicjalizacji.
   *
   * @param timeoutMs Limit czasu oczekiwania na odpowiedź inicjalizacji w milisekundach.
   * @returns Obietnica rozwiązywana wynikiem żądania inicjalizacji.
   */
  async initialize(timeoutMs: number): Promise<unknown> {
    const result = await this.request(
      "initialize",
      { protocolVersion: this.#info.protocolVersion, capabilities: {}, clientInfo: { name: this.#info.name, version: this.#info.version } },
      timeoutMs,
    );
    this.notify("notifications/initialized");
    return result;
  }

  /**
   * Odczytuje pełny wykaz narzędzi serwera, pobierając kolejne strony wyniku, dopóki serwer wskazuje
   * następną stronę, i zwraca zebrane pozycje wykazu.
   *
   * @returns Lista pozycji wykazu narzędzi zebranych ze wszystkich stron wyniku.
   */
  async listTools(): Promise<unknown[]> {
    const tools: unknown[] = [];
    let cursor: string | undefined;
    do {
      const page = (await this.request("tools/list", cursor === undefined ? {} : { cursor })) as { tools?: unknown[]; nextCursor?: unknown };
      tools.push(...(page?.tools ?? []));
      cursor = typeof page?.nextCursor === "string" && page.nextCursor !== "" ? page.nextCursor : undefined;
    } while (cursor !== undefined);
    return tools;
  }

  /** Wskazuje, czy połączenie z serwerem zostało zamknięte. */
  get closed(): boolean {
    return this.#closed;
  }

  /** Zamyka połączenie: odrzuca oczekujące żądania błędem połączenia oraz kończy proces potomny serwera. */
  close(): void {
    if (this.#closed) return;
    this.#fail(new McpConnectionError("MCP server connection was closed by the engine."));
    this.#process.kill();
  }
}

export { McpConnectionError, StdioMcpConnection };
export type { ClientInfo, StdioServer };

// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe produktu Danaco Code udostępniane na warunkach licencji własnościowej;
// redystrybucja oraz modyfikacja bez pisemnej zgody podmiotu uprawnionego są zabronione.
// Wsparcie: support@danaco-group.pl.
// Koniec pliku.
