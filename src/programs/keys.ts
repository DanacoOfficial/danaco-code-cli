// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł: konfiguracja grupy zmiennych PROGRAMS warstwy połączeń z programami Danaco.
// Odpowiedzialność: moduł definiuje grupę zmiennych środowiskowych PROGRAMS obejmującą ścieżkę
// opcjonalnego pliku konfiguracyjnego, limit czasu nawiązania połączenia, limit czasu pojedynczego
// wywołania, wersję protokołu uzgadnianą z serwerem oraz nazwę i wersję klienta zgłaszane podczas
// inicjalizacji połączenia.
// Zależności: moduł korzysta z funkcji defineGroup modułu config.

import { defineGroup } from "../config/index.ts";
/**
 * Definicja grupy zmiennych środowiskowych PROGRAMS wraz z wartością domyślną każdej zmiennej.
 * Grupa obejmuje ścieżkę opcjonalnego pliku konfiguracyjnego, limit czasu nawiązania połączenia
 * wyrażony w milisekundach, limit czasu pojedynczego wywołania wyrażony w milisekundach, wersję
 * protokołu uzgadnianą z serwerem oraz nazwę i wersję klienta zgłaszane podczas inicjalizacji
 * połączenia.
 */
const PROGRAMS = defineGroup("PROGRAMS", {
  CONFIG: { kind: "optional" },
  CONNECT_TIMEOUT_MS: { kind: "number", fallback: 30000 },
  CALL_TIMEOUT_MS: { kind: "number", fallback: 0 },
  PROTOCOL_VERSION: { kind: "string", fallback: "2025-06-18" },
  CLIENT_NAME: { kind: "string", fallback: "danaco-code" },
  CLIENT_VERSION: { kind: "string", fallback: "1.1.0" },
});
export { PROGRAMS };

// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe produktu Danaco Code udostępniane na warunkach licencji własnościowej;
// redystrybucja oraz modyfikacja bez pisemnej zgody podmiotu uprawnionego są zabronione.
// Wsparcie: support@danaco-group.pl.
// Koniec pliku.
