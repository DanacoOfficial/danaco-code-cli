// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł dekodera zdarzeń serwera. Odpowiada za podział strumienia bajtów na wiersze z obsługą
// zakończeń LF, CR i CRLF rozdzielonych między fragmenty, zebranie pól event i data w zdarzenia,
// pomijanie komentarzy i pól nieznanych oraz zachowanie końca strumienia identyczne z pierwowzorem.

// --- Zdarzenie serwera ---
/**
 * Zdarzenie serwera: nazwa, dane połączone znakiem nowej linii i surowe wiersze (z komentarzami).
 */
interface ServerSentEvent {
  event: string | null;
  data: string;
  raw: string[];
}

/** Znak BOM odcinany z początku każdego wiersza. */
const BOM = 65279;

// --- Dekoder zdarzeń z wierszy ---
/**
 * Składa zdarzenia z kolejnych wierszy. Pusty wiersz zamyka zdarzenie tylko, gdy zebrano nazwę
 * albo dane; komentarz (wiersz od dwukropka) trafia tylko do `raw`; rozpoznawane są pola
 * `event` i `data`, po dwukropku usuwana jest jedna spacja; wiersz bez dwukropka to pole o pustej
 * wartości; ostatnia nazwa zdarzenia wygrywa.
 */
class SseDecoder {
  #event: string | null = null;
  #data: string[] = [];
  #raw: string[] = [];
  decode(input: string): ServerSentEvent | null {
    const line = input.charCodeAt(0) === BOM ? input.slice(1) : input;
    if (!line) {
      if (!this.#event && this.#data.length === 0) return null;
      const result: ServerSentEvent = { event: this.#event, data: this.#data.join("\n"), raw: this.#raw };
      this.#event = null;
      this.#data = [];
      this.#raw = [];
      return result;
    }
    this.#raw.push(line);
    if (line.indexOf(":") === 0) return null;
    const colon = line.indexOf(":");
    const field = colon === -1 ? line : line.slice(0, colon);
    let value = colon === -1 ? "" : line.slice(colon + 1);
    if (value.charCodeAt(0) === 32) value = value.slice(1);
    if (field === "event") this.#event = value;
    else if (field === "data") this.#data.push(value);
    return null;
  }
}

// --- Dekoder wierszy ze strumienia bajtów ---
/**
 * Dzieli strumień bajtów UTF-8 na wiersze. Zakończenia: LF, CR i CRLF; CR na końcu fragmentu jest
 * wstrzymywany do kolejnego fragmentu, aby nie rozdzielić CRLF. `flush` oddaje resztę bufora jako
 * ostatni wiersz.
 */
class LineDecoder {
  #buffer = "";
  #pendingCr = false;
  #decoder = new TextDecoder("utf-8", { ignoreBOM: true });
  decode(chunk: Uint8Array | ArrayBuffer | string | null | undefined): string[] {
    if (chunk === null || chunk === undefined) return [];
    const bytes = typeof chunk === "string" ? new TextEncoder().encode(chunk) : chunk instanceof ArrayBuffer ? new Uint8Array(chunk) : chunk;
    const text = this.#buffer + (this.#pendingCr ? "\r" : "") + this.#decoder.decode(bytes, { stream: true });
    this.#buffer = "";
    this.#pendingCr = false;
    const lines: string[] = [];
    let start = 0;
    for (let index = 0; index < text.length; index += 1) {
      const code = text.charCodeAt(index);
      if (code === 10) {
        lines.push(text.slice(start, index));
        start = index + 1;
      } else if (code === 13) {
        if (index + 1 === text.length) {
          this.#pendingCr = true;
          this.#buffer = text.slice(start, index);
          return lines;
        }
        lines.push(text.slice(start, index));
        if (text.charCodeAt(index + 1) === 10) index += 1;
        start = index + 1;
      }
    }
    this.#buffer = text.slice(start);
    return lines;
  }
  flush(): string[] {
    const tail = this.#buffer + this.#decoder.decode();
    const hadCr = this.#pendingCr;
    this.#buffer = "";
    this.#pendingCr = false;
    if (!tail && !hadCr) return [];
    return hadCr ? [tail, ""] : [tail];
  }
}

// --- Iteracja po zdarzeniach odpowiedzi ---
/** Komunikat błędu dla odpowiedzi bez ciała. */
const NO_BODY_MESSAGE = "Attempted to iterate over a response with no body";

/**
 * Iteruje po zdarzeniach strumienia bajtów. Na końcu strumienia resztka bufora jest dzielona po
 * zakończeniach wierszy i podawana dekoderowi; zdarzenie bez kończącego pustego wiersza jest
 * tracone, chyba że resztką był sam CR (wtedy pusty wiersz zamyka zdarzenie).
 */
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
  } finally {
    reader.releaseLock();
  }
}

/**
 * Iteruje po zdarzeniach odpowiedzi HTTP; odpowiedź bez ciała zgłasza błąd z dosłownym komunikatem.
 */
function sseFromResponse(response: Response, signal?: AbortSignal): AsyncGenerator<ServerSentEvent> {
  if (!response.body) throw new Error(NO_BODY_MESSAGE);
  return iterateSse(response.body, signal);
}

export type { ServerSentEvent };
export { SseDecoder, LineDecoder, iterateSse, sseFromResponse, NO_BODY_MESSAGE, BOM };
