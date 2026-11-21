// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł: klucze konfiguracji połączeń z programami oraz przepływu OAuth.
// Odpowiedzialność: moduł definiuje grupy zmiennych środowiskowych PROGRAMS i PROGRAMS_OAUTH oraz
// udostępnia funkcje ich odczytu do znormalizowanych struktur ustawień. Grupa PROGRAMS obejmuje górny
// limit liczby tokenów wyniku, nazwę pliku konfiguracyjnego projektu, przełączniki i listy serwerów
// projektu, listy serwerów dozwolonych i zabronionych, ścieżkę magazynu zatwierdzeń, listę serwerów
// wbudowanych, opcjonalny adres serwera pośredniczącego, adres i rodzaj transportu wbudowanego serwera
// programów Danaco oraz listę skutków ubocznych dopuszczonych w trybie serwera MCP (domyślnie wyłącznie
// odczyt); grupa PROGRAMS_OAUTH obejmuje port wywołania zwrotnego, adres metadanych klienta, sekret
// klienta oraz ścieżkę magazynu tokenów.
// Zależności: moduł korzysta z funkcji defineGroup i readGroup oraz z typów EnvSource i Values modułu config.

import { defineGroup, readGroup } from "../config/index.ts";
import type { EnvSource, Values } from "../config/index.ts";

/**
 * Ta definicja opisuje grupę zmiennych środowiskowych PROGRAMS z ustawieniami odkrywania i polityki
 * serwerów programowych wraz z wartością domyślną każdej zmiennej. Zmienna SERVE_ALLOW
 * (DANACO_PROGRAMS_SERVE_ALLOW) wylicza oddzielone przecinkami skutki uboczne (read, write, exec, network),
 * które polecenie `mcp serve` dopuszcza bez pytania, a wartość `none` wyłącza wszystkie skutki. Zmienna
 * DANACO_MCP_URL (DANACO_PROGRAMS_DANACO_MCP_URL) wskazuje punkt dostępu wbudowanego serwera programów
 * Danaco, a zmienna DANACO_MCP_TRANSPORT określa rodzaj jego transportu (streamable-http albo sse).
 */
const PROGRAMS_MCP = defineGroup("PROGRAMS", {
  MAX_OUTPUT_TOKENS: { kind: "number", fallback: 0 },
  PROJECT_CONFIG_NAME: { kind: "string", fallback: ".mcp.json" },
  ENABLE_ALL_PROJECT: { kind: "boolean", fallback: false },
  ENABLED_JSON_SERVERS: { kind: "list", fallback: [] },
  DISABLED_JSON_SERVERS: { kind: "list", fallback: [] },
  ALLOWED_SERVERS: { kind: "list", fallback: [] },
  DENIED_SERVERS: { kind: "list", fallback: [] },
  APPROVALS_STORE: { kind: "string", fallback: "~/.danaco/mcp-approvals.json" },
  BUILTIN_SERVERS: { kind: "list", fallback: [] },
  PROXY_URL: { kind: "optional" },
  DANACO_MCP_URL: { kind: "optional" },
  DANACO_MCP_TRANSPORT: { kind: "string", fallback: "streamable-http" },
  SERVE_ALLOW: { kind: "list", fallback: ["read"] },
});

/**
 * Ta definicja opisuje grupę zmiennych środowiskowych PROGRAMS_OAUTH z ustawieniami przepływu OAuth
 * wraz z wartością domyślną każdej zmiennej.
 */
const PROGRAMS_OAUTH = defineGroup("PROGRAMS_OAUTH", {
  CALLBACK_PORT: { kind: "number", fallback: 0 },
  CLIENT_METADATA_URL: { kind: "optional" },
  CLIENT_SECRET: { kind: "optional" },
  TOKEN_STORE: { kind: "string", fallback: "~/.danaco/mcp-tokens.json" },
});

/** Ten typ opisuje znormalizowaną strukturę ustawień odczytanych z grupy PROGRAMS. */
type ProgramsMcpSettings = Values<typeof PROGRAMS_MCP.members>;
/** Ten typ opisuje znormalizowaną strukturę ustawień odczytanych z grupy PROGRAMS_OAUTH. */
type ProgramsOauthSettings = Values<typeof PROGRAMS_OAUTH.members>;

/**
 * Odczytuje grupę PROGRAMS z podanego źródła środowiska i zwraca znormalizowaną strukturę ustawień.
 *
 * @param env Źródło zmiennych środowiskowych, z którego odczytywane są wartości grupy PROGRAMS.
 * @returns Struktura ProgramsMcpSettings z ustawieniami odkrywania i polityki serwerów programowych.
 */
function readProgramsMcp(env: EnvSource): ProgramsMcpSettings {
  return readGroup(PROGRAMS_MCP, env);
}

/**
 * Odczytuje grupę PROGRAMS_OAUTH z podanego źródła środowiska i zwraca znormalizowaną strukturę ustawień.
 *
 * @param env Źródło zmiennych środowiskowych, z którego odczytywane są wartości grupy PROGRAMS_OAUTH.
 * @returns Struktura ProgramsOauthSettings z ustawieniami przepływu OAuth.
 */
function readProgramsOauth(env: EnvSource): ProgramsOauthSettings {
  return readGroup(PROGRAMS_OAUTH, env);
}

export { PROGRAMS_MCP, PROGRAMS_OAUTH, readProgramsMcp, readProgramsOauth };
export type { ProgramsMcpSettings, ProgramsOauthSettings };

// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe produktu Danaco Code udostępniane na warunkach licencji własnościowej;
// redystrybucja oraz modyfikacja bez pisemnej zgody podmiotu uprawnionego są zabronione.
// Wsparcie: support@danaco-group.pl.
// Koniec pliku.
