// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: ssh-session/terminal (sektor pracy przez SSH Danaco Code CLI).
// Odpowiedzialność: moduł prowadzi sesję na hoście z terminala użytkownika. Czyta wiersze wpisane przez użytkownika,
//   wysyła je kanałem SSH do Code CLI na hoście jako wiadomości użytkownika, wyświetla odpowiedź modelu, wywołania
//   narzędzi i wyniki oraz pyta o zgodę na użycie narzędzi. Terminal nie wykonuje żadnej pracy sesji: rozmowa z
//   modelem, narzędzia, pliki i programy działają na hoście.
// Zależności: moduł ssh-session/channel.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import type { HostChannel } from "./channel.ts";

/** Interfejs opisuje wejście i wyjście terminala, które testy podmieniają. */
interface TerminalIo {
  prompt(question: string): Promise<string | undefined>;
  write(text: string): void;
  error(text: string): void;
  onInterrupt(handler: () => void): () => void;
  readonly color: boolean;
}

/** Interfejs opisuje opcje sesji terminala: nazwę hosta wyświetlaną w nagłówku i wersję Code CLI. */
interface TerminalOptions {
  readonly host: string;
  readonly version: string;
}

type Row = Record<string, unknown>;

const MAXIMUM_SUMMARY = 100;

/**
 * Skraca opis wejścia narzędzia do jednego wiersza: pierwsze pole tekstowe albo zapis JSON.
 *
 * @param input Wejście narzędzia.
 * @returns Opis nie dłuższy niż 100 znaków.
 */
function describeInput(input: unknown): string {
  const record = typeof input === "object" && input !== null ? (input as Record<string, unknown>) : {};
  const first = Object.values(record).find((value) => typeof value === "string");
  const text = typeof first === "string" ? first : JSON.stringify(input ?? {});
  const line = text.split("\n")[0] ?? "";
  return line.length > MAXIMUM_SUMMARY ? `${line.slice(0, MAXIMUM_SUMMARY)}…` : line;
}

/**
 * Wydobywa tekst z treści wyniku narzędzia.
 *
 * @param content Treść bloku wyniku: tekst albo lista bloków.
 * @returns Pierwszy niepusty wiersz tekstu, skrócony do 100 znaków.
 */
function firstLine(content: unknown): string {
  const text = typeof content === "string"
    ? content
    : Array.isArray(content)
      ? content.map((block) => (typeof (block as Row)["text"] === "string" ? String((block as Row)["text"]) : "")).join("\n")
      : "";
  const line = text.split("\n").find((part) => part.trim() !== "") ?? "";
  return line.length > MAXIMUM_SUMMARY ? `${line.slice(0, MAXIMUM_SUMMARY)}…` : line;
}

/** Klasa prowadzi wyświetlanie wierszy protokołu i obsługę zgód w jednej sesji terminala. */
class TerminalSession {
  readonly #channel: HostChannel;
  readonly #io: TerminalIo;
  readonly #options: TerminalOptions;
  #streamed = false;
  #atLineStart = true;
  #turn: (() => void) | undefined;
  #initialized: (() => void) | undefined;
  #sessionId = "";

  constructor(channel: HostChannel, io: TerminalIo, options: TerminalOptions) {
    this.#channel = channel;
    this.#io = io;
    this.#options = options;
  }

