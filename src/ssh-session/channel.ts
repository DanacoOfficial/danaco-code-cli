// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: ssh-session/channel (sektor pracy przez SSH Danaco Code CLI).
// Odpowiedzialność: moduł prowadzi całą sesję na hoście. Uruchamia Code CLI na hoście w trybie usługi i przenosi
//   wiersze protokołu usługi (JSON w wierszach) przez kanał SSH w obie strony, a po zerwaniu połączenia łączy się
//   ponownie i wznawia tę samą sesję na hoście. Zakończenie sesji zatrzymuje proces na hoście. Klientem kanału
//   jest terminal albo aplikacja użytkownika, która nie wykonuje żadnej pracy sesji.
// Zależności: moduły ssh-session/connection, ssh-session/errors, ssh-session/prepare oraz service/cli-args.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { sessionFlagEnd } from "../service/cli-args.ts";
import { HostProcess } from "./connection.ts";
import { classifySshFailure, SshSessionError } from "./errors.ts";
import { ensureHostEngine, inspectHostEngine } from "./host-engine.ts";
import type { PreparedHost } from "./prepare.ts";
import { quoteShell } from "./connection.ts";

/** Interfejs opisuje opcje kanału sesji na hoście. */
interface ChannelOptions {
  readonly prepared: PreparedHost;
  readonly version: string;
  readonly arguments: readonly string[];
  readonly directory?: string | undefined;
  readonly reconnectAttempts?: number;
  readonly reconnectDelaysMs?: readonly number[];
  readonly endGraceMs?: number;
  readonly onNote?: ((line: string) => void) | undefined;
  readonly onStderr?: ((text: string) => void) | undefined;
  readonly engineDeps: Parameters<typeof ensureHostEngine>[2];
}

const REPLAYED_SUBTYPES: ReadonlySet<string> = new Set(["initialize", "set_permission_mode", "set_model", "set_max_thinking_tokens"]);
const DEFAULT_DELAYS_MS: readonly number[] = [1000, 2000, 4000, 8000, 15000];

/** Klasa udostępnia kolejkę wierszy z wielu wywołań `push` jako iterator asynchroniczny zamykany wywołaniem `close`. */
class RowQueue implements AsyncIterable<string> {
  readonly #items: string[] = [];
  #waiting: ((value: IteratorResult<string>) => void) | undefined;
  #closed = false;

  push(row: string): void {
    if (this.#closed) return;
    if (this.#waiting !== undefined) {
      const resolve = this.#waiting;
      this.#waiting = undefined;
      resolve({ value: row, done: false });
    } else this.#items.push(row);
  }

  close(): void {
    this.#closed = true;
    if (this.#waiting !== undefined) {
      const resolve = this.#waiting;
      this.#waiting = undefined;
      resolve({ value: undefined, done: true });
    }
  }

  [Symbol.asyncIterator](): AsyncIterator<string> {
    return {
      next: (): Promise<IteratorResult<string>> => {
        const item = this.#items.shift();
        if (item !== undefined) return Promise.resolve({ value: item, done: false });
        if (this.#closed) return Promise.resolve({ value: undefined, done: true });
        return new Promise((resolve) => {
          this.#waiting = resolve;
        });
      },
    };
  }
}

/**
 * Usuwa z listy argumentów flagi wyboru sesji, aby wznowienie po zerwaniu połączenia mogło wskazać sesję własną flagą.
 *
 * @param args Argumenty przekazywane Code CLI na hoście.
 * @returns Argumenty bez flag `--resume`, `--continue`, `--session-id`, `--fork-session` i pokrewnych.
 */
function withoutSessionFlags(args: readonly string[]): string[] {
  const kept: string[] = [];
  for (let index = 0; index < args.length; index++) {
    const end = sessionFlagEnd(args, index);
    if (end !== undefined) index = end;
    else kept.push(args[index] ?? "");
  }
  return kept;
}

/** Klasa prowadzi kanał sesji: przekazuje wiersze do Code CLI na hoście i z powrotem, łączy się ponownie i kończy sesję. */
class HostChannel {
  readonly rows = new RowQueue();
  readonly closed: Promise<number>;
  readonly #options: ChannelOptions;
  readonly #backlog: string[] = [];
  readonly #replay = new Map<string, string>();
  readonly #replaying = new Set<string>();
  readonly #pendingInbound = new Set<string>();
  readonly #pendingOutbound = new Set<string>();
  #process: HostProcess | undefined;
  #sessionId: string | undefined;
  #ending = false;
  #resolve: (code: number) => void = () => undefined;
  #started = false;
  #rowsSeen = false;
  #startFailure: SshSessionError | undefined;
  #markRow: () => void = () => undefined;
  readonly #firstRow: Promise<void>;

  constructor(options: ChannelOptions) {
    this.#options = options;
    this.#firstRow = new Promise<void>((resolve) => {
      this.#markRow = resolve;
    });
    this.closed = new Promise<number>((resolve) => {
      this.#resolve = resolve;
    });
  }

