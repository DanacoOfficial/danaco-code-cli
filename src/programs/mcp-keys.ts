// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Klucze konfiguracji MCP w przestrzeni DANACO_*: zakresy serwerów projektu, polityka serwerów,
// limit wyniku oraz przepływ OAuth. Wpisy są odwzorowane w rejestrze zmiennych Code CLI (sektor config).

import { defineGroup, readGroup } from "../config/index.ts";
import type { EnvSource, Values } from "../config/index.ts";

const PROGRAMS_MCP = defineGroup("PROGRAMS", {
  MAX_OUTPUT_TOKENS: { kind: "number", fallback: 0 },
  PROJECT_CONFIG_NAME: { kind: "string", fallback: ".mcp.json" },
  ENABLE_ALL_PROJECT: { kind: "boolean", fallback: false },
  ENABLED_JSON_SERVERS: { kind: "list", fallback: [] },
  DISABLED_JSON_SERVERS: { kind: "list", fallback: [] },
  ALLOWED_SERVERS: { kind: "list", fallback: [] },
  DENIED_SERVERS: { kind: "list", fallback: [] },
  APPROVALS_STORE: { kind: "string", fallback: "~/.danaco/mcp-approvals.json" },
  BUILTIN_SERVERS: { kind: "list", fallback: [] },
  PROXY_URL: { kind: "optional" },
});

const PROGRAMS_OAUTH = defineGroup("PROGRAMS_OAUTH", {
  CALLBACK_PORT: { kind: "number", fallback: 0 },
  CLIENT_METADATA_URL: { kind: "optional" },
  CLIENT_SECRET: { kind: "optional" },
  TOKEN_STORE: { kind: "string", fallback: "~/.danaco/mcp-tokens.json" },
});

type ProgramsMcpSettings = Values<typeof PROGRAMS_MCP.members>;
type ProgramsOauthSettings = Values<typeof PROGRAMS_OAUTH.members>;

function readProgramsMcp(env: EnvSource): ProgramsMcpSettings {
  return readGroup(PROGRAMS_MCP, env);
}

function readProgramsOauth(env: EnvSource): ProgramsOauthSettings {
  return readGroup(PROGRAMS_OAUTH, env);
}

export { PROGRAMS_MCP, PROGRAMS_OAUTH, readProgramsMcp, readProgramsOauth };
export type { ProgramsMcpSettings, ProgramsOauthSettings };
