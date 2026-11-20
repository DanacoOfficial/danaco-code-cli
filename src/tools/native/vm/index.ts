// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0

import type { ToolDefinition } from "../core/index.ts";
import { vmCatalog } from "./catalog.ts";
import { buildPoolTools } from "./factory.ts";

/** Narzędzia programu `vm` dla rejestru zbiorczego: wykaz maszyn i narzędzia pul. */
const tools: readonly ToolDefinition[] = [vmCatalog, ...buildPoolTools()];

export { tools };
export { CLIENT_SERVICE } from "./client.ts";
export type { ClientRequest, ClientResult, VmClient } from "./client.ts";
