// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// -----------------------------------------------------------------------------
// Moduł: service/delivery (sektor service Danaco Code).
// Odpowiedzialność: moduł dostarcza plik użytkownikowi przez klienta sesji. Odbiorca zdalny wysyła
//   żądanie sterujące `user_delivery` z zawartością w kodowaniu Base64 i odczytuje z odpowiedzi
//   miejsce zapisu pliku. Transport kliencki wraca do transportu lokalnego, gdy klient nie obsługuje
//   żądania albo odrzuci dostarczenie; zmienna DANACO_DELIVERY_MODE o wartości `local` wyłącza kanał kliencki.
// Zależności: typy `FileTransport`, `RemoteUploader` i `DeliveryRequest` z modułu dostarczania
//   narzędzi, funkcja `createRemoteFileTransport` tego modułu, typ `ControlRequests` z sektora service
//   oraz typ `EnvSource` z konfiguracji.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import type { EnvSource } from "../config/index.ts";
import { createRemoteFileTransport } from "../tools/delivery/transport.ts";
import type { DeliveryReceipt, DeliveryRequest, FileTransport, RemoteUploader } from "../tools/delivery/transport.ts";
import type { ControlRequests } from "./requests.ts";

/** Nazwa zmiennej wybierającej tryb dostarczania plików; wartość `local` wyłącza kanał kliencki. */
const DELIVERY_MODE_VARIABLE = "DANACO_DELIVERY_MODE";

/**
 * Odczytuje potwierdzenie klienta: obiekt z opcjonalnym polem `location` tekstowym.
 *
 * @param value Surowa odpowiedź klienta na żądanie `user_delivery`.
 * @returns Miejsce zapisu pliku albo pusty tekst, gdy klient go nie podał.
 * @throws Error, gdy odpowiedź nie jest obiektem albo pole `location` nie jest tekstem.
 */
function parseDeliveryAck(value: unknown): { location: string } {
  if (typeof value !== "object" || value === null || Array.isArray(value)) throw new Error("Invalid delivery response");
  const location = (value as Record<string, unknown>)["location"];
  if (location !== undefined && typeof location !== "string") throw new Error("Invalid delivery response");
  return { location: location ?? "" };
}

/**
 * Tworzy odbiorcę zdalnego, który przekazuje plik klientowi żądaniem `user_delivery`.
 *
 * @param requests Kanał żądań sterujących kierowanych do klienta.
 * @param toolUseId Funkcja zwracająca identyfikator użycia narzędzia, w którym trwa dostarczanie.
 * @returns Odbiorca zdalny; brak miejsca zapisu w odpowiedzi zastępuje nazwa pliku poprzedzona znacznikiem `client:`.
 */
function clientUploader(requests: ControlRequests, toolUseId: () => string): RemoteUploader {
  return {
    async upload(upload, signal) {
      const ack = await requests.send(
        {
          subtype: "user_delivery",
          tool_use_id: toolUseId(),
          name: upload.name,
          size: upload.bytes.byteLength,
          content_base64: Buffer.from(upload.bytes).toString("base64"),
          ...(upload.description === undefined ? {} : { description: upload.description }),
        },
        { signal, parse: parseDeliveryAck },
      );
      return { location: ack.location === "" ? "client:" + upload.name : ack.location };
    },
  };
}

/** Zależności transportu klienckiego. */
interface ClientTransportDeps {
  /** Odbiorca zdalny przekazujący plik klientowi. */
  readonly uploader: RemoteUploader;
  /** Transport lokalny stosowany przy trybie `local` oraz jako rezerwa; tworzony przy pierwszym użyciu. */
  readonly local: () => FileTransport;
  /** Mapa zmiennych środowiskowych sesji. */
  readonly env: EnvSource;
}

/**
 * Tworzy transport sesji usługi: plik trafia najpierw do klienta, a przy jego niepowodzeniu do katalogu
 * wyjściowego. Wartość `local` zmiennej DANACO_DELIVERY_MODE pomija klienta. Przerwanie operacji sygnałem
 * nie powoduje rezerwy, bo użytkownik zrezygnował z dostarczenia.
 *
 * @param deps Zależności transportu klienckiego.
 * @returns Transport w trybie `remote`.
 */
function clientFileTransport(deps: ClientTransportDeps): FileTransport {
  const remote = createRemoteFileTransport(deps.uploader);
  return {
    mode: "remote",
    async deliver(request: DeliveryRequest): Promise<DeliveryReceipt> {
      if (deps.env[DELIVERY_MODE_VARIABLE]?.trim().toLowerCase() === "local") return deps.local().deliver(request);
      try {
        return await remote.deliver(request);
      } catch (failure) {
        if (request.signal.aborted) throw failure;
        return deps.local().deliver(request);
      }
    },
  };
}

export { DELIVERY_MODE_VARIABLE, clientFileTransport, clientUploader, parseDeliveryAck };
export type { ClientTransportDeps };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
