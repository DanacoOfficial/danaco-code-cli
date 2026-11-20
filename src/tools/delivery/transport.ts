// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
/**
 * ============================================================================
 *  Danaco Code — moduł transportu plików dostarczanych
 * ----------------------------------------------------------------------------
 *  Moduł:          delivery/transport
 *  Odpowiedzialność:
 *                  Definiuje interfejs transportu pliku do użytkownika oraz
 *                  dwie implementacje: lokalną, składającą plik w katalogu
 *                  wyjściowym, oraz zdalną, przekazującą zawartość pliku
 *                  wstrzykniętemu odbiorcy. Moduł zawiera także wybór
 *                  transportu zgodnie z konfiguracją trybu.
 *  Zależności:     tool (ToolError), delivery/config, delivery/policy,
 *                  node:fs, node:fs/promises, node:path.
 *  Autor:          Danaco Official — Danaco Agent
 *  Wersja:         1.1.0
 *  Licencja:       własnościowa (© Danaco Holding Group Sp. z o.o.)
 * ============================================================================
 */

import { constants } from "node:fs";
import { copyFile, mkdir, readFile } from "node:fs/promises";
import { extname, join } from "node:path";
import { ToolError } from "../tool.ts";
import type { DeliveryConfig, DeliveryMode } from "./config.ts";
import type { Deliverable } from "./policy.ts";

/** Największa liczba prób nadania unikalnej nazwy przy kolizji w katalogu wyjściowym. */
const MAX_NAME_ATTEMPTS = 1000;

/** Żądanie dostarczenia jednego pliku. */
interface DeliveryRequest {
  /** Plik zakwalifikowany do dostarczenia. */
  readonly source: Deliverable;
  /** Nazwa, pod którą plik ma zostać dostarczony. */
  readonly name: string;
  /** Identyfikator sesji, w której wykonywane jest dostarczenie. */
  readonly sessionId: string;
  /** Opcjonalny opis pliku przekazywany odbiorcy. */
  readonly description?: string;
  /** Sygnał przerwania operacji. */
  readonly signal: AbortSignal;
}

/** Potwierdzenie dostarczenia pliku. */
interface DeliveryReceipt {
  /** Lokalizacja dostarczonego pliku: ścieżka w katalogu wyjściowym albo adres nadany przez odbiorcę zdalnego. */
  readonly location: string;
  /** Liczba dostarczonych bajtów. */
  readonly bytes: number;
  /** Tryb transportu, który wykonał dostarczenie. */
  readonly mode: DeliveryMode;
}

/** Transport pliku do użytkownika; implementacje różnią się sposobem przekazania zawartości. */
interface FileTransport {
  /** Tryb obsługiwany przez transport. */
  readonly mode: DeliveryMode;
  /**
   * Dostarcza plik użytkownikowi.
   *
   * @param request Żądanie opisujące plik, nazwę docelową i sesję.
   * @returns       Potwierdzenie z lokalizacją i liczbą bajtów.
   * @throws ToolError z kodem `delivery_failed`, gdy dostarczenie nie powiodło się.
   */
  deliver(request: DeliveryRequest): Promise<DeliveryReceipt>;
}

/** Zawartość przekazywana odbiorcy zdalnemu. */
interface RemoteUpload {
  /** Nazwa pliku u odbiorcy. */
  readonly name: string;
  /** Zawartość pliku. */
  readonly bytes: Uint8Array;
  /** Identyfikator sesji, z której pochodzi plik. */
  readonly sessionId: string;
  /** Opcjonalny opis pliku. */
  readonly description?: string;
}

/** Odbiorca zdalny przyjmujący zawartość pliku; implementację dostarcza host Code CLI. */
interface RemoteUploader {
  /**
   * Przekazuje zawartość pliku odbiorcy zdalnemu.
   *
   * @param upload Zawartość wraz z nazwą i opisem.
   * @param signal Sygnał przerwania operacji.
   * @returns      Lokalizacja nadana plikowi przez odbiorcę.
   */
  upload(upload: RemoteUpload, signal: AbortSignal): Promise<{ readonly location: string }>;
}

/**
 * Buduje kolejną nazwę kandydującą przy kolizji, wstawiając numer przed rozszerzeniem.
 *
 * @param name    Nazwa wyjściowa pliku.
 * @param attempt Numer próby, od 0; próba 0 zwraca nazwę niezmienioną.
 * @returns       Nazwa kandydująca.
 */
