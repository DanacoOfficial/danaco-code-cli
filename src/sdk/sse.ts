// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł: sse (sektor SDK Danaco Code).
// Odpowiedzialność: moduł dekoduje strumień zdarzeń serwera (SSE), dzieląc strumień bajtów na
//   wiersze z obsługą zakończeń LF, CR oraz CRLF, także na granicy fragmentów, i składa zdarzenia
//   z pól event oraz data.
// Zależności: brak zależności modułowych; moduł operuje wyłącznie na typach standardowych.

/** Zdarzenie strumienia zdarzeń serwera: nazwa, dane oraz surowe wiersze. */
interface ServerSentEvent {
  event: string | null;
  data: string;
  raw: string[];
}

/** Kod znaku znacznika kolejności bajtów usuwanego z początku strumienia. */
const BOM = 65279;

/** Składa zdarzenia z wierszy: pusty wiersz zamyka zdarzenie, komentarze trafiają tylko do `raw`. */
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

/** Dzieli strumień UTF-8 na wiersze; CR na końcu fragmentu jest wstrzymywany, aby nie rozdzielić CRLF. */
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

/** Komunikat błędu zgłaszanego przy iteracji odpowiedzi bez treści. */
const NO_BODY_MESSAGE = "Attempted to iterate over a response with no body";

/** Iteruje po zdarzeniach strumienia; zdarzenie bez kończącego pustego wiersza jest tracone, z wyjątkiem sytuacji, gdy resztką pozostał sam znak CR. */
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

/** Zwraca iterator zdarzeń odpowiedzi; zgłasza błąd, gdy odpowiedź nie ma treści. */
function sseFromResponse(response: Response, signal?: AbortSignal): AsyncGenerator<ServerSentEvent> {
  if (!response.body) throw new Error(NO_BODY_MESSAGE);
  return iterateSse(response.body, signal);
}

export type { ServerSentEvent };
export { SseDecoder, LineDecoder, iterateSse, sseFromResponse, NO_BODY_MESSAGE, BOM };

// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe produktu Danaco Code udostępniane na warunkach licencji własnościowej;
// redystrybucja oraz modyfikacja bez pisemnej zgody podmiotu uprawnionego są zabronione.
// Wsparcie: support@danaco-group.pl.
// Koniec pliku.
