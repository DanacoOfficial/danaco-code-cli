// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Typy poleceń „/” Danaco Code. Polecenie otrzymuje migawkę stanu sesji i zwraca tekst oraz
// opcjonalny efekt wykonywany przez hosta, bez dostępu do rdzenia Code CLI.

import type { WorkPanelAction } from "../view/work-panel.ts";
import type { CacheInspection } from "../cache/inspection.ts";

type RewindMode = "both" | "conversation" | "code";

/** Rodzaj polecenia: lokalne wykonuje host, promptowe rozwija się w treść dla modelu. */
type CommandKind = "local" | "prompt";

/** Efekt zlecany hostowi; sposób realizacji zależy od trybu uruchomienia. */
type CommandEffect =
  | { kind: "none" }
  | { kind: "clear" }
  | { kind: "compact"; instructions: string }
  | { kind: "quit" }
  | { kind: "setModel"; model: string }
  | { kind: "setPermissionMode"; mode: string }
  | { kind: "resume"; sessionId?: string }
  | { kind: "openConfig" }
  | { kind: "sendPrompt"; prompt: string }
  | { kind: "setEffort"; level: string }
  | { kind: "setAutoCompact"; tokens: number }
  | { kind: "rename"; title: string }
  | { kind: "addDir"; path: string }
  | { kind: "setCwd"; path: string }
  | { kind: "export"; path: string }
  | { kind: "copy" }
  | { kind: "setTheme"; theme: string }
  | { kind: "setOutputStyle"; style: string }
  | { kind: "openView"; view: string }
  | { kind: "workPanel"; action: WorkPanelAction }
  | { kind: "toggle"; feature: string }
  | { kind: "reload"; target: string }
  | { kind: "setGoal"; goal: string }
  | { kind: "restart" }
  | { kind: "rewind"; turn?: number; mode?: RewindMode }
  | { kind: "branch"; title?: string }
  | { kind: "fork"; prompt?: string }
  | { kind: "subtask"; prompt: string }
  | { kind: "review" }
  | { kind: "setColor"; color: string }
  | { kind: "setRenderer"; renderer: string }
  | { kind: "importFile"; path: string }
  | { kind: "manageMcp"; action: string; server: string }
  | { kind: "editMemory"; scope: string }
  | { kind: "operatorTool"; tool: string; input: Record<string, unknown>; window?: string }
  | { kind: "memory"; action: MemoryAction };

type MemoryAction =
  | { kind: "show" }
  | { kind: "add"; scope: "project" | "user" | "session"; text: string; type?: string }
  | { kind: "forget"; id: string }
  | { kind: "mode"; mode: "on" | "off" | "pause" | "resume" | "toggle" };

interface CommandResult {
  text: string;
  view?: unknown;
  effect?: CommandEffect;
}

interface McpServerInfo {
  name: string;
  status: string;
  scope?: string;
  toolCount?: number;
}

interface HookConfigInfo {
  event: string;
  command: string;
  source?: string;
  matcher?: string;
}

interface MemoryFileInfo {
  path: string;
  scope: string;
}

interface SkillInfo {
  name: string;
  source?: string;
  description?: string;
}

/** Migawka stanu sesji tylko do odczytu; zmianę stanu zleca się przez efekt. */
interface CommandContext {
  model: string;
  permissionMode: string;
  cwd: string;
  sessionId: string;
  danacoVersion: string;
  protocolVersion: string;
  tools: string[];
  skills: string[];
  slashCommands: string[];
  mcpServers: { name: string; status: string }[];
  memoryFiles: string[];
  hooks: string[];
  mcpServersConfigured?: McpServerInfo[];
  hooksConfigured?: HookConfigInfo[];
  memoryFilesManaged?: MemoryFileInfo[];
  skillsManaged?: SkillInfo[];
  models: { code: string; label: string }[];
  costUsd: number;
  turns: number;
  contextTokens: number;
  contextLimit: number;
  cache?: CacheInspection | undefined;
  context?: ContextSnapshot;
}

interface ContextSnapshot {
  autoCompactWindow: number;
  source: string;
  threshold: number;
  autoCompactEnabled: boolean;
  level: "ok" | "warn" | "compact" | "blocked";
  indicator: string | undefined;
  notice: string | undefined;
}

interface Command {
  name: string;
  aliases: string[];
  description: string;
  argumentHint: string;
  kind: CommandKind;
  run(args: string, context: CommandContext): CommandResult | Promise<CommandResult>;
}

export type {
  CommandKind,
  CommandEffect,
  CommandResult,
  CommandContext,
  ContextSnapshot,
  Command,
  McpServerInfo,
  HookConfigInfo,
  MemoryAction,
  MemoryFileInfo,
  RewindMode,
  SkillInfo,
};
