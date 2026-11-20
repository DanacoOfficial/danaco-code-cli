// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0

import type { ToolDefinition } from "../core/index.ts";
import { vmCatalog } from "./catalog.ts";
import { buildPoolTools } from "./factory.ts";

const tools: readonly ToolDefinition[] = [vmCatalog, ...buildPoolTools()];

export { tools };
export { BACKENDS_SERVICE, FORMS, createBackends } from "./backend.ts";
export type { BackendCall, FormCapability, VmBackend, VmBackends, VmForm, VmResult } from "./backend.ts";
export type { OperationName, OperationOf, PointerAction, RenderOptions, RenderRequest, TouchAction, VmOperation, VmRequest } from "./requests.ts";
