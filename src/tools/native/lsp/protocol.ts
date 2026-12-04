// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: lsp/protocol (sektor narzędzi natywnych Danaco Code).
// Odpowiedzialność: moduł obsługuje warstwę transportową protokołu JSON-RPC serwera języka: koduje
//   komunikaty w ramki z nagłówkiem Content-Length, składa ramki z dowolnie pociętego strumienia
//   bajtów oraz uruchamia serwer języka jako proces usługowy rdzenia z własnym kanałem wejścia i
//   wyjścia i własnym katalogiem tymczasowym usuwanym po zakończeniu procesu.
// Zależności: funkcje skrótu, systemu plików, katalogu tymczasowego i ścieżek środowiska wykonawczego
//   oraz typ błędu narzędzia i typy procesów usługowych z sektora rdzenia.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { createHash } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { ToolError } from "../core/index.ts";
import type { ServiceProcess, ServiceProcesses } from "../core/index.ts";

/** Komunikat JSON-RPC protokołu serwera języka. */
interface RpcMessage {
  jsonrpc?: string;
  id?: number | string | null;
  method?: string;
  params?: unknown;
  result?: unknown;
  error?: { code?: number; message?: string };
}

/** Dwukierunkowy kanał bajtowy do serwera języka; w testach zastępowany serwerem w pamięci. */
interface Transport {
  pid: number;
  write(data: Uint8Array): void;
  onData(listener: (chunk: Uint8Array) => void): void;
  /** Odbiorca końca kanału; `detail` to ostatni wiersz wyjścia błędów serwera, gdy jest znany. */
  onExit(listener: (detail?: string) => void): void;
  kill(): void;
}

/** Dostęp do procesów usługowych rdzenia przekazywany przy uruchomieniu serwera. */
interface LaunchHost {
  processes: ServiceProcesses;
  /** Zatrzymanie procesu po tylu ms bez wejścia i wyjścia. */
  idleMs: number;
}

/** Funkcja uruchamiająca proces serwera języka dla podanych argumentów, katalogu i środowiska oraz zwracająca jego transport. */
type Launcher = (argv: readonly string[], cwd: string, env: Record<string, string>, host: LaunchHost) => Transport;

const HEADER_END = new Uint8Array([13, 10, 13, 10]);
const MESSAGE_BYTES_MAX = 64 * 1024 * 1024;

/**
 * Koduje komunikat protokołu JSON-RPC w ramkę gotową do wysłania do serwera języka. Ramka składa się
 * z nagłówka `Content-Length` zakończonego podwójnym znakiem końca wiersza oraz ciała w postaci
 * tekstu JSON zakodowanego w UTF-8.
 *
 * @param message Komunikat protokołu JSON-RPC do zakodowania.
 * @returns Ramka bajtowa złożona z nagłówka długości i ciała komunikatu.
 */
function encodeMessage(message: RpcMessage): Uint8Array {
  const body = new TextEncoder().encode(JSON.stringify(message));
  const head = new TextEncoder().encode("Content-Length: " + String(body.length) + "\r\n\r\n");
  const frame = new Uint8Array(head.length + body.length);
  frame.set(head, 0);
  frame.set(body, head.length);
  return frame;
}

function indexOfBytes(buffer: Uint8Array, needle: Uint8Array): number {
  outer: for (let index = 0; index <= buffer.length - needle.length; index += 1) {
    for (let offset = 0; offset < needle.length; offset += 1) if (buffer[index + offset] !== needle[offset]) continue outer;
    return index;
  }
  return -1;
}

/** Składa ramki `Content-Length` z dowolnie pociętego strumienia bajtów. */
class MessageDecoder {
  #buffer: Uint8Array = new Uint8Array(0);

