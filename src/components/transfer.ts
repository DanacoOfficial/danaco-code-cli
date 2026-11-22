// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł: components/transfer.
// Odpowiedzialność: pobiera archiwum paczki komponentów z punktu dystrybucji do pliku na dysku. Pobieranie jest
//   strumieniowe, wznawia przerwany transfer od liczby bajtów zapisanych w pliku częściowym, ponawia nieudane próby
//   z narastającym odstępem i zgłasza postęp. Po zakończeniu transferu moduł sprawdza rozmiar i sumę SHA-256
//   archiwum, a dopiero potem nadaje plikowi nazwę docelową.
// Zależności: moduły node:crypto, node:fs i node:fs/promises.
// Autor: Danaco Official — Danaco Agent.
// Licencja: licencja własnościowa Danaco.

import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { mkdir, open, rename, rm, stat, truncate } from "node:fs/promises";
import { dirname } from "node:path";
import type { FetchFunction } from "./distribution.ts";

/** Interfejs opisuje zdarzenie postępu pobierania: liczbę pobranych bajtów i rozmiar całego archiwum. */
interface TransferProgress {
  readonly name: string;
  readonly received: number;
  readonly total: number;
}

/** Interfejs opisuje żądanie pobrania jednego archiwum. */
interface TransferRequest {
  readonly url: string;
  readonly destination: string;
  readonly name: string;
  readonly size: number;
  readonly sha256: string;
  readonly headers?: Readonly<Record<string, string>>;
  readonly retries?: number;
  readonly retryDelayMs?: number;
  readonly timeoutMs?: number;
  readonly fetcher?: FetchFunction;
  readonly onProgress?: (progress: TransferProgress) => void;
  readonly sleep?: (milliseconds: number) => Promise<void>;
}

/** Klasa zgłasza pobranie, które nie powiodło się po wyczerpaniu prób. */
class TransferError extends Error {
  readonly attempts: number;

  constructor(message: string, attempts: number, options?: ErrorOptions) {
    super(message, options);
    this.name = "TransferError";
    this.attempts = attempts;
  }
}

/** Klasa zgłasza błąd, którego ponowienie nie ma sensu, na przykład odpowiedź o braku pliku. */
class FatalTransferError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "FatalTransferError";
  }
}

/** Stała określa domyślną liczbę ponowień nieudanego pobrania. */
const DEFAULT_RETRIES = 5;

/** Stała określa domyślny odstęp przed pierwszym ponowieniem w milisekundach. */
const DEFAULT_RETRY_DELAY_MS = 1000;

/** Stała określa najdłuższy czas bez żadnych danych z punktu dystrybucji w milisekundach. */
const DEFAULT_IDLE_TIMEOUT_MS = 60_000;

/** Stała określa najmniejszy odstęp między zdarzeniami postępu w milisekundach. */
const PROGRESS_INTERVAL_MS = 1000;

/**
 * Oblicza sumę SHA-256 pliku, czytając go strumieniowo.
 *
 * @param path Bezwzględna ścieżka pliku.
 * @returns Suma SHA-256 w zapisie szesnastkowym.
 */
async function sha256OfFile(path: string): Promise<string> {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(path, { highWaterMark: 4 * 1024 * 1024 })) hash.update(chunk as Uint8Array);
  return hash.digest("hex");
}

async function sizeOrZero(path: string): Promise<number> {
  try {
    return (await stat(path)).size;
  } catch {
    return 0;
  }
}

/**
 * Wykonuje jedną próbę pobrania, dopisując dane do pliku częściowego.
 *
 * @param request Żądanie pobrania.
 * @param partial Ścieżka pliku częściowego.
 * @param emit Funkcja zgłaszająca postęp.
 * @returns Obietnica, która kończy się po zapisaniu wszystkich danych odpowiedzi.
 */
