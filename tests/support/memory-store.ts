// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           tests/support/memory-store.ts
// Responsibility:   Magazyn poświadczeń w pamięci dla testów: magazyn spełnia interfejs magazynu poświadczeń użytkownika i pozwala sprawdzić zapisaną zawartość bez dotykania systemowego magazynu kluczy ani plików.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import type { StoredCredentials, TokenStore } from "@danaco-code-cli/engine/auth/token-store.ts";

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

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
