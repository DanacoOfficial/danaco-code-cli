// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/programs/index.ts
// Responsibility:   moduł ponownie eksportuje publiczne symbole modułów warstwy połączeń z programami, obejmujące klucze konfiguracji, typy protokołu oraz transportu, klientów transportu, serwer pośredniczący, serwery wbudowane, zasoby, prompty, elicitację, próbkowanie, katalogi robocze, odkrywanie konfiguracji, zakresy, politykę ładowania, limity, narzędzia rejestru, interfejs wiersza poleceń, obsługę OAuth oraz konektory, aby udostępnić je jako jeden spójny punkt wejścia dla pozostałych części produktu.
// Dependencies:     moduł agreguje eksporty modułów warstwy połączeń z programami.
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

export * from "./keys.ts";
export * from "./mcp-keys.ts";
export * from "./mcp-types.ts";
export * from "./transport-types.ts";
export { McpConnectionError, StdioMcpConnection } from "./stdio-client.ts";
export type { StdioServer } from "./stdio-client.ts";
export * from "./transport-http.ts";
export * from "./transport-sse.ts";
export * from "./transport-ws.ts";
export * from "./transport-ide.ts";
export * from "./transport-sdk.ts";
export * from "./proxy.ts";
export * from "./builtin-servers.ts";
export * from "./resources.ts";
export * from "./prompts.ts";
export * from "./elicitation.ts";
export * from "./sampling.ts";
export * from "./roots.ts";
export * from "./config-discovery.ts";
export * from "./scopes.ts";
export * from "./policy.ts";
export * from "./limits.ts";
export * from "./registry-tools.ts";
export * from "./cli.ts";
export {
  authorize,
  buildAuthorizationUrl,
  createPkce,
  createState,
  exchangeCode,
  fileTokenStore,
  loadValidToken,
  memoryTokenStore,
  openTokenStore,
  parseTokenResponse,
  readOAuthConfig,
  redactSecret,
  redactServer,
  redactToken,
  refreshStoredToken,
  tokenExpired,
} from "./oauth.ts";
export * from "./connectors.ts";
export { createConnectorAuth, discoverOAuthServer, parseChallenge, withConnectorAuth } from "./oauth-connector.ts";
export type { ConnectorAuth, ConnectorAuthDeps, ConnectorOAuthOptions, DiscoveredOAuth, InteractiveLogin, OAuthChallenge } from "./oauth-connector.ts";
export { nodeCallbackPort } from "./oauth-callback.ts";
export type { NodeCallbackOptions } from "./oauth-callback.ts";
export { createMcpServer, permissionFor, serveLines } from "./serve.ts";
export type { McpServeOptions, McpServer, McpServerInfo, ServeIo, ServeResponse } from "./serve.ts";

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
