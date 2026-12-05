// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           apps/desktop/src/code-cli-client.ts
// Responsibility:   Klient Code CLI aplikacji desktop: uruchamia proces Code CLI, uzgadnia połączenie komunikatami z kontraktu (żądanie initialize, komunikat gotowości, odpowiedź), wysyła i odbiera komunikaty NDJSON oraz zamyka proces.
// Dependencies:     node:child_process; pakiet protocol (kontrakt contracts/schemas/desktop-code-cli.schema.json).
// Author:           Danaco Official
// Version:          1.1.0
// License:          see the LICENSE file or https://www.danaco-group.pl

import { spawn } from "node:child_process";
import type { ChildProcessWithoutNullStreams } from "node:child_process";
import {
  classifyMessage,
  isMessage,
  isSupportedCodeCliProtocol,
  serializeMessage,
  validateMessage,
} from "@danaco-code-cli/protocol/index.ts";
import type { ContractMessage, SessionReady, InitializeResponse, MessageByKind, MessageKind } from "@danaco-code-cli/protocol/index.ts";

/** To kod błędu połączenia z Code CLI. */
type EngineErrorCode = "spawn_failed" | "timeout" | "exited" | "invalid_message" | "incompatible_protocol" | "rejected" | "not_connected";

/** To błąd połączenia z Code CLI z kodem i opisem po polsku. */
class EngineConnectionError extends Error {
  readonly code: EngineErrorCode;

  constructor(code: EngineErrorCode, message: string) {
    super(message);
    this.name = "EngineConnectionError";
    this.code = code;
  }
}

/** Opcje uruchomienia Code CLI; wszystkie wartości podaje wywołujący (konfiguracja leży w module config). */
interface EngineClientOptions {
  /** To program Code CLI (nazwa z PATH albo ścieżka). */
  command: string;
  /** To argumenty programu: flagi trybu usługi `stream-json`. */
  args: readonly string[];
  /** To środowisko procesu Code CLI. */
  env: Record<string, string>;
  /** To katalog roboczy procesu Code CLI. */
  cwd?: string;
  /** To limit czasu uzgodnienia w milisekundach. */
  handshakeTimeoutMs: number;
  /** Limit czasu zamknięcia procesu w milisekundach; po nim proces jest zatrzymywany sygnałem. */
  stopTimeoutMs: number;
}

/** To zdarzenie odebrane z Code CLI: komunikat kontraktu albo wiersz spoza kontraktu (szerszy protokół Code CLI). */
type EngineEvent = { kind: MessageKind; message: ContractMessage } | { kind: "other"; value: unknown };

/** To wynik udanego uzgodnienia. */
interface Handshake {
  ready: SessionReady;
  initialized: InitializeResponse;
}

/** To odbiornik zdarzeń Code CLI. */
type EngineListener = (event: EngineEvent) => void;

/** To liczba ostatnich znaków wyjścia błędów procesu dołączanych do opisu błędu. */
const STDERR_TAIL_CHARS = 500;

/** To prefiks identyfikatora żądania uzgodnienia. */
const HANDSHAKE_ID_PREFIX = "handshake-";

/**
 * To klient jednego procesu Code CLI. Tworzy go `EngineClient.connect`, które kończy się dopiero po poprawnym uzgodnieniu zgodnym z kontraktem.
 */
class EngineClient {
  readonly handshake: Handshake;
  readonly #child: ChildProcessWithoutNullStreams;
  readonly #listeners = new Set<EngineListener>();
  readonly #backlog: EngineEvent[] = [];
  readonly #exited: Promise<number | null>;
  readonly #stopTimeoutMs: number;
  #open = true;

  private constructor(child: ChildProcessWithoutNullStreams, handshake: Handshake, exited: Promise<number | null>, stopTimeoutMs: number) {
    this.#child = child;
    this.handshake = handshake;
    this.#exited = exited;
    this.#stopTimeoutMs = stopTimeoutMs;
    void exited.then(() => {
      this.#open = false;
    });
  }

