// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0

import { defineGroup } from "../config/index.ts";
const PLUGINS = defineGroup("PLUGINS", {
  DIRS: { kind: "list", fallback: [] },
  ENABLED: { kind: "list", fallback: [] },
  MARKETPLACES: { kind: "list", fallback: [] },
  CACHE_DIR: { kind: "string", fallback: "~/.danaco/plugins" },
});
const TOKEN_PLUGIN_ROOT = "DANACO_PLUGIN_ROOT";
const TOKEN_PROJECT_DIR = "DANACO_PROJECT_DIR";
const PLUGIN_SUBSTITUTION_TOKENS = [TOKEN_PLUGIN_ROOT, TOKEN_PROJECT_DIR] as const;
const PLUGIN_MEMBER_KEYS = Object.keys(PLUGINS.members);
export { PLUGINS, TOKEN_PLUGIN_ROOT, TOKEN_PROJECT_DIR, PLUGIN_SUBSTITUTION_TOKENS, PLUGIN_MEMBER_KEYS };