  #dim(text: string): string {
    return this.#io.color ? `\x1b[2m${text}\x1b[0m` : text;
  }

  #red(text: string): string {
    return this.#io.color ? `\x1b[31m${text}\x1b[0m` : text;
  }

  #print(text: string): void {
    if (text === "") return;
    this.#io.write(text);
    this.#atLineStart = text.endsWith("\n");
  }

  #line(text: string): void {
    if (!this.#atLineStart) this.#print("\n");
    this.#print(`${text}\n`);
  }

  #showStream(row: Row): void {
    const event = row["event"] as Row | undefined;
    const delta = event?.["delta"] as Row | undefined;
    if (event?.["type"] === "content_block_delta" && delta?.["type"] === "text_delta" && typeof delta["text"] === "string") {
      this.#streamed = true;
      this.#print(delta["text"]);
    }
  }

  #showAssistant(row: Row): void {
    const message = row["message"] as Row | undefined;
    const content = Array.isArray(message?.["content"]) ? (message["content"] as Row[]) : [];
    for (const block of content) {
      if (block["type"] === "text" && typeof block["text"] === "string" && !this.#streamed) this.#print(`${block["text"]}\n`);
      if (block["type"] === "tool_use") this.#line(this.#dim(`● ${String(block["name"])}(${describeInput(block["input"])})`));
    }
    this.#streamed = false;
  }

  #showToolResults(row: Row): void {
    const message = row["message"] as Row | undefined;
    const content = Array.isArray(message?.["content"]) ? (message["content"] as Row[]) : [];
    for (const block of content) {
      if (block["type"] !== "tool_result") continue;
      const text = `  ⎿ ${firstLine(block["content"])}`;
      this.#line(block["is_error"] === true ? this.#red(text) : this.#dim(text));
    }
  }

  #showResult(row: Row): void {
    const turns = typeof row["num_turns"] === "number" ? row["num_turns"] : 0;
    const cost = typeof row["total_cost_usd"] === "number" ? `, $${row["total_cost_usd"].toFixed(4)}` : "";
    if (row["is_error"] === true) {
      const errors = Array.isArray(row["errors"]) ? (row["errors"] as unknown[]).map(String).join("\n") : String(row["result"] ?? "");
      this.#line(this.#red(errors === "" ? "Tura zakończyła się błędem." : errors));
    }
    this.#line(this.#dim(`[${String(row["subtype"] ?? "result")}, ${turns} turn(s)${cost}]`));
  }

  #showConnection(row: Row): void {
    const state = String(row["state"]);
    if (state === "lost") this.#line(this.#red(`Połączenie z hostem „${this.#options.host}” zostało przerwane; trwa ponowne łączenie.`));
    else if (state === "restored") this.#line(this.#dim(`Połączono ponownie z hostem „${this.#options.host}”; sesja jest wznawiana.`));
    else if (state === "failed") this.#line(this.#red(String(row["message"] ?? "Nie udało się połączyć ponownie.")));
  }

  async #permission(row: Row): Promise<void> {
    const id = String(row["request_id"]);
    const body = (row["request"] ?? {}) as Row;
    const subtype = body["subtype"];
    const respond = (result: Row): void => {
      this.#channel.send(JSON.stringify({ type: "control_response", response: { subtype: "success", request_id: id, response: result } }));
    };
    if (subtype === "can_use_tool") {
      const target = typeof body["blocked_path"] === "string" ? ` on ${body["blocked_path"]}` : "";
      const why = typeof body["decision_reason"] === "string" && body["decision_reason"] !== "" ? ` (${body["decision_reason"]})` : "";
      const answer = await this.#io.prompt(`Allow ${String(body["tool_name"])}${target}${why}? [y/N] `);
      if (answer !== undefined && answer.trim().toLowerCase().startsWith("y")) respond({ behavior: "allow", updatedInput: body["input"] ?? {} });
      else respond({ behavior: "deny", message: "Declined by the operator." });
    } else if (subtype === "elicitation") respond({ action: "cancel" });
    else if (subtype === "hook_callback") respond({});
  }

  /**
   * Obsługuje jeden wiersz wyjścia Code CLI z hosta.
   *
   * @param line Wiersz JSON.
   */
  async handle(line: string): Promise<void> {
    let row: Row;
    try {
      row = JSON.parse(line) as Row;
    } catch {
      return;
    }
    const type = row["type"];
    if (typeof row["session_id"] === "string" && row["session_id"] !== "") this.#sessionId = row["session_id"];
    if (type === "system" && row["subtype"] === "init") {
      this.#print(`${this.#dim(`Danaco Code ${this.#options.version} · host ${this.#options.host} · ${String(row["model"] ?? "")} · ${Array.isArray(row["tools"]) ? row["tools"].length : 0} tools`)}\n`);
      this.#initialized?.();
      this.#initialized = undefined;
    } else if (type === "system" && row["subtype"] === "ssh_connection") this.#showConnection(row);
    else if (type === "stream_event") this.#showStream(row);
    else if (type === "assistant") this.#showAssistant(row);
    else if (type === "user") this.#showToolResults(row);
    else if (type === "result") {
      this.#showResult(row);
      this.#turn?.();
      this.#turn = undefined;
    } else if (type === "control_request") await this.#permission(row);
  }

  /**
   * Prowadzi sesję do polecenia `/exit`, końca wejścia albo zakończenia procesu na hoście.
   *
   * @returns Kod wyjścia sesji.
   */
  async run(): Promise<number> {
    const ready = new Promise<void>((resolve) => {
      this.#initialized = resolve;
    });
    const consumer = (async () => {
      for await (const line of this.#channel.rows) await this.handle(line);
    })();
    await Promise.race([ready, this.#channel.closed]);
    this.#print(`${this.#dim(`Sesja ${this.#sessionId}; wpisz wiadomość albo /exit, aby zakończyć.`)}\n`);
    for (;;) {
      const asked = await Promise.race([this.#io.prompt("\n> "), this.#channel.closed.then(() => undefined)]);
      if (asked === undefined) break;
      const text = asked.trim();
      if (text === "") continue;
      if (text === "/exit" || text === "/quit") break;
      const finished = new Promise<void>((resolve) => {
        this.#turn = resolve;
      });
      this.#channel.send(JSON.stringify({ type: "user", message: { role: "user", content: text }, parent_tool_use_id: null }));
      const release = this.#io.onInterrupt(() => {
        this.#channel.send(JSON.stringify({ type: "control_request", request_id: `interrupt-${crypto.randomUUID().slice(0, 8)}`, request: { subtype: "interrupt" } }));
      });
      await Promise.race([finished, this.#channel.closed]);
      release();
    }
    const code = await this.#channel.end();
    await consumer;
    return code;
  }
}

/**
 * Prowadzi sesję terminala nad kanałem do hosta.
 *
 * @param channel Uruchomiony kanał sesji na hoście.
 * @param io Wejście i wyjście terminala.
 * @param options Opcje sesji.
 * @returns Kod wyjścia sesji.
 */
async function runTerminalSession(channel: HostChannel, io: TerminalIo, options: TerminalOptions): Promise<number> {
  return new TerminalSession(channel, io, options).run();
}

export { runTerminalSession, TerminalSession, describeInput, firstLine };
export type { TerminalIo, TerminalOptions };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
