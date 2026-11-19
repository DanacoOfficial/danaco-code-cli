// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Pominięcie hooków z zasadą (`DANACO_SKIPPED_HOOKS`).

import { defineGroup, readGroup } from "../../config/index.ts";
import type { EnvSource } from "../../config/index.ts";

const SKIPPED = defineGroup("SKIPPED", {
  HOOKS: { kind: "list", fallback: [] },
});

const SUBAGENT_START = "SubagentStart";

const RULE_ENTRY_SUFFIX = ":rule";

function skippedEntries(env: EnvSource): string[] {
  return readGroup(SKIPPED, env).HOOKS;
}

function ruleSkipped(name: string, event: string, env: EnvSource): boolean {
  const entries = skippedEntries(env);
  return event !== SUBAGENT_START && (entries.includes(name) || entries.includes(name + RULE_ENTRY_SUFFIX));
}

export { SKIPPED, skippedEntries, ruleSkipped };
