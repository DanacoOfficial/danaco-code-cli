// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł: grupa zmiennych konfiguracyjnych oraz tokeny podstawień ścieżek podsystemu pluginów.
// Odpowiedzialność: moduł definiuje grupę zmiennych środowiskowych PLUGINS, obejmującą katalogi
// pluginów wskazane wprost, listę włączeń, źródła marketplace i katalog pamięci podręcznej, a także
// nazwy tokenów podstawień ścieżek wykorzystywane przy scalaniu serwerów MCP dostarczanych przez pluginy.
// Zależności: moduł korzysta z funkcji defineGroup modułu config.

import { defineGroup } from "../config/index.ts";

/**
 * Stała dotyczy: definicja grupy zmiennych środowiskowych PLUGINS sterujących odkrywaniem i włączaniem pluginów.
 * Grupa obejmuje listę katalogów pluginów wskazanych wprost, listę włączeń, listę źródeł marketplace
 * oraz katalog pamięci podręcznej instalacji.
 */
const PLUGINS = defineGroup("PLUGINS", {
  DIRS: { kind: "list", fallback: [] },
  ENABLED: { kind: "list", fallback: [] },
  MARKETPLACES: { kind: "list", fallback: [] },
  CACHE_DIR: { kind: "string", fallback: "" },
});
/**
 * Nazwa tokenu podstawienia wskazującego katalog instalacji pluginu; token jest podstawiany podczas
 * konfiguracji serwerów MCP dostarczanych przez pluginy.
 */
const TOKEN_PLUGIN_ROOT = "DANACO_PLUGIN_ROOT";
/**
 * Nazwa tokenu podstawienia wskazującego katalog bieżącego projektu; token jest podstawiany podczas
 * konfiguracji serwerów MCP dostarczanych przez pluginy.
 */
const TOKEN_PROJECT_DIR = "DANACO_PROJECT_DIR";
/**
 * Stała dotyczy: komplet nazw tokenów podstawień ścieżek rozpoznawanych przy konfiguracji serwerów MCP pluginów.
 */
const PLUGIN_SUBSTITUTION_TOKENS = [TOKEN_PLUGIN_ROOT, TOKEN_PROJECT_DIR] as const;
/**
 * Stała dotyczy: nazwy zmiennych należących do grupy PLUGINS, wyznaczone na podstawie definicji tej grupy.
 */
const PLUGIN_MEMBER_KEYS = Object.keys(PLUGINS.members);
export { PLUGINS, TOKEN_PLUGIN_ROOT, TOKEN_PROJECT_DIR, PLUGIN_SUBSTITUTION_TOKENS, PLUGIN_MEMBER_KEYS };

// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe produktu Danaco Code udostępniane na warunkach licencji własnościowej;
// redystrybucja oraz modyfikacja bez pisemnej zgody podmiotu uprawnionego są zabronione.
// Wsparcie: support@danaco-group.pl.
// Koniec pliku.
