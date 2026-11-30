// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł: klient przekazywania plików między maszyną użytkownika a serwerem programów Danaco.
// Odpowiedzialność: moduł wykonuje po stronie Code CLI protokół przekazywania plików przez sieć, którego
// potrzebuje uruchamianie programów Danaco z plikami użytkownika. Protokół składa się z pięciu operacji
// protokołu HTTP wykonywanych względem adresu przekazywania plików: otwarcia transferu, wysłania pliku
// wejściowego, odczytu wykazu wyników, pobrania pliku wynikowego oraz zamknięcia transferu. Każde żądanie
// jest uwierzytelniane poświadczeniem użytkownika Danaco w nagłówku Authorization typu Bearer, a odpowiedź
// o kodzie 401 powoduje jednokrotne ponowienie żądania po odnowieniu poświadczenia.
// Zależności: moduł korzysta z typu poświadczenia z modułu danaco-credential oraz z funkcji pobierania
// zasobów przekazywanej jako zależność.

import type { DanacoCredential } from "./danaco-credential.ts";

/** Ta funkcja wykonuje żądanie HTTP i zwraca odpowiedź w postaci standardowego obiektu Response. */
type TransferFetch = (url: string, init: RequestInit) => Promise<Response>;

/** Ten opis zawiera identyfikator otwartego transferu oraz katalogi wejściowy i wynikowy na serwerze. */
interface TransferSession {
  id: string;
  inputDir: string;
  resultsDir: string;
}

/** Ten opis zawiera względną ścieżkę pliku wynikowego na serwerze oraz jego rozmiar w bajtach. */
interface ResultEntry {
  path: string;
  size: number;
}

/**
 * Ten rodzaj błędu rozróżnia brak obsługi przekazywania plików po stronie serwera od pozostałych
 * niepowodzeń: `unavailable` oznacza, że serwer nie udostępnia punktu przekazywania plików, a `failed`
 * oznacza każde inne niepowodzenie operacji.
 */
type TransferErrorKind = "unavailable" | "failed";

/** Ta klasa opisuje niepowodzenie operacji przekazywania plików wraz z rodzajem błędu i kodem odpowiedzi. */
class TransferError extends Error {
  readonly kind: TransferErrorKind;
  readonly status: number | undefined;

  constructor(kind: TransferErrorKind, message: string, status?: number) {
    super(message);
    this.name = "TransferError";
    this.kind = kind;
    this.status = status;
  }
}

/** Ta operacja wykonuje żądania przekazywania plików względem jednego adresu serwera. */
interface TransferClient {
  begin(signal?: AbortSignal): Promise<TransferSession>;
  upload(id: string, relativePath: string, body: Blob, signal?: AbortSignal): Promise<void>;
  createDirectory(id: string, relativePath: string, signal?: AbortSignal): Promise<void>;
  listResults(id: string, signal?: AbortSignal): Promise<ResultEntry[]>;
  download(id: string, relativePath: string, signal?: AbortSignal): Promise<Response>;
  finish(id: string): Promise<void>;
}

/** Kody odpowiedzi oznaczające, że serwer nie udostępnia punktu przekazywania plików. */
const UNAVAILABLE_STATUSES: readonly number[] = [404, 405, 501];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function encodePath(relativePath: string): string {
  return relativePath.split("/").map(encodeURIComponent).join("/");
}

function describeStatus(status: number, action: string): string {
  if (status === 401 || status === 403) return `serwer programów Danaco odrzucił poświadczenie użytkownika podczas operacji: ${action} (kod ${status})`;
  return `operacja przekazywania plików nie powiodła się: ${action} (kod ${status})`;
}

/**
 * Tworzy klienta przekazywania plików. Adres bazowy wskazuje punkt przekazywania plików serwera, na
 * przykład `https://serwer/mcp/files`; poświadczenie jest odczytywane przy każdym żądaniu, więc odnowione
 * poświadczenie sesji jest używane bez ponownego tworzenia klienta.
 *
 * @param baseUrl Adres punktu przekazywania plików serwera, bez końcowego ukośnika.
 * @param credential Poświadczenie użytkownika Danaco dołączane do każdego żądania.
 * @param fetchFunction Funkcja wykonująca żądania HTTP; domyślnie globalna funkcja pobierania zasobów.
 * @returns Klient udostępniający operacje przekazywania plików.
 */