  push(chunk: Uint8Array): RpcMessage[] {
    const joined = new Uint8Array(this.#buffer.length + chunk.length);
    joined.set(this.#buffer, 0);
    joined.set(chunk, this.#buffer.length);
    this.#buffer = joined;
    const messages: RpcMessage[] = [];
    for (;;) {
      const message = this.#next();
      if (message === undefined) return messages;
      if (message !== null) messages.push(message);
    }
  }

  /** Zwraca komunikat, `null` dla ramki odrzuconej albo `undefined`, gdy bufor nie zawiera pełnej ramki. */
  #next(): RpcMessage | null | undefined {
    const headerEnd = indexOfBytes(this.#buffer, HEADER_END);
    if (headerEnd < 0) return undefined;
    const header = new TextDecoder().decode(this.#buffer.subarray(0, headerEnd));
    const length = Number(/content-length:\s*(\d+)/i.exec(header)?.[1] ?? Number.NaN);
    const bodyStart = headerEnd + HEADER_END.length;
    if (!Number.isFinite(length) || length > MESSAGE_BYTES_MAX) {
      this.#buffer = this.#buffer.subarray(bodyStart);
      return null;
    }
    if (this.#buffer.length < bodyStart + length) return undefined;
    const body = new TextDecoder().decode(this.#buffer.subarray(bodyStart, bodyStart + length));
    this.#buffer = this.#buffer.subarray(bodyStart + length);
    try {
      const parsed: unknown = JSON.parse(body);
      return typeof parsed === "object" && parsed !== null ? (parsed as RpcMessage) : null;
    } catch {
      return null;
    }
  }
}

const SERVICE_NAMES_MAX = 64;

/** Nazwa procesu usługowego serwera: program i skrót korzenia projektu; zajęta nazwa dostaje kolejny numer. */
function serviceName(processes: ServiceProcesses, program: string, root: string): string {
  const base = "lsp-" + basename(program).replace(/[^A-Za-z0-9._-]/g, "_").slice(0, 40) + "-" + createHash("sha1").update(root).digest("hex").slice(0, 8);
  for (let attempt = 1; attempt <= SERVICE_NAMES_MAX; attempt += 1) {
    const name = attempt === 1 ? base : base + "-" + String(attempt);
    if (processes.get(name) === undefined) return name;
  }
  throw new ToolError("lsp_unavailable", "Zbyt wiele procesów serwera języka " + basename(program) + " dla korzenia " + root + ".");
}

function removeScratch(path: string | undefined): void {
  if (path === undefined) return;
  try {
    rmSync(path, { recursive: true, force: true });
  } catch {
    return;
  }
}

/**
 * Zakłada katalog roboczy w `TMPDIR` sesji, a gdy ten nie istnieje albo nie przyjmuje zapisu, w katalogu tymczasowym systemu.
 * Gdy żaden się nie nadaje, serwer startuje z odziedziczonym `TMPDIR`: brak sprzątania nie może odebrać agentowi serwera języka.
 */
function createScratch(env: Record<string, string>): string | undefined {
  const roots = [env["TMPDIR"] ?? "", tmpdir()].filter((root, index, all) => root !== "" && all.indexOf(root) === index);
  for (const root of roots) {
    try {
      return mkdtempSync(join(root, "danaco-lsp-"));
    } catch {
      continue;
    }
  }
  return undefined;
}

/**
 * Uruchamia serwer języka jako proces usługowy rdzenia; standardowe wejście i wyjście są kanałem, wyjście błędów trafia do pliku sesji.
 * Proces dostaje własny `TMPDIR` usuwany po jego zakończeniu: serwery zatrzymane sygnałem, a typescript-language-server także po zwykłym
 * końcu, zostawiają w katalogu tymczasowym swoje katalogi robocze.
 */
const processLauncher: Launcher = (argv, cwd, env, host) => {
  const name = serviceName(host.processes, argv[0] ?? "", cwd);
  const scratch = createScratch(env);
  let running: ServiceProcess;
  try {
    running = host.processes.start({ name, argv: [...argv], cwd, env: scratch === undefined ? {} : { TMPDIR: scratch }, capture: "stderr", idleMs: host.idleMs });
  } catch (error) {
    removeScratch(scratch);
    throw error;
  }
  const dataListeners: Array<(chunk: Uint8Array) => void> = [];
  const exitListeners: Array<(detail?: string) => void> = [];
  let lastError = "";
  running.subscribe({
    data: (stream, chunk) => {
      if (stream === "stdout") for (const listener of dataListeners) listener(chunk);
    },
    line: (stream, line) => {
      if (stream === "stderr" && line.trim() !== "") lastError = line.trim();
    },
    exit: () => {
      removeScratch(scratch);
      for (const listener of exitListeners) listener(lastError === "" ? undefined : lastError);
    },
  });
  return {
    pid: running.pid,
    write: (data) => {
      running.write(data);
    },
    onData: (listener) => {
      dataListeners.push(listener);
    },
    onExit: (listener) => {
      exitListeners.push(listener);
    },
    kill: () => {
      running.stop("zamknięcie serwera języka");
    },
  };
};

export { encodeMessage, MessageDecoder, processLauncher, serviceName };
export type { RpcMessage, Transport, Launcher, LaunchHost };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
