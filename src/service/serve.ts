// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: service/serve (sektor service Danaco Code).
// Odpowiedzialność: moduł udostępnia tryb dołączenia, w którym usługa nasłuchuje na gnieździe
//   domeny uniksowej zamiast na standardowym wejściu i wyjściu, obsługuje pojedyncze połączenie
//   i porządkuje plik gniazda po zakończeniu pracy.
// Zależności: funkcja `createServer` i typ `Socket` z modułu `node:net` oraz funkcja `rmSync` z modułu
//   `node:fs`.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { createServer, type Socket } from "node:net";
import { rmSync } from "node:fs";

/**
 * Połączenie przychodzące trybu dołączenia. Pole `input` udostępnia strumień danych wejściowych,
 * metoda `write` wysyła tekst do klienta, a metoda `close` zamyka połączenie.
 */
interface Connection {
  input: AsyncIterable<Uint8Array>;
  write(text: string): void;
  close(): void;
}

/**
 * Opakowuje gniazdo sieciowe w interfejs połączenia trybu dołączenia.
 *
 * @param socket Gniazdo przychodzącego połączenia.
 * @returns Połączenie udostępniające strumień wejściowy oraz operacje zapisu i zamknięcia.
 */
function createConnection(socket: Socket): Connection {
  return {
    input: socket as unknown as AsyncIterable<Uint8Array>,
    write: (text) => {
      socket.write(text);
    },
    close: () => socket.end(),
  };
}

/**
 * Uruchamia usługę nasłuchującą na gnieździe domeny uniksowej i obsługuje pojedyncze połączenie.
 *
 * Przed utworzeniem gniazda usuwany jest ewentualny pozostały plik gniazda; po przyjęciu połączenia
 * serwer nasłuchujący jest zamykany, a po zakończeniu obsługi połączenie i plik gniazda są
 * porządkowane niezależnie od wyniku.
 *
 * @param path Ścieżka pliku gniazda domeny uniksowej.
 * @param run Funkcja obsługi połączenia zwracająca kod zakończenia.
 * @returns Obietnica kodu zakończenia zwróconego przez funkcję obsługi.
 * @throws Error zgłoszony przez serwer nasłuchujący podczas próby przypisania do gniazda.
 */
async function serveOverSocket(
  path: string,
  run: (connection: Connection) => Promise<number>,
): Promise<number> {
  try {
    rmSync(path, { force: true });
  } catch {
    // Brak pliku gniazda jest stanem oczekiwanym.
  }
  const server = createServer();
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(path, resolve);
  });
  let socket: Socket | undefined;
  try {
    socket = await new Promise<Socket>((resolve) => {
      server.once("connection", (connection) => {
        server.close();
        resolve(connection);
      });
    });
    return await run(createConnection(socket));
  } finally {
    socket?.end();
    try {
      rmSync(path, { force: true });
    } catch {
      // Gniazdo mogło już zniknąć.
    }
  }
}

export { serveOverSocket };
export type { Connection };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
