// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł dekodera zdarzeń serwera. Odpowiada za podział strumienia bajtów na wiersze, zebranie pól
// event i data w zdarzenia oraz iterację po zdarzeniach z obsługą przerwania.
// --- Zdarzenie serwera i podział wiersza na pole i wartość ---

interface ServerSentEvent {
  event: string | null;
  data: string;
  id: string | null;
  retry: number | null;
  raw: string[];
}

function partition(line: string, delimiter: string): [string, string, string] {
  const index = line.indexOf(delimiter);
  if (index === -1) return [line, "", ""];
  return [line.slice(0, index), delimiter, line.slice(index + delimiter.length)];
}

// --- Dekoder zdarzeń z kolejnych wierszy ---
class SseDecoder {
  #event: string | null = null;
  #data: string[] = [];
  #chunks: string[] = [];
  decode(line: string): ServerSentEvent | null {
    if (line.endsWith("\r")) line = line.slice(0, -1);
    if (!line) {
      if (!this.#event && this.#data.length === 0) return null;
      const result: ServerSentEvent = { event: this.#event, data: this.#data.join("\n"), id: null, retry: null, raw: this.#chunks };
      this.#event = null;
      this.#data = [];
      this.#chunks = [];
      return result;
    }
    this.#chunks.push(line);
    if (line.startsWith(":")) return null;
    let [field, , value] = partition(line, ":");
    if (value.startsWith(" ")) value = value.slice(1);
    if (field === "event") this.#event = value;
    else if (field === "data") this.#data.push(value);
    return null;
  }
}

// --- Dekoder wierszy ze strumienia bajtów UTF-8 ---
class LineDecoder {
  #buffer = "";
  #decoder = new TextDecoder("utf-8");
  decode(chunk: Uint8Array): string[] {
    this.#buffer += this.#decoder.decode(chunk, { stream: true });
    const lines = this.#buffer.split(/\r\n|\n|\r(?!\n)/);
    this.#buffer = lines.pop() ?? "";
    return lines;
  }
  flush(): string[] {
    const rest = this.#buffer;
    this.#buffer = "";
    return rest ? [rest] : [];
  }
}

// --- Iteracja po zdarzeniach strumienia odpowiedzi ---
async function* iterateSse(body: ReadableStream<Uint8Array>, signal?: AbortSignal): AsyncGenerator<ServerSentEvent> {
  const lines = new LineDecoder();
  const sse = new SseDecoder();
  const reader = body.getReader();
  try {
    while (true) {
      if (signal?.aborted) return;
      const { value, done } = await reader.read();
      if (done) break;
      for (const line of lines.decode(value)) {
        const event = sse.decode(line);
        if (event) yield event;
      }
    }
    for (const line of lines.flush()) {
      const event = sse.decode(line);
      if (event) yield event;
    }
    const tail = sse.decode("");
    if (tail) yield tail;
  } finally {
    reader.releaseLock();
  }
}

export type { ServerSentEvent };
export { SseDecoder, LineDecoder, iterateSse };