async function attempt(request: TransferRequest, partial: string, emit: (received: number, final: boolean) => void): Promise<void> {
  const fetcher = request.fetcher ?? fetch;
  let offset = await sizeOrZero(partial);
  if (offset > request.size) {
    await truncate(partial, 0);
    offset = 0;
  }
  if (offset === request.size) return;
  const idle = request.timeoutMs ?? DEFAULT_IDLE_TIMEOUT_MS;
  const controller = new AbortController();
  let timer = setTimeout(() => controller.abort(), idle);
  try {
    const response = await fetcher(request.url, { headers: { ...(request.headers ?? {}), ...(offset > 0 ? { Range: `bytes=${offset}-` } : {}) }, signal: controller.signal });
    if (response.status === 416) {
      await truncate(partial, 0);
      throw new Error("punkt dystrybucji odrzucił zakres pobierania; transfer rozpocznie się od początku");
    }
    if (response.status === 404 || response.status === 403 || response.status === 401) throw new FatalTransferError(`punkt dystrybucji odpowiedział kodem ${response.status} dla ${request.name}`);
    if (!response.ok || response.body === null) throw new Error(`punkt dystrybucji odpowiedział kodem ${response.status}`);
    if (response.status !== 206 && offset > 0) {
      await truncate(partial, 0);
      offset = 0;
    }
    let received = offset;
    const handle = await open(partial, "a");
    try {
      for await (const chunk of response.body as unknown as AsyncIterable<Uint8Array>) {
        clearTimeout(timer);
        timer = setTimeout(() => controller.abort(), idle);
        await handle.write(chunk);
        received += chunk.byteLength;
        emit(received, false);
        if (received > request.size) throw new FatalTransferError(`archiwum ${request.name} jest większe niż zapisano w wykazie`);
      }
    } finally {
      await handle.close();
    }
    emit(received, true);
    if (received < request.size) throw new Error(`transfer zakończył się po ${received} z ${request.size} bajtów`);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Pobiera archiwum z wznawianiem, ponawianiem i kontrolą sumy SHA-256.
 *
 * @param request Żądanie pobrania.
 * @throws TransferError Gdy wszystkie próby się nie powiodły albo punkt dystrybucji odrzucił żądanie.
 */
async function downloadArchive(request: TransferRequest): Promise<void> {
  const retries = request.retries ?? DEFAULT_RETRIES;
  const pause = request.sleep ?? ((milliseconds: number) => new Promise<void>((resolve) => setTimeout(resolve, milliseconds)));
  const partial = `${request.destination}.part`;
  await mkdir(dirname(request.destination), { recursive: true });
  let lastReport = 0;
  const emit = (received: number, final: boolean): void => {
    const now = Date.now();
    if (!final && now - lastReport < PROGRESS_INTERVAL_MS) return;
    lastReport = now;
    request.onProgress?.({ name: request.name, received, total: request.size });
  };
  let failure: unknown;
  for (let number = 1; number <= retries + 1; number += 1) {
    try {
      await attempt(request, partial, emit);
      const actual = await sha256OfFile(partial);
      if (actual !== request.sha256) {
        await rm(partial, { force: true });
        throw new Error(`suma SHA-256 archiwum ${request.name} różni się od sumy z wykazu`);
      }
      await rename(partial, request.destination);
      return;
    } catch (error) {
      failure = error;
      if (error instanceof FatalTransferError) throw new TransferError(error.message, number, { cause: error });
    }
    if (number <= retries) await pause((request.retryDelayMs ?? DEFAULT_RETRY_DELAY_MS) * 2 ** (number - 1));
  }
  const reason = failure instanceof Error ? failure.message : String(failure);
  throw new TransferError(`pobieranie ${request.name} nie powiodło się po ${retries + 1} próbach: ${reason}`, retries + 1, { cause: failure });
}

export { DEFAULT_RETRIES, TransferError, downloadArchive, sha256OfFile };
export type { TransferProgress, TransferRequest };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Licencja własnościowa Danaco; użycie wyłącznie na warunkach licencji produktu Danaco Code.
// Wsparcie: support@danaco-group.pl
// Koniec pliku.