function candidateName(name: string, attempt: number): string {
  if (attempt === 0) return name;
  const extension = extname(name);
  const stem = extension === "" ? name : name.slice(0, -extension.length);
  return stem + "-" + attempt + extension;
}

/**
 * Tworzy transport lokalny składający kopię pliku w katalogu wyjściowym. Katalog jest tworzony przy
 * pierwszym użyciu, a istniejące pliki nie są nadpisywane — kolizja nazw skutkuje nadaniem numeru.
 *
 * @param outboxDirectory Bezwzględny katalog wyjściowy.
 * @returns               Transport w trybie `local`.
 */
function createLocalFileTransport(outboxDirectory: string): FileTransport {
  return {
    mode: "local",
    async deliver(request: DeliveryRequest): Promise<DeliveryReceipt> {
      try {
        await mkdir(outboxDirectory, { recursive: true });
        for (let attempt = 0; attempt < MAX_NAME_ATTEMPTS; attempt += 1) {
          const target = join(outboxDirectory, candidateName(request.name, attempt));
          try {
            await copyFile(request.source.path, target, constants.COPYFILE_EXCL);
            return { location: target, bytes: request.source.size, mode: "local" };
          } catch (failure) {
            if ((failure as NodeJS.ErrnoException).code !== "EEXIST") throw failure;
          }
        }
        throw new Error("No free file name in the outbox directory.");
      } catch (failure) {
        throw new ToolError("delivery_failed", "Local delivery failed: " + (failure instanceof Error ? failure.message : String(failure)));
      }
    },
  };
}

/**
 * Tworzy transport zdalny, który odczytuje zawartość pliku i przekazuje ją odbiorcy.
 *
 * @param uploader Odbiorca zdalny dostarczony przez host.
 * @returns        Transport w trybie `remote`.
 */
function createRemoteFileTransport(uploader: RemoteUploader): FileTransport {
  return {
    mode: "remote",
    async deliver(request: DeliveryRequest): Promise<DeliveryReceipt> {
      try {
        const bytes = await readFile(request.source.path);
        const upload: RemoteUpload = {
          name: request.name,
          bytes,
          sessionId: request.sessionId,
          ...(request.description !== undefined ? { description: request.description } : {}),
        };
        const stored = await uploader.upload(upload, request.signal);
        return { location: stored.location, bytes: bytes.byteLength, mode: "remote" };
      } catch (failure) {
        throw new ToolError("delivery_failed", "Remote delivery failed: " + (failure instanceof Error ? failure.message : String(failure)));
      }
    },
  };
}

/**
 * Wybiera transport zgodny z trybem konfiguracji. Transport wstrzyknięty wprost ma pierwszeństwo.
 *
 * @param config   Parametry dostarczania z trybem i katalogiem wyjściowym.
 * @param injected Opcjonalny transport wstrzyknięty przez hosta albo test.
 * @param uploader Opcjonalny odbiorca zdalny wymagany w trybie `remote`, gdy nie wstrzyknięto transportu.
 * @returns        Transport do użycia w wywołaniu.
 * @throws ToolError z kodem `transport_unavailable`, gdy tryb `remote` nie ma odbiorcy zdalnego.
 */
function selectTransport(config: DeliveryConfig, injected?: FileTransport, uploader?: RemoteUploader): FileTransport {
  if (injected !== undefined) return injected;
  if (config.mode === "remote") {
    if (uploader === undefined)
      throw new ToolError("transport_unavailable", "Remote delivery is configured but no remote receiver is available.", "Use DANACO_DELIVERY_MODE=local or connect a remote receiver.");
    return createRemoteFileTransport(uploader);
  }
  return createLocalFileTransport(config.outboxDirectory);
}

export { createLocalFileTransport, createRemoteFileTransport, selectTransport };
export type { DeliveryReceipt, DeliveryRequest, FileTransport, RemoteUpload, RemoteUploader };

/**
 * ============================================================================
 *  (c) 2026 Danaco Official [Danaco Holding Group Sp. z o.o.].
 *  Wszelkie prawa zastrzeżone. Oprogramowanie własnościowe i poufne.
 *  Wsparcie: support@danaco-group.pl
 *  Danaco Code 1.1.0 — koniec pliku.
 * ============================================================================
 */

// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe produktu Danaco Code udostępniane na warunkach licencji własnościowej;
// redystrybucja oraz modyfikacja bez pisemnej zgody podmiotu uprawnionego są zabronione.
// Wsparcie: support@danaco-group.pl.
// Koniec pliku.
