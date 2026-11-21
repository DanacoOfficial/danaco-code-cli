// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Magazyn poświadczeń w pamięci dla testów: magazyn spełnia interfejs magazynu poświadczeń użytkownika i
// pozwala sprawdzić zapisaną zawartość bez dotykania systemowego magazynu kluczy ani plików.

import type { StoredCredentials, TokenStore } from "../../src/auth/token-store.ts";

/** Ten opis zawiera magazyn w pamięci z dostępem do bieżącej zawartości i liczbą zapisów. */
interface MemoryTokenStore extends TokenStore {
  current(): StoredCredentials;
  writes(): number;
}

/** Funkcja tworzy magazyn poświadczeń w pamięci z opcjonalną zawartością początkową. */
function memoryTokenStore(initial: StoredCredentials = {}): MemoryTokenStore {
  let data: StoredCredentials = initial;
  let writes = 0;
  return {
    location: () => "pamięć testowa",
    read: async () => data,
    write: async (credentials) => {
      data = credentials;
      writes += 1;
    },
    clear: async () => {
      data = {};
    },
    current: () => data,
    writes: () => writes,
  };
}

export { memoryTokenStore };
export type { MemoryTokenStore };

// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe produktu Danaco Code udostępniane na warunkach licencji własnościowej;
// redystrybucja oraz modyfikacja bez pisemnej zgody podmiotu uprawnionego są zabronione.
// Wsparcie: support@danaco-group.pl.
// Koniec pliku.
