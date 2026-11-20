// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0

import type { ToolDefinition } from "../core/index.ts";
import { mediaRead } from "./read.ts";
import { mediaVoice } from "./voice.ts";

const tools: readonly ToolDefinition[] = [mediaRead, mediaVoice];

export { tools, mediaRead, mediaVoice };
export { AREA, PREFIX, SERVICES, readMediaSettings } from "./settings.ts";
export { AssetStore, loadManifest } from "./assets.ts";
export { InProcessBackends, sharedBackends } from "./backends/index.ts";
export type { MediaSettings } from "./settings.ts";
export type * from "./backends/types.ts";
export type * from "./ports.ts";