  /**
   * Uruchamia Code CLI i uzgadnia połączenie: wysyła `initialize_request`, czeka na `session_ready` i `initialize_response` zgodne z kontraktem.
   *
   * @param options Opcje uruchomienia.
   * @returns Połączony klient z wynikiem uzgodnienia.
   * @throws EngineConnectionError Gdy proces nie wystartuje, nie zdąży odpowiedzieć, zakończy się, odeśle komunikat niezgodny z kontraktem, zgłosi nieobsługiwaną wersję protokołu albo odrzuci żądanie.
   */
  static async connect(options: EngineClientOptions): Promise<EngineClient> {
    const child = spawn(options.command, [...options.args], {
      cwd: options.cwd,
      env: options.env,
      stdio: ["pipe", "pipe", "pipe"],
    }) as ChildProcessWithoutNullStreams;
    let stderrTail = "";
    child.stderr.setEncoding("utf8");
    child.stderr.on("data", (chunk: string) => {
      stderrTail = (stderrTail + chunk).slice(-STDERR_TAIL_CHARS);
    });
    const exited = new Promise<number | null>((resolve) => {
      child.once("close", (code) => resolve(code));
      child.once("error", () => resolve(null));
    });
    const requestId = `${HANDSHAKE_ID_PREFIX}${Date.now().toString(36)}`;
    const lineHandler: { current: (line: string) => void } = { current: () => undefined };
    const pending: string[] = [];
    let buffer = "";
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (chunk: string) => {
      buffer += chunk;
      let newline = buffer.indexOf("\n");
      while (newline >= 0) {
        const line = buffer.slice(0, newline);
        buffer = buffer.slice(newline + 1);
        lineHandler.current(line);
        newline = buffer.indexOf("\n");
      }
    });
    const handshake = await new Promise<Handshake>((resolve, reject) => {
      let ready: SessionReady | undefined;
      let initialized: InitializeResponse | undefined;
      let settled = false;
      const finish = (failure: EngineConnectionError | undefined, value?: Handshake): void => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        if (failure !== undefined) {
          child.kill("SIGKILL");
          reject(failure);
        } else {
          resolve(value as Handshake);
        }
      };
      const timer = setTimeout(
        () => finish(new EngineConnectionError("timeout", `Code CLI nie zakończył uzgodnienia w ${options.handshakeTimeoutMs} ms.${tail(stderrTail)}`)),
        options.handshakeTimeoutMs,
      );
      const onLine = (line: string): void => {
        if (settled) {
          pending.push(line);
          return;
        }
        if (line.trim() === "") return;
        let value: unknown;
        try {
          value = JSON.parse(line);
        } catch {
          finish(new EngineConnectionError("invalid_message", "Code CLI wysłał wiersz, który nie jest poprawnym JSON."));
          return;
        }
        const row = value as { type?: unknown; subtype?: unknown; response?: { request_id?: unknown; subtype?: unknown } };
        if (row.type === "system" && row.subtype === "init") {
          const result = validateMessage("session_ready", value);
          if (!result.valid) {
            finish(new EngineConnectionError("invalid_message", `Komunikat gotowości niezgodny z kontraktem: ${result.errors.join("; ")}`));
            return;
          }
          const candidate = value as SessionReady;
          if (!isSupportedCodeCliProtocol(candidate.protocol_version)) {
            finish(new EngineConnectionError("incompatible_protocol", `Code CLI zgłasza protokół ${candidate.protocol_version}, który nie jest obsługiwany.`));
            return;
          }
          ready = candidate;
        } else if (row.type === "control_response" && row.response?.request_id === requestId) {
          if (isMessage("error_response", value)) {
            finish(new EngineConnectionError("rejected", `Code CLI odrzucił uzgodnienie: ${value.response.error}`));
            return;
          }
          const result = validateMessage("initialize_response", value);
          if (!result.valid) {
            finish(new EngineConnectionError("invalid_message", `Odpowiedź uzgodnienia niezgodna z kontraktem: ${result.errors.join("; ")}`));
            return;
          }
          initialized = value as InitializeResponse;
        }
        if (ready !== undefined && initialized !== undefined) finish(undefined, { ready, initialized });
      };
      lineHandler.current = onLine;
      child.once("error", (failure: Error) => finish(new EngineConnectionError("spawn_failed", `Nie udało się uruchomić Code CLI: ${failure.message}`)));
      void exited.then((code) => finish(new EngineConnectionError("exited", `Code CLI zakończył pracę przed uzgodnieniem (kod ${code}).${tail(stderrTail)}`)));
      child.stdin.on("error", () => undefined);
      try {
        child.stdin.write(serializeMessage("initialize_request", { type: "control_request", request_id: requestId, request: { subtype: "initialize" } }));
      } catch (failure) {
        finish(new EngineConnectionError("spawn_failed", `Nie udało się wysłać żądania uzgodnienia: ${String(failure)}`));
      }
    });
    const client = new EngineClient(child, handshake, exited, options.stopTimeoutMs);
    lineHandler.current = (line) => client.#dispatch(line);
    for (const line of pending) client.#dispatch(line);
    return client;
  }

  /**
   * Rejestruje odbiornik zdarzeń Code CLI.
   *
   * @param listener Funkcja wywoływana dla każdego wiersza wyjścia Code CLI po uzgodnieniu; zdarzenia odebrane, zanim pojawił się pierwszy odbiornik, trafiają do niego od razu.
   * @returns Funkcja wyrejestrowująca odbiornik.
   */
  onEvent(listener: EngineListener): () => void {
    this.#listeners.add(listener);
    for (const event of this.#backlog.splice(0)) listener(event);
    return () => this.#listeners.delete(listener);
  }

  /**
   * Wysyła komunikat kontraktu do Code CLI po sprawdzeniu zgodności z kontraktem.
   *
   * @param kind Rodzaj komunikatu.
   * @param message Komunikat.
   * @throws EngineConnectionError Gdy połączenie jest zamknięte.
   * @throws Error Gdy komunikat nie jest zgodny z kontraktem.
   */
  send<K extends MessageKind>(kind: K, message: MessageByKind[K]): void {
    if (!this.#open) throw new EngineConnectionError("not_connected", "Połączenie z Code CLI jest zamknięte.");
    this.#child.stdin.write(serializeMessage(kind, message));
  }

  /**
   * Zamyka połączenie: kończy wejście Code CLI i czeka na zakończenie procesu, a po limicie czasu zatrzymuje go sygnałem.
   *
   * @returns Kod zakończenia procesu albo `null`, gdy proces zakończył się sygnałem.
   */
  async stop(): Promise<number | null> {
    if (this.#open) {
      this.#open = false;
      this.#child.stdin.end();
      const timer = setTimeout(() => this.#child.kill("SIGTERM"), this.#stopTimeoutMs);
      const code = await this.#exited;
      clearTimeout(timer);
      return code;
    }
    return this.#exited;
  }

  /**
   * Przekazuje wiersz wyjścia odbiornikom jako zdarzenie.
   *
   * @param line Wiersz tekstu.
   */
  #dispatch(line: string): void {
    if (line.trim() === "") return;
    let value: unknown;
    try {
      value = JSON.parse(line);
    } catch {
      return;
    }
    const kind = classifyMessage(value);
    const event: EngineEvent = kind === undefined ? { kind: "other", value } : { kind, message: value as ContractMessage };
    if (this.#listeners.size === 0) {
      this.#backlog.push(event);
      return;
    }
    for (const listener of this.#listeners) listener(event);
  }
}

/**
 * Składa dopisek z końcem wyjścia błędów procesu do opisu błędu.
 *
 * @param stderr Koniec wyjścia błędów.
 * @returns Dopisek albo pusty tekst.
 */
function tail(stderr: string): string {
  const text = stderr.trim();
  return text === "" ? "" : ` Wyjście błędów: ${text}`;
}

export { EngineClient, EngineConnectionError };
export type { EngineClientOptions, EngineErrorCode, EngineEvent, EngineListener, Handshake };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
