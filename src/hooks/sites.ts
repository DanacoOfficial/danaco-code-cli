// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0

/** Nazwa punktu rozszerzenia. */
type HookSite = string;

const CORE_SITES: readonly string[] = [
  "tool.describe",
  "prompt.compose",
  "prompt.context",
  "turn.start",
  "turn.complete",
  "attribution.text",
  "command.describe",
  "config.describe",
  "session.receive",
  "session.compact",
];

function isCoreSite(value: string): boolean {
  return CORE_SITES.includes(value);
}

export { CORE_SITES, isCoreSite };
export type { HookSite };
