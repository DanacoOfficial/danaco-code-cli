// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: transport/local (sektor warstwy wykonania Danaco Code).
// Odpowiedzialność: moduł realizuje jednolitą abstrakcję wykonania pracy na hoście lokalnym —
//   uruchamia procesy za pomocą interfejsu `Bun.spawn` oraz wykonuje operacje plikowe na lokalnym
//   systemie plików. Wyjście procesów jest strumieniowane wierszami do nasłuchu, a limit czasu oraz
//   sygnał zewnętrzny przerywają proces bez naruszenia pozostałych operacji.
// Zależności: globalny interfejs `Bun.spawn`, moduł `node:fs/promises` dla operacji plikowych oraz
//   definicje typów i błędów warstwy wykonania (transport/transport).
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { access, mkdir, readdir, readFile, realpath, rm, stat, writeFile } from "node:fs/promises";
import { TransportError } from "./transport.ts";
import type {
  ExecutionTransport,
  FileStat,
  MkdirOptions,
  OutputStream,
  RemoveOptions,
  SpawnOutcome,
  SpawnRequest,
  TransportFs,
} from "./transport.ts";
import type { Stats } from "node:fs";
import type { LocalTargetDescriptor } from "../config/targets.ts";

/** Opis lokalnego celu wykonania. */
const LOCAL_DESCRIPTOR: LocalTargetDescriptor = { kind: "local" };

/**
 * Buduje spójny sygnał przerwania z opcjonalnego limitu czasu oraz opcjonalnego sygnału zewnętrznego.
 *
 * @param timeoutMs Limit czasu w milisekundach albo wartość `undefined`.
 * @param external Sygnał zewnętrzny albo wartość `undefined`.
 * @returns Para zawierająca złączony sygnał oraz sygnał limitu czasu; obie składowe mogą być
 *   nieokreślone, gdy nie zażądano żadnego ograniczenia.
 */
function combineSignals(
  timeoutMs: number | undefined,
  external: AbortSignal | undefined,
): { signal: AbortSignal | undefined; timeout: AbortSignal | undefined } {
  const parts: AbortSignal[] = [];
  let timeout: AbortSignal | undefined;
  if (timeoutMs !== undefined) {
    timeout = AbortSignal.timeout(timeoutMs);
    parts.push(timeout);
  }
  if (external !== undefined) parts.push(external);
  if (parts.length === 0) return { signal: undefined, timeout };
  if (parts.length === 1) return { signal: parts[0], timeout };
  return { signal: AbortSignal.any(parts), timeout };
}

/**
 * Pomija zmienne środowiskowe o wartości `undefined`, zwracając mapę akceptowaną przez `Bun.spawn`.
 *
 * @param env Mapa zmiennych środowiskowych albo wartość `undefined`.
 * @returns Mapa zmiennych o ustalonych wartościach albo wartość `undefined`, gdy wejście pominięto.
 */
function cleanEnv(env: Record<string, string | undefined> | undefined): Record<string, string> | undefined {
  if (env === undefined) return undefined;
  const result: Record<string, string> = {};
  for (const [key, value] of Object.entries(env)) if (value !== undefined) result[key] = value;
  return result;
}

/**
 * Odczytuje strumień wyjścia procesu, dzieli go na wiersze i przekazuje do nasłuchu, gromadząc pełną
 * treść strumienia.
 *
 * @param stream Strumień bajtów wyjścia procesu.
 * @param which Identyfikator strumienia używany w wywołaniach nasłuchu wierszy.
 * @param onLine Nasłuch wierszy albo wartość `undefined`.
 * @param chunks Bufor gromadzący dekodowane fragmenty wyjścia.
 */
async function drainStream(
  stream: ReadableStream<Uint8Array>,
  which: OutputStream,
  onLine: ((stream: OutputStream, line: string) => void) | undefined,
  chunks: string[],
): Promise<void> {
  const reader = stream.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      const text = decoder.decode(value, { stream: true });
      chunks.push(text);
      if (onLine !== undefined) {
        buffer += text;
        let index = buffer.indexOf("\n");
        while (index >= 0) {
          onLine(which, buffer.slice(0, index));
          buffer = buffer.slice(index + 1);
          index = buffer.indexOf("\n");
        }
      }
    }
  } finally {
    reader.releaseLock();
  }
  const tail = decoder.decode();
  if (tail.length > 0) chunks.push(tail);
  if (onLine !== undefined) {
    buffer += tail;
    if (buffer.length > 0) onLine(which, buffer);
  }
}

function mapStat(path: string, info: Stats): FileStat {
  return {
    path,
    size: info.size,
    isDirectory: info.isDirectory(),
    isFile: info.isFile(),
    mode: info.mode & 0o7777,
    modifiedMs: info.mtimeMs,
  };
}

/**
 * Operacje plikowe hosta lokalnego oparte na module `node:fs/promises`.
 */
