// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/programs/mcp-keys.ts
// Responsibility:   moduł definiuje grupy zmiennych środowiskowych PROGRAMS i PROGRAMS_OAUTH oraz udostępnia funkcje ich odczytu do znormalizowanych struktur ustawień. Grupa PROGRAMS obejmuje górny limit liczby tokenów wyniku, nazwę pliku konfiguracyjnego projektu, przełączniki i listy serwerów projektu, listy serwerów dozwolonych i zabronionych, ścieżkę magazynu zatwierdzeń, listę serwerów wbudowanych, opcjonalny adres serwera pośredniczącego, adres i rodzaj transportu wbudowanego serwera programów Danaco oraz listę skutków ubocznych dopuszczonych w trybie serwera MCP (domyślnie wyłącznie odczyt); grupa PROGRAMS_OAUTH obejmuje port wywołania zwrotnego, adres metadanych klienta, sekret klienta oraz ścieżkę magazynu tokenów.
// Dependencies:     moduł korzysta z funkcji defineGroup i readGroup oraz z typów EnvSource i Values modułu config.
// Author:           Danaco Official
// Version:          1.1.0
// License:          see the LICENSE file or https://www.danaco-group.pl

import { defineGroup, readGroup } from "@danaco-code-cli/config/index.ts";
import type { EnvSource, Values } from "@danaco-code-cli/config/index.ts";

/**
 * Ta definicja opisuje grupę zmiennych środowiskowych PROGRAMS z ustawieniami odkrywania i polityki
 * serwerów programowych wraz z wartością domyślną każdej zmiennej. Zmienna SERVE_ALLOW
 * (DANACO_CODE_CLI_PROGRAMS_SERVE_ALLOW) wylicza oddzielone przecinkami skutki uboczne (read, write, exec, network),
 * które polecenie `mcp serve` dopuszcza bez pytania, a wartość `none` wyłącza wszystkie skutki.
 */
const PROGRAMS_MCP = defineGroup("PROGRAMS", {
  MAX_OUTPUT_TOKENS: { kind: "number", fallback: 0 },
  PROJECT_CONFIG_NAME: { kind: "string", fallback: ".mcp.json" },
  ENABLE_ALL_PROJECT: { kind: "boolean", fallback: false },
  ENABLED_JSON_SERVERS: { kind: "list", fallback: [] },
  DISABLED_JSON_SERVERS: { kind: "list", fallback: [] },
  ALLOWED_SERVERS: { kind: "list", fallback: [] },
  DENIED_SERVERS: { kind: "list", fallback: [] },
  APPROVALS_STORE: { kind: "string", fallback: "" },
  BUILTIN_SERVERS: { kind: "list", fallback: [] },
  PROXY_URL: { kind: "optional" },
  SERVE_ALLOW: { kind: "list", fallback: ["read"] },
  // Konfiguracje serwerów z flagi --mcp-config: tablica JSON ścieżek plików albo tekstów JSON; ustawia je CLI.
  FLAG_CONFIGS: { kind: "string", fallback: "" },
  // Flaga --strict-mcp-config: sesja używa wyłącznie serwerów z FLAG_CONFIGS.
  STRICT_CONFIG: { kind: "boolean", fallback: false },
});

/**
 * Ta definicja opisuje grupę zmiennych środowiskowych PROGRAMS_OAUTH z ustawieniami przepływu OAuth
 * wraz z wartością domyślną każdej zmiennej.
 */
const PROGRAMS_OAUTH = defineGroup("PROGRAMS_OAUTH", {
  CALLBACK_PORT: { kind: "number", fallback: 0 },
  CLIENT_METADATA_URL: { kind: "optional" },
  CLIENT_SECRET: { kind: "optional" },
  TOKEN_STORE: { kind: "string", fallback: "" },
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

/**
 * Odczytuje konfiguracje serwerów podane flagą `--mcp-config`. Każda pozycja to ścieżka pliku albo tekst JSON;
 * wartość niebędąca tablicą tekstów JSON daje pustą listę.
 *
 * @param env Źródło zmiennych środowiskowych.
 * @returns Lista ścieżek plików i tekstów JSON w kolejności flag.
 */
function flagConfigs(env: EnvSource): string[] {
  const raw = readProgramsMcp(env).FLAG_CONFIGS;
  if (raw.trim() === "") return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === "string" && item.trim() !== "") : [];
  } catch {
    return [];
  }
}

/**
 * Przenosi flagi `--mcp-config` i `--strict-mcp-config` do zmiennych grupy PROGRAMS, które czyta sesja (także sesja
 * w procesie potomnym). Bez flag środowisko wraca bez zmian.
 *
 * @param env Źródło zmiennych środowiskowych.
 * @param configs Wartości flag `--mcp-config` w kolejności podania.
 * @param strict Prawda, gdy podano `--strict-mcp-config`.
 * @returns Środowisko z ustawionymi zmiennymi flag.
 */
function withMcpConfigFlags(env: EnvSource, configs: readonly string[], strict: boolean): EnvSource {
  if (configs.length === 0 && !strict) return env;
  return {
    ...env,
    ...(configs.length > 0 ? { DANACO_CODE_CLI_PROGRAMS_FLAG_CONFIGS: JSON.stringify(configs) } : {}),
    ...(strict ? { DANACO_CODE_CLI_PROGRAMS_STRICT_CONFIG: "true" } : {}),
  };
}

export { PROGRAMS_MCP, PROGRAMS_OAUTH, flagConfigs, readProgramsMcp, readProgramsOauth, withMcpConfigFlags };
export type { ProgramsMcpSettings, ProgramsOauthSettings };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
