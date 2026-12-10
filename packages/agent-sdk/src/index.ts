// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/agent-sdk/src/index.ts
// Responsibility:   Publiczny interfejs SDK agenta: query(), tool(), createSdkMcpServer() oraz typy opcji i komunikatów.
// Dependencies:     moduły query, mcp, options.
// Author:           Danaco Official
// Version:          1.1.0
// License:          see the LICENSE file or https://www.danaco-group.pl

export { query } from "./query.ts";
export type { Query, SdkMessage, SdkUserMessage } from "./query.ts";
export { createSdkMcpServer, tool } from "./mcp.ts";
export type { CallToolResult, SdkMcpServer, SdkMcpToolDefinition, ToolCallExtra, ToolContent, ToolInputSchema } from "./mcp.ts";
export type { CanUseTool, CanUseToolContext, ExternalMcpServer, HookCallback, HookContext, HookMatcher, HookOutput, PermissionMode, PermissionResult, QueryOptions, SettingSource } from "./options.ts";

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
