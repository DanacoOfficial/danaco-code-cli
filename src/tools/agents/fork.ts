// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Fork subagenta: dziecko dziedziczy kontekst rozmowy rodzica, lecz nie podnosi jego uprawnień.

import { err, ok } from "../../shared/index.ts";
import type { Result } from "../../shared/index.ts";
import type { AgentSpec } from "../../agents/types.ts";
import type { AgentChildKind, DefinitionPermissionMode } from "../../agents/shared-types.ts";

interface ForkContext {
  messages: readonly unknown[];
  parentDisallowedTools?: readonly string[];
  parentPermissionMode?: DefinitionPermissionMode;
}

const PERMISSION_RANK: readonly DefinitionPermissionMode[] = ["plan", "default", "acceptEdits", "dontAsk", "bypassPermissions"];

function forkChildKind(isFork: boolean): AgentChildKind {
  return isFork ? "fork" : "agent";
}

function clampDisallowedTools(childDisallowed: readonly string[] | undefined, parentDisallowed: readonly string[] | undefined): string[] {
  const out = new Set<string>(childDisallowed ?? []);
  for (const tool of parentDisallowed ?? []) out.add(tool);
  return [...out];
}

function clampPermissionMode(child: DefinitionPermissionMode | undefined, parent: DefinitionPermissionMode | undefined): DefinitionPermissionMode | undefined {
  if (parent === undefined) return child === "bypassPermissions" || child === "dontAsk" ? "default" : child;
  if (child === undefined) return parent;
  return PERMISSION_RANK.indexOf(child) > PERMISSION_RANK.indexOf(parent) ? parent : child;
}

function buildForkSpec(base: AgentSpec, context: ForkContext, enabled: boolean): Result<AgentSpec, string> {
  if (!enabled) return err("Fork subagents are disabled (DANACO_AGENT_FORK_ENABLE=false).");
  const spec: AgentSpec = {
    ...base,
    launchMode: "fork",
    isolation: "inherit",
    disallowedTools: clampDisallowedTools(base.disallowedTools, context.parentDisallowedTools),
  };
  return ok(spec);
}

export { PERMISSION_RANK, buildForkSpec, clampDisallowedTools, clampPermissionMode, forkChildKind };
export type { ForkContext };
