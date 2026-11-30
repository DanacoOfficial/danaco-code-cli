// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł: update/download.
// Odpowiedzialność: pobiera manifest wydania oraz artefakty z ograniczonym limitem czasu i
//   rozmiaru, zapisuje artefakt strumieniowo do pliku tymczasowego oraz weryfikuje jego rozmiar
//   i sumę SHA-256 przez sektor kryptografii.
// Zależności: node:fs/promises, crypto/index, update/errors, update/version.
// Autor: Danaco Official — Danaco Agent.
// Licencja: licencja własnościowa Danaco.

import { open } from "node:fs/promises";
import { hashFile } from "../crypto/index.ts";
import { UpdateError } from "./errors.ts";
import { CURRENT_VERSION } from "./version.ts";

/** Funkcja pobierania zgodna z interfejsem `fetch`; wstrzykiwalna na potrzeby kontroli transportu. */
type FetchLike = (input: string, init?: { signal?: AbortSignal; headers?: Record<string, string> }) => Promise<Response>;

/** Domyślna funkcja pobierania oparta o globalny `fetch`. */
const defaultFetch: FetchLike = (input, init) => fetch(input, init);

function requestHeaders(): Record<string, string> {
  return { "user-agent": `Danaco-Code-CLI/${CURRENT_VERSION}`, accept: "application/json, application/octet-stream" };
}

function describe(cause: unknown): string {
  return cause instanceof Error ? cause.message : String(cause);
}

/**
 * Pobiera treść manifestu wydania jako tekst.
 *
 * @param url Adres manifestu.
 * @param fetcher Funkcja pobierania.
 * @param timeoutMs Limit czasu żądania w milisekundach.
 * @returns Obietnica rozwiązywana treścią manifestu.
 * @throws {@link UpdateError} Z kodem `ERR_UPDATE_FETCH_FAILED`, gdy połączenie się nie powiedzie,
 *   przekroczony zostanie limit czasu albo serwer zwróci status inny niż sukces.
 */
async function fetchManifestText(url: string, fetcher: FetchLike, timeoutMs: number): Promise<string> {
  try {
    const response = await fetcher(url, { signal: AbortSignal.timeout(timeoutMs), headers: requestHeaders() });
    if (!response.ok) throw new Error(`serwer zwrócił status ${response.status}`);
    return await response.text();
  } catch (cause) {
    throw new UpdateError("ERR_UPDATE_FETCH_FAILED", `nie udało się pobrać manifestu wydania z ${url}: ${describe(cause)}`, { cause });
  }
}

/** Parametry pobrania artefaktu. */
interface DownloadRequest {
  url: string;
  destination: string;
  fetcher: FetchLike;
  timeoutMs: number;
  maxBytes: number;
}

/**
 * Pobiera artefakt strumieniowo do wskazanego pliku, przerywając pobieranie po przekroczeniu
 * dopuszczalnego rozmiaru.
 *
 * @param request Adres, miejsce docelowe, funkcja pobierania, limit czasu i limit rozmiaru.
 * @returns Obietnica rozwiązywana liczbą zapisanych bajtów.
 * @throws {@link UpdateError} Z kodem `ERR_UPDATE_DOWNLOAD_FAILED`, gdy żądanie się nie powiedzie
 *   lub rozmiar przekroczy limit.
 */
async function downloadArtifact(request: DownloadRequest): Promise<number> {
  const fail = (cause: unknown, message: string): UpdateError =>
    new UpdateError("ERR_UPDATE_DOWNLOAD_FAILED", `${message}: ${describe(cause)}`, { cause });
  let response: Response;
  try {
    response = await request.fetcher(request.url, { signal: AbortSignal.timeout(request.timeoutMs), headers: requestHeaders() });
  } catch (cause) {
    throw fail(cause, `nie udało się pobrać artefaktu z ${request.url}`);
  }
  if (!response.ok || response.body === null) {
    throw fail(`status ${response.status}`, `serwer odrzucił pobranie artefaktu z ${request.url}`);
  }
  const handle = await open(request.destination, "w", 0o600);
  let written = 0;
  try {
    const reader = response.body.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      written += value.byteLength;
      if (written > request.maxBytes) {
        await reader.cancel();
        throw new Error(`rozmiar artefaktu przekracza limit ${request.maxBytes} bajtów`);
      }
      await handle.write(value);
    }
  } catch (cause) {
    throw fail(cause, "przerwano pobieranie artefaktu");
  } finally {
    await handle.close();
  }
  return written;
}

/**
 * Weryfikuje pobrany artefakt: zgodność rozmiaru z deklaracją manifestu (gdy została podana)
 * oraz zgodność sumy SHA-256 wyznaczonej przez sektor kryptografii.
 *
 * @param path Ścieżka pobranego pliku.
 * @param written Liczba pobranych bajtów.
 * @param expected Deklaracja manifestu: suma SHA-256 i opcjonalny rozmiar.
 * @returns Obietnica rozwiązywana po pozytywnej weryfikacji.
 * @throws {@link UpdateError} Z kodem `ERR_UPDATE_SIZE_MISMATCH` albo `ERR_UPDATE_CHECKSUM_MISMATCH`.
 */
async function verifyArtifact(path: string, written: number, expected: { sha256: string; size?: number | undefined }): Promise<void> {
  if (expected.size !== undefined && expected.size !== written) {
    throw new UpdateError("ERR_UPDATE_SIZE_MISMATCH", `rozmiar artefaktu ${written} bajtów różni się od deklarowanego ${expected.size}`);
  }
  const actual = await hashFile(path, "sha256");
  if (actual.toLowerCase() !== expected.sha256.toLowerCase()) {
    throw new UpdateError("ERR_UPDATE_CHECKSUM_MISMATCH", `suma SHA-256 artefaktu ${actual} różni się od deklarowanej ${expected.sha256}`);
  }
}

export { defaultFetch, fetchManifestText, downloadArtifact, verifyArtifact };
export type { FetchLike, DownloadRequest };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Licencja własnościowa Danaco; użycie wyłącznie na warunkach licencji produktu Danaco Code.
// Wsparcie: support@danaco-group.pl
// Koniec pliku.
