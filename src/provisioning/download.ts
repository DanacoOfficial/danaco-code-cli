// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł: provisioning/download.
// Odpowiedzialność: pobiera artefakty komponentów z konfigurowalnego źródła HTTPS z ograniczonym
//   limitem czasu i ponawianiem z narastającym odstępem, weryfikuje rozmiar i sumę kontrolną wobec
//   manifestu oraz udostępnia pulę o ograniczonej równoległości dla pobierania wielu komponentów.
// Zależności: crypto/index (skrót), provisioning/errors, provisioning/manifest, provisioning/source.
// Autor: Danaco Official — Danaco Agent.
// Licencja: licencja własnościowa Danaco.

import { hash } from "../crypto/index.ts";
import { ChecksumMismatchError, DownloadError, SizeMismatchError } from "./errors.ts";
import type { ComponentChecksum, RequiredComponent } from "./manifest.ts";
import { componentUrl } from "./source.ts";
import type { ProvisioningConfig } from "./source.ts";

/**
 * Minimalny kształt odpowiedzi transportu akceptowany przez moduł pobierania.
 */
interface FetchResponseLike {
  readonly ok: boolean;
  readonly status: number;
  arrayBuffer(): Promise<ArrayBuffer>;
}

/**
 * Funkcja transportu pobierająca zasób spod wskazanego adresu. Wstrzyknięcie pozwala zastąpić
 * implementację domyślną w testach i w środowiskach bez globalnego transportu.
 */
type Fetcher = (url: string, init?: { signal?: AbortSignal }) => Promise<FetchResponseLike>;

/**
 * Zależności modułu pobierania: transport oraz funkcja odczekania odstępu między próbami.
 */
interface DownloadDeps {
  readonly fetch?: Fetcher;
  readonly sleep?: (ms: number) => Promise<void>;
}

function defaultFetcher(url: string, init?: { signal?: AbortSignal }): Promise<FetchResponseLike> {
  return fetch(url, init) as unknown as Promise<FetchResponseLike>;
}

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Sprawdza zgodność sumy kontrolnej zawartości z wartością z manifestu.
 *
 * @param bytes Zawartość artefaktu poddawana kontroli.
 * @param checksum Oczekiwana suma kontrolna z manifestu.
 * @returns Prawda, gdy obliczony skrót jest równy wartości oczekiwanej.
 */
function matchesChecksum(bytes: Uint8Array, checksum: ComponentChecksum): boolean {
  return hash(bytes, checksum.algorithm) === checksum.value;
}

/**
 * Pobiera zawartość spod adresu z ograniczeniem czasu i ponawianiem z narastającym odstępem.
 *
 * @param url Bezwzględny adres zasobu.
 * @param config Konfiguracja z liczbą ponowień, odstępem bazowym i limitem czasu.
 * @param deps Zależności transportu i odczekania; domyślnie transport globalny.
 * @returns Pobrana zawartość jako tablica bajtów.
 * @throws {@link DownloadError} Gdy wszystkie próby pobrania zakończą się niepowodzeniem.
 */
async function downloadBytes(url: string, config: ProvisioningConfig, deps: DownloadDeps = {}): Promise<Uint8Array> {
  const fetcher = deps.fetch ?? defaultFetcher;
  const sleep = deps.sleep ?? defaultSleep;
  const maxAttempts = config.maxRetries + 1;
  let lastError: unknown;
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), config.timeoutMs);
    try {
      const response = await fetcher(url, { signal: controller.signal });
      if (!response.ok) throw new DownloadError(url, attempt, `źródło odpowiedziało kodem HTTP ${response.status}`);
      return new Uint8Array(await response.arrayBuffer());
    } catch (error) {
      lastError = error;
    } finally {
      clearTimeout(timer);
    }
    if (attempt < maxAttempts) await sleep(config.retryBaseMs * 2 ** (attempt - 1));
  }
  throw new DownloadError(url, maxAttempts, "pobranie artefaktu nie powiodło się po wyczerpaniu prób", { cause: lastError });
}

/**
 * Pobiera artefakt komponentu i weryfikuje jego rozmiar oraz sumę kontrolną wobec manifestu.
 *
 * @param component Opis komponentu do pobrania.
 * @param config Rozwiązana konfiguracja sektora provisioningu.
 * @param deps Zależności transportu i odczekania.
 * @returns Zweryfikowana zawartość artefaktu jako tablica bajtów.
 * @throws {@link SizeMismatchError} Gdy rozmiar pobranego artefaktu różni się od deklarowanego.
 * @throws {@link ChecksumMismatchError} Gdy suma kontrolna artefaktu jest niezgodna z manifestem.
 * @throws {@link DownloadError} Gdy pobranie zakończy się niepowodzeniem.
 */
async function downloadComponent(component: RequiredComponent, config: ProvisioningConfig, deps: DownloadDeps = {}): Promise<Uint8Array> {
  const url = componentUrl(config, component);
  const bytes = await downloadBytes(url, config, deps);
  if (bytes.length !== component.sizeBytes) {
    throw new SizeMismatchError(component.id, component.sizeBytes, bytes.length);
  }
  if (!matchesChecksum(bytes, component.checksum)) {
    throw new ChecksumMismatchError(component.id, component.checksum.value, hash(bytes, component.checksum.algorithm));
  }
  return bytes;
}

/**
 * Wykonuje operację dla każdego elementu z ograniczeniem liczby równoczesnych wykonań.
 *
 * @typeParam T Typ elementu wejściowego.
 * @typeParam R Typ wyniku operacji.
 * @param items Elementy do przetworzenia.
 * @param limit Maksymalna liczba równoczesnych wykonań; wartości poniżej jednego są korygowane.
 * @param worker Operacja wykonywana dla elementu i jego indeksu.
 * @returns Lista wyników w kolejności elementów wejściowych.
 */
async function runPool<T, R>(items: readonly T[], limit: number, worker: (item: T, index: number) => Promise<R>): Promise<R[]> {
  const results = new Array<R>(items.length);
  const workers = Math.max(1, Math.min(limit, items.length));
  let cursor = 0;
  async function pump(): Promise<void> {
    for (;;) {
      const index = cursor;
      cursor += 1;
      if (index >= items.length) return;
      results[index] = await worker(items[index] as T, index);
    }
  }
  if (items.length === 0) return results;
  await Promise.all(Array.from({ length: workers }, () => pump()));
  return results;
}

export { downloadBytes, downloadComponent, matchesChecksum, runPool };
export type { Fetcher, FetchResponseLike, DownloadDeps };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Licencja własnościowa Danaco; użycie wyłącznie na warunkach licencji produktu Danaco Code.
// Wsparcie: support@danaco-group.pl
// Koniec pliku.