const localFs: TransportFs = {
  async readFile(path: string): Promise<string> {
    try {
      return await readFile(path, "utf8");
    } catch (cause) {
      throw new TransportError("ERR_TRANSPORT_FS_READ", "odczyt pliku lokalnego nie powiódł się: " + path, { cause });
    }
  },
  async writeFile(path: string, content: string): Promise<void> {
    try {
      await writeFile(path, content, "utf8");
    } catch (cause) {
      throw new TransportError("ERR_TRANSPORT_FS_WRITE", "zapis pliku lokalnego nie powiódł się: " + path, { cause });
    }
  },
  async stat(path: string): Promise<FileStat> {
    try {
      return mapStat(path, await stat(path));
    } catch (cause) {
      throw new TransportError("ERR_TRANSPORT_FS_STAT", "odczyt metadanych lokalnych nie powiódł się: " + path, { cause });
    }
  },
  async list(path: string): Promise<string[]> {
    try {
      return await readdir(path);
    } catch (cause) {
      throw new TransportError("ERR_TRANSPORT_FS_LIST", "odczyt katalogu lokalnego nie powiódł się: " + path, { cause });
    }
  },
  async remove(path: string, options?: RemoveOptions): Promise<void> {
    try {
      await rm(path, { recursive: options?.recursive ?? false, force: true });
    } catch (cause) {
      throw new TransportError("ERR_TRANSPORT_FS_REMOVE", "usunięcie wpisu lokalnego nie powiodło się: " + path, { cause });
    }
  },
  async mkdir(path: string, options?: MkdirOptions): Promise<void> {
    try {
      await mkdir(path, { recursive: options?.recursive ?? false });
    } catch (cause) {
      throw new TransportError("ERR_TRANSPORT_FS_MKDIR", "utworzenie katalogu lokalnego nie powiodło się: " + path, { cause });
    }
  },
  async exists(path: string): Promise<boolean> {
    try {
      await access(path);
      return true;
    } catch {
      return false;
    }
  },
  async realpath(path: string): Promise<string> {
    try {
      return await realpath(path);
    } catch (cause) {
      throw new TransportError("ERR_TRANSPORT_FS_REALPATH", "rozwiązanie ścieżki lokalnej nie powiodło się: " + path, { cause });
    }
  },
};

/**
 * Transport wykonania pracy na hoście lokalnym. Uruchamia procesy przez `Bun.spawn` i wykonuje
 * operacje plikowe na lokalnym systemie plików.
 */
class LocalTransport implements ExecutionTransport {
  readonly kind = "local" as const;
  readonly descriptor: LocalTargetDescriptor = LOCAL_DESCRIPTOR;
  readonly fs: TransportFs = localFs;

  /**
   * Uruchamia proces na hoście lokalnym i zwraca jego wynik po zakończeniu.
   *
   * @param request Żądanie uruchomienia procesu.
   * @returns Wynik wykonania procesu z pełnym wyjściem oraz informacją o przekroczeniu limitu czasu.
   * @throws TransportError, gdy lista argumentów jest pusta albo proces nie może zostać uruchomiony.
   */
  async spawn(request: SpawnRequest): Promise<SpawnOutcome> {
    const program = request.argv[0];
    if (program === undefined)
      throw new TransportError("ERR_TRANSPORT_EMPTY_ARGV", "żądanie uruchomienia procesu nie zawiera programu");
    const started = Date.now();
    const { signal, timeout } = combineSignals(request.timeoutMs, request.signal);
    const env = cleanEnv(request.env);
    let child: ReturnType<typeof Bun.spawn>;
    try {
      child = Bun.spawn({
        cmd: request.argv,
        stdout: "pipe",
        stderr: "pipe",
        stdin: request.stdin === undefined ? "ignore" : new TextEncoder().encode(request.stdin),
        ...(signal !== undefined ? { signal } : {}),
        ...(env !== undefined ? { env } : {}),
        ...(request.cwd !== undefined ? { cwd: request.cwd } : {}),
      });
    } catch (cause) {
      throw new TransportError("ERR_TRANSPORT_SPAWN", "uruchomienie procesu lokalnego nie powiodło się: " + program, { cause });
    }
    const stdoutChunks: string[] = [];
    const stderrChunks: string[] = [];
    const [, , exitCode] = await Promise.all([
      drainStream(child.stdout as ReadableStream<Uint8Array>, "stdout", request.onLine, stdoutChunks),
      drainStream(child.stderr as ReadableStream<Uint8Array>, "stderr", request.onLine, stderrChunks),
      child.exited,
    ]);
    return {
      exitCode: typeof exitCode === "number" ? exitCode : null,
      signal: typeof child.signalCode === "string" ? child.signalCode : null,
      timedOut: timeout?.aborted === true,
      stdout: stdoutChunks.join(""),
      stderr: stderrChunks.join(""),
      durationMs: Date.now() - started,
    };
  }

  /**
   * Transport lokalny nie utrzymuje zasobów trwałych; metoda kończy się bez efektu.
   */
  async close(): Promise<void> {
    return;
  }
}

export { LocalTransport, localFs, LOCAL_DESCRIPTOR };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
