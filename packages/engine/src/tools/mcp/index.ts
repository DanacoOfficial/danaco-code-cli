// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/tools/mcp/index.ts
// Responsibility:   Moduł index.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

/**
 * Moduł: tools/mcp — rejestracja narzędzi zasobów MCP.
 *
 * Odpowiedzialność: moduł buduje listę narzędzi zasobów serwerów MCP na podstawie dostawcy klientów
 * i rejestruje je w rejestrze narzędzi; błąd rejestracji jest zgłaszany jako wyjątek.
 *
 * Zależności: moduł korzysta z rejestru narzędzi oraz z narzędzi zasobów warstwy połączeń z
 * programami.
 *
 * Autor: Danaco Official — Danaco Agent.
 * Wersja: 1.1.0.
 * Licencja: oprogramowanie własnościowe Danaco; wszelkie prawa zastrzeżone.
 */

import type { ToolDefinition, ToolRegistry } from "../tool.ts";
import { resourceTools } from "../../programs/resources.ts";
import type { McpClientProvider } from "../../programs/resources.ts";

/**
 * Dostawca klientów MCP bez serwerów, stosowany, gdy nie podano innego.
 */
const EMPTY_PROVIDER: McpClientProvider = { serverNames: () => [], getClient: () => undefined };

/**
 * Buduje listę narzędzi zasobów serwerów MCP.
 *
 * @param provider Dostawca klientów serwerów MCP.
 * @returns Lista definicji narzędzi.
 */
function mcpTools(provider: McpClientProvider = EMPTY_PROVIDER): ToolDefinition[] {
  return resourceTools(provider);
}

/**
 * Rejestruje narzędzia zasobów serwerów MCP w rejestrze narzędzi.
 *
 * @param registry Rejestr narzędzi.
 * @param provider Dostawca klientów serwerów MCP.
 * @throws Error rejestracji, gdy rejestr odrzuci narzędzie.
 */
function registerMcp(registry: ToolRegistry, provider: McpClientProvider = EMPTY_PROVIDER): void {
  for (const tool of mcpTools(provider)) {
    const outcome = registry.register(tool);
    if (!outcome.ok) throw outcome.error;
  }
}

export { mcpTools, registerMcp, EMPTY_PROVIDER };
export type { McpClientProvider };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
