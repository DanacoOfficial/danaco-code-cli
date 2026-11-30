// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: service/keys (sektor service Danaco Code).
// Odpowiedzialność: moduł definiuje grupę zmiennych konfiguracyjnych DANACO_SERVICE opisującą progi
//   trybu usługi, w tym wersję protokołu, limity odczytu wierszy, interwały obsługi oraz granice
//   komunikatów błędu, a następnie udostępnia odczyt tych wartości ze wskazanego źródła środowiska.
// Zależności: funkcje `defineGroup` oraz `readGroup` z modułu konfiguracji oraz typ `EnvSource`.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { defineGroup, readGroup } from "../config/index.ts";
import type { EnvSource } from "../config/index.ts";

/**
 * Definicja grupy zmiennych konfiguracyjnych DANACO_SERVICE wraz z wartościami domyślnymi progów
 * trybu usługi. Wartość zero pola `KEEP_ALIVE_MS` wyłącza wysyłanie komunikatów podtrzymania
 * połączenia.
 */
const SERVICE = defineGroup("SERVICE", {
  PROTOCOL_VERSION: { kind: "string", fallback: "1" },
  MAX_LINE_CHARS: { kind: "number", fallback: 268435456 },
  READ_BURST_LINES: { kind: "number", fallback: 64 },
  READ_BURST_CHARS: { kind: "number", fallback: 1048576 },
  FATAL_FLUSH_MS: { kind: "number", fallback: 2000 },
  KEEP_ALIVE_MS: { kind: "number", fallback: 0 },
  ERROR_SNIPPET_CHARS: { kind: "number", fallback: 512 },
  ERROR_FIELD_CHARS: { kind: "number", fallback: 200 },
  ERROR_TYPE_CHARS: { kind: "number", fallback: 40 },
  HOOK_CALLBACK_TIMEOUT_MS: { kind: "number", fallback: 60000 },
  AGENT_RUN_LIMIT: { kind: "number", fallback: 200 },
  CHAT_GATE_CHECK_MS: { kind: "number", fallback: 250 },
});

/**
 * Odczytuje wartości grupy DANACO_SERVICE ze wskazanego źródła środowiska.
 *
 * @param env Opcjonalne źródło zmiennych środowiskowych; przy pominięciu stosowane jest źródło
 *   domyślne modułu konfiguracji.
 * @returns Zestaw wartości progów trybu usługi po zastosowaniu wartości domyślnych.
 */
function readServiceConfig(env?: EnvSource) {
  return readGroup(SERVICE, env);
}

/** Wartości grupy trybu usługi. */
type ServiceConfig = ReturnType<typeof readServiceConfig>;

export { SERVICE, readServiceConfig };
export type { ServiceConfig };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
