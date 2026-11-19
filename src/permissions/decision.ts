// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Kształt decyzji bramki uprawnień (zezwól, zapytaj, odmów, przepuść) wraz z powodem, sugestiami i
// aktualizacjami uprawnień oraz konstruktory decyzji.

import type { PermissionMode } from "./modes.ts";
import type { PermissionRule, PermissionSuggestion, PermissionUpdate } from "./types.ts";

type PermissionBehavior = "allow" | "ask" | "deny" | "passthrough";

/** Rodzaj `scope` to zakres katalogów, `policy` to ustawienie polityki, `mcp` to serwer MCP. */
type PermissionReasonType = "mode" | "rule" | "hook" | "safetyCheck" | "scope" | "policy" | "mcp" | "default";

interface PermissionReason {
  type: PermissionReasonType;
  detail?: string;
  mode?: PermissionMode;
  rule?: PermissionRule;
}

/** Pole `suggestions` niesie podpowiedzi tekstowe, a `permissionSuggestions` typowane sugestie. */
interface PermissionDecision {
  behavior: PermissionBehavior;
  reason: PermissionReason;
  updatedInput?: unknown;
  suggestions?: string[];
  permissionSuggestions?: PermissionSuggestion[];
  updatedPermissions?: PermissionUpdate[];
  suppressAlwaysAllowRule?: boolean;
  checkIncomplete?: boolean;
  blockedPath?: string;
  forwardToParent?: boolean;
}

interface AskOptions {
  suggestions?: string[];
  permissionSuggestions?: PermissionSuggestion[];
  suppressAlwaysAllowRule?: boolean;
  checkIncomplete?: boolean;
  blockedPath?: string;
  forwardToParent?: boolean;
}

interface DenyOptions {
  suggestions?: string[];
  blockedPath?: string;
}

function reason(type: PermissionReasonType, detail?: string): PermissionReason {
  return detail === undefined ? { type } : { type, detail };
}

function modeReason(mode: PermissionMode, detail?: string): PermissionReason {
  return { ...reason("mode", detail), mode };
}

function ruleReason(rule: PermissionRule, detail?: string): PermissionReason {
  return { ...reason("rule", detail), rule };
}

function allow(why: PermissionReason, updatedInput?: unknown, updatedPermissions?: PermissionUpdate[]): PermissionDecision {
  return {
    behavior: "allow",
    reason: why,
    ...(updatedInput !== undefined ? { updatedInput } : {}),
    ...(updatedPermissions !== undefined ? { updatedPermissions } : {}),
  };
}

function ask(why: PermissionReason, options: AskOptions = {}): PermissionDecision {
  return { behavior: "ask", reason: why, ...options };
}

function deny(why: PermissionReason, options: DenyOptions = {}): PermissionDecision {
  return { behavior: "deny", reason: why, ...options };
}

function passthrough(why: PermissionReason): PermissionDecision {
  return { behavior: "passthrough", reason: why };
}

export { reason, modeReason, ruleReason, allow, ask, deny, passthrough };
export type {
  PermissionBehavior,
  PermissionReasonType,
  PermissionReason,
  PermissionDecision,
  AskOptions,
  DenyOptions,
};
