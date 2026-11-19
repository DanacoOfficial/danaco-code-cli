// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Serwer MCP uruchomiony jako proces potomny komunikuje się z Code CLI przez standardowe wejście
// i wyjście wiadomościami JSON-RPC 2.0, po jednej w wierszu. Odpowiedzi przychodzą w dowolnej
// kolejności, dlatego każde żądanie czeka na odpowiedź o swoim identyfikatorze.

import type { Subprocess } from "bun";

interface StdioServer {
  command: string;
  args?: string[];
  env?: Record<string, string>;
  cwd?: string;
}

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

class McpConnectionError extends Error {
  override name = "McpConnectionError";
}

// Wyjście błędów serwera jest jedynym śladem jego awarii, dlatego ostatnie wiersze są przechowywane do komunikatu.
const STDERR_TAIL_LINES = 20;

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

  notify(method: string, params?: unknown): void {
    this.#send(params === undefined ? { jsonrpc: "2.0", method } : { jsonrpc: "2.0", method, params });
  }

  async initialize(timeoutMs: number): Promise<unknown> {
    const result = await this.request(
      "initialize",
      { protocolVersion: this.#info.protocolVersion, capabilities: {}, clientInfo: { name: this.#info.name, version: this.#info.version } },
      timeoutMs,
    );
    this.notify("notifications/initialized");
    return result;
  }

  // Serwer może dzielić wykaz narzędzi na strony; wszystkie są odczytywane przed rejestracją narzędzi.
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

  get closed(): boolean {
    return this.#closed;
  }

  close(): void {
    if (this.#closed) return;
    this.#fail(new McpConnectionError("MCP server connection was closed by the engine."));
    this.#process.kill();
  }
}

export { McpConnectionError, StdioMcpConnection };
export type { ClientInfo, StdioServer };