  #note(line: string): void {
    this.#options.onNote?.(line);
  }

  #system(state: string, extra: Record<string, unknown> = {}): void {
    const label = this.#options.prepared.spec.label;
    this.rows.push(
      JSON.stringify({ type: "system", subtype: "ssh_connection", state, host: label, uuid: crypto.randomUUID(), session_id: this.#sessionId ?? "", ...extra }),
    );
  }

  async #launch(resume: boolean): Promise<HostProcess> {
    const { prepared, directory } = this.#options;
    const forwarded = resume && this.#sessionId !== undefined
      ? [...withoutSessionFlags(this.#options.arguments), "--resume", this.#sessionId, "--reply-on-resume"]
      : [...this.#options.arguments];
    const script = `exec ${quoteShell(prepared.engine.path)} ${forwarded.map(quoteShell).join(" ")}`;
    return prepared.connection.spawn({
      script,
      env: prepared.environment.env,
      secretNames: Object.keys(prepared.environment.secrets),
      secrets: prepared.environment.secrets,
      ...(directory === undefined ? {} : { cwd: directory }),
    });
  }

  /**
   * Uruchamia kanał: Code CLI na hoście startuje w trybie usługi, a wiersze z jego wyjścia trafiają do kolejki `rows`.
   *
   * @throws SshSessionError, gdy pierwszy start procesu na hoście się nie powiedzie.
   */
  async start(): Promise<void> {
    if (this.#started) return;
    this.#started = true;
    const first = await this.#launch(false);
    this.#process = first;
    void this.#supervise(first);
    await Promise.race([this.#firstRow, this.closed]);
    if (this.#startFailure !== undefined) throw this.#startFailure;
    if (this.#rowsSeen) return;
    const code = await this.closed;
    if (code !== 0) {
      const label = this.#options.prepared.spec.label;
      throw new SshSessionError("ERR_SSH_REMOTE_START", label, `Code CLI na hoście „${label}” zakończył pracę przed rozpoczęciem sesji (kod ${code}). ${first.stderrTail().trim()}`.trim());
    }
  }

  #observeInbound(row: Record<string, unknown>): void {
    if (typeof row["session_id"] === "string" && row["session_id"] !== "" && this.#sessionId === undefined) this.#sessionId = row["session_id"];
    const type = row["type"];
    const id = typeof row["request_id"] === "string" ? row["request_id"] : undefined;
    if (type === "control_request" && id !== undefined) this.#pendingInbound.add(id);
    if (type === "control_response") {
      const response = row["response"] as Record<string, unknown> | undefined;
      const answered = typeof response?.["request_id"] === "string" ? response["request_id"] : undefined;
      if (answered !== undefined) this.#pendingOutbound.delete(answered);
    }
  }

  async #pump(process: HostProcess): Promise<void> {
    for await (const line of process.lines()) {
      if (!line.startsWith("{")) {
        this.#options.onStderr?.(`${line}\n`);
        continue;
      }
      let row: Record<string, unknown>;
      try {
        row = JSON.parse(line) as Record<string, unknown>;
      } catch {
        this.#options.onStderr?.(`${line}\n`);
        continue;
      }
      const response = row["response"] as Record<string, unknown> | undefined;
      const answered = row["type"] === "control_response" && typeof response?.["request_id"] === "string" ? response["request_id"] : undefined;
      if (answered !== undefined && this.#replaying.delete(answered)) continue;
      this.#observeInbound(row);
      this.#rowsSeen = true;
      this.#markRow();
      this.rows.push(line);
    }
  }

  async #supervise(first: HostProcess): Promise<void> {
    let process = first;
    for (;;) {
      await this.#flushBacklog(process);
      await this.#pump(process);
      const ended = await process.exited;
      const lost = ended.code === 255 || ended.signal !== null;
      if (this.#ending || !lost) {
        this.#finish(ended.code ?? 1);
        return;
      }
      if (!this.#rowsSeen) {
        this.#startFailure = classifySshFailure(process.stderrTail(), this.#options.prepared.spec.label, this.#options.prepared.connection.confirmationCommand().replace(/^ssh /, ""));
        this.#system("failed", { message: this.#startFailure.message, code: this.#startFailure.code });
        this.#finish(255);
        return;
      }
      const restored = await this.#reconnect(process.stderrTail());
      if (restored === undefined) return;
      process = restored;
      this.#process = process;
    }
  }

  #finish(code: number): void {
    this.rows.close();
    void this.#options.prepared.connection.close();
    this.#resolve(code);
  }

  async #flushBacklog(process: HostProcess): Promise<void> {
    for (const line of this.#replay.values()) {
      const row = JSON.parse(line) as Record<string, unknown>;
      const id = `replay-${crypto.randomUUID().slice(0, 8)}`;
      this.#replaying.add(id);
      await process.write(`${JSON.stringify({ ...row, request_id: id })}\n`);
    }
    const queued = this.#backlog.splice(0);
    for (const line of queued) await process.write(`${line}\n`);
  }

  #cancelPending(): void {
    for (const id of this.#pendingOutbound) {
      this.rows.push(
        JSON.stringify({ type: "control_response", response: { subtype: "error", request_id: id, error: "Połączenie SSH z hostem zostało przerwane.", error_code: "ERR_SSH_LOST" } }),
      );
    }
    this.#pendingOutbound.clear();
    for (const id of this.#pendingInbound) this.rows.push(JSON.stringify({ type: "control_cancel_request", request_id: id }));
    this.#pendingInbound.clear();
  }

  async #reconnect(stderr: string): Promise<HostProcess | undefined> {
    const { prepared } = this.#options;
    const delays = this.#options.reconnectDelaysMs ?? DEFAULT_DELAYS_MS;
    const attempts = this.#options.reconnectAttempts ?? 5;
    this.#system("lost", { message: "Połączenie SSH z hostem zostało przerwane." });
    this.#note(`Połączenie z hostem „${prepared.spec.label}” zostało przerwane; trwa ponowne łączenie.`);
    this.#cancelPending();
    let last: SshSessionError | undefined;
    for (let attempt = 1; attempt <= attempts; attempt++) {
      await Bun.sleep(delays[Math.min(attempt - 1, delays.length - 1)] ?? 1000);
      if (this.#ending) break;
      this.#system("reconnecting", { attempt });
      try {
        await prepared.connection.open();
        const { env, secrets } = prepared.environment;
        const state = await inspectHostEngine(prepared.connection, prepared.engine.path, this.#options.version, { env, secrets });
        if (state.state !== "ok") await ensureHostEngine(prepared.connection, prepared.info, this.#options.engineDeps, { env, secrets });
        const process = await this.#launch(true);
        this.#system("restored", { attempt });
        this.#note(`Połączono ponownie z hostem „${prepared.spec.label}”; sesja jest wznawiana.`);
        return process;
      } catch (error) {
        last = error instanceof SshSessionError ? error : classifySshFailure(String(error), prepared.spec.label, "");
        if (last.code === "ERR_SSH_KEY_REJECTED" || last.code === "ERR_SSH_HOST_KEY_UNTRUSTED") break;
      }
    }
    const message = last?.message ?? (stderr.trim() === "" ? "Nie udało się połączyć ponownie." : stderr.trim());
    this.#system("failed", { message, code: last?.code ?? "ERR_SSH_LOST" });
    this.#finish(1);
    return undefined;
  }

  /**
   * Wysyła wiersz protokołu do Code CLI na hoście. Wiersze wysłane w trakcie ponownego łączenia czekają w kolejce
   * i są dostarczane po wznowieniu sesji.
   *
   * @param line Wiersz JSON bez znaku nowej linii.
   */
  send(line: string): void {
    let row: Record<string, unknown> | undefined;
    try {
      row = JSON.parse(line) as Record<string, unknown>;
    } catch {
      row = undefined;
    }
    if (row?.["type"] === "control_request" && typeof row["request_id"] === "string") {
      const body = row["request"] as Record<string, unknown> | undefined;
      const subtype = typeof body?.["subtype"] === "string" ? body["subtype"] : "";
      this.#pendingOutbound.add(row["request_id"]);
      if (REPLAYED_SUBTYPES.has(subtype)) this.#replay.set(subtype, line);
    }
    if (row?.["type"] === "control_response") {
      const response = row["response"] as Record<string, unknown> | undefined;
      if (typeof response?.["request_id"] === "string") this.#pendingInbound.delete(response["request_id"]);
    }
    const process = this.#process;
    if (process === undefined || this.#ending) {
      this.#backlog.push(line);
      return;
    }
    void process.write(`${line}\n`);
  }

  /**
   * Kończy sesję: prosi Code CLI na hoście o przerwanie bieżącej tury i zakończenie sesji, zamyka wejście, a gdy proces
   * nie zakończy się w wyznaczonym czasie, przerywa połączenie, co zatrzymuje proces na hoście.
   *
   * @returns Kod wyjścia procesu na hoście.
   */
  async end(): Promise<number> {
    if (this.#ending) return this.closed;
    this.#ending = true;
    const process = this.#process;
    if (process !== undefined) {
      const id = `end-${crypto.randomUUID().slice(0, 8)}`;
      await process.write(`${JSON.stringify({ type: "control_request", request_id: `${id}-i`, request: { subtype: "interrupt" } })}\n`);
      await process.write(`${JSON.stringify({ type: "control_request", request_id: id, request: { subtype: "end_session" } })}\n`);
      await process.endInput();
      const grace = this.#options.endGraceMs ?? 5000;
      const settled = await Promise.race([this.closed, Bun.sleep(grace).then(() => undefined)]);
      if (settled === undefined) {
        process.kill();
        await this.#options.prepared.connection.close();
      }
    } else {
      this.#finish(0);
    }
    return this.closed;
  }
}

export { HostChannel, RowQueue, withoutSessionFlags };
export type { ChannelOptions };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
