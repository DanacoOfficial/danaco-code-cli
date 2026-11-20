// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0

import type { ToolDefinition } from "../../core/index.ts";
import { sessionAttach } from "./attach.ts";

const tools: readonly ToolDefinition[] = [sessionAttach];

export { tools, sessionAttach };
export type { AttachWorkspace } from "./attach.ts";
export { UploadRegistry, actionInput, WINDOW_CALL } from "./contract.ts";
export type { AttachUpload, AttachSource, AttachEvent, AttachWindow, AttachAction } from "./contract.ts";
export type { MediaAdvisor } from "./inspect.ts";
export { AttachStore } from "./store.ts";
export type { AttachRecord } from "./store.ts";
export { detect } from "./detect.ts";
export type { Category, Detected } from "./detect.ts";