function createTransferClient(baseUrl: string, credential: DanacoCredential, fetchFunction: TransferFetch = (url, init) => fetch(url, init)): TransferClient {
  const base = baseUrl.replace(/\/+$/, "");
  async function send(method: string, path: string, init: { body?: Blob | string; headers?: Record<string, string>; signal?: AbortSignal }): Promise<Response> {
    const attempt = async (token: string): Promise<Response> =>
      fetchFunction(`${base}${path}`, {
        method,
        headers: { ...init.headers, Authorization: `Bearer ${token}` },
        ...(init.body !== undefined ? { body: init.body } : {}),
        ...(init.signal !== undefined ? { signal: init.signal } : {}),
      });
    const first = await credential.getToken();
    const response = await attempt(first);
    if (response.status !== 401) return response;
    credential.invalidate();
    const second = await credential.getToken();
    return second === first ? response : attempt(second);
  }
  async function expectOk(response: Response, action: string): Promise<Response> {
    if (response.ok) return response;
    await response.text().catch(() => "");
    if (UNAVAILABLE_STATUSES.includes(response.status)) throw new TransferError("unavailable", describeStatus(response.status, action), response.status);
    throw new TransferError("failed", describeStatus(response.status, action), response.status);
  }
  async function guarded(action: string, run: () => Promise<Response>): Promise<Response> {
    try {
      return await expectOk(await run(), action);
    } catch (error) {
      if (error instanceof TransferError) throw error;
      throw new TransferError("failed", `operacja przekazywania plików nie powiodła się: ${action} (${error instanceof Error ? error.message : String(error)})`);
    }
  }
  return {
    async begin(signal) {
      const response = await guarded("otwarcie transferu", () => send("POST", "/transfers", { body: "{}", headers: { "Content-Type": "application/json" }, ...(signal !== undefined ? { signal } : {}) }));
      const data: unknown = await response.json().catch(() => undefined);
      if (!isRecord(data) || typeof data["id"] !== "string" || typeof data["inputDir"] !== "string" || typeof data["resultsDir"] !== "string" || data["id"] === "") {
        throw new TransferError("failed", "serwer zwrócił niepoprawny opis transferu: oczekiwano pól id, inputDir i resultsDir");
      }
      return { id: data["id"], inputDir: data["inputDir"], resultsDir: data["resultsDir"] };
    },
    async upload(id, relativePath, body, signal) {
      const response = await guarded(`wysłanie pliku ${relativePath}`, () =>
        send("PUT", `/transfers/${encodeURIComponent(id)}/input/${encodePath(relativePath)}`, { body, headers: { "Content-Type": "application/octet-stream" }, ...(signal !== undefined ? { signal } : {}) }),
      );
      await response.text().catch(() => "");
    },
    async createDirectory(id, relativePath, signal) {
      const response = await guarded(`utworzenie katalogu ${relativePath}`, () =>
        send("PUT", `/transfers/${encodeURIComponent(id)}/input/${encodePath(relativePath)}/`, { body: "", ...(signal !== undefined ? { signal } : {}) }),
      );
      await response.text().catch(() => "");
    },
    async listResults(id, signal) {
      const response = await guarded("odczyt wykazu wyników", () => send("GET", `/transfers/${encodeURIComponent(id)}/results`, { ...(signal !== undefined ? { signal } : {}) }));
      const data: unknown = await response.json().catch(() => undefined);
      const files = isRecord(data) && Array.isArray(data["files"]) ? data["files"] : undefined;
      if (files === undefined) throw new TransferError("failed", "serwer zwrócił niepoprawny wykaz wyników: oczekiwano pola files");
      const entries: ResultEntry[] = [];
      for (const file of files) if (isRecord(file) && typeof file["path"] === "string" && typeof file["size"] === "number") entries.push({ path: file["path"], size: file["size"] });
      return entries;
    },
    async download(id, relativePath, signal) {
      return guarded(`pobranie pliku ${relativePath}`, () => send("GET", `/transfers/${encodeURIComponent(id)}/results/${encodePath(relativePath)}`, { ...(signal !== undefined ? { signal } : {}) }));
    },
    async finish(id) {
      const response = await send("DELETE", `/transfers/${encodeURIComponent(id)}`, {});
      await response.text().catch(() => "");
    },
  };
}

export { TransferError, createTransferClient };
export type { ResultEntry, TransferClient, TransferErrorKind, TransferFetch, TransferSession };

// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe produktu Danaco Code udostępniane na warunkach licencji własnościowej;
// redystrybucja oraz modyfikacja bez pisemnej zgody podmiotu uprawnionego są zabronione.
// Wsparcie: support@danaco-group.pl.
// Koniec pliku.
