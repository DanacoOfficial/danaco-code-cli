// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/tools/native/sub-assist/shared/profile.ts
// Responsibility:   Moduł profile.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0
// License:          see the LICENSE file or https://www.danaco-group.pl

import { ToolError } from "../../core/index.ts";
import type { SideEffects } from "../../core/index.ts";

type AssistantId = "subprom" | "subcor" | "subver";
type AssistantKind = "on_demand" | "guard";
type GuardDriver = "parallel" | "turn_end";
type GuardMode = "watch" | "on_demand";
type GuardAutonomy = "auto" | "consent";
type InterventionType = "correction" | "stop" | "rollback" | "escalation";

/** Pozycja zestawu narzędzi; `commands` ogranicza narzędzie do wymienionych poleceń. */
interface ToolGrant {
  name: string;
  commands?: readonly string[];
}

/** Ustawienia guard asystenta nadzorującego; wartości trybów są domyślne i zmienia je wyłącznie Operator. */
interface GuardProfile {
  driver: GuardDriver;
  mode: GuardMode;
  autonomy: GuardAutonomy;
  /** To uprawnienie do rejestru ustaleń: zapis propozycji modelu albo sam odczyt. */
  ledger: "write" | "read";
  /** Czy asystent egzekwuje reguły deterministyczne rejestru na każdym zdarzeniu. */
  rules: boolean;
  focus: string;
}

/** To profil asystenta: jedyne miejsce definicji modelu, limitu odpowiedzi, plików sterujących, narzędzi i uprawnień. */
interface AssistantProfile {
  id: AssistantId;
  tool: string;
  title: string;
  kind: AssistantKind;
  /** Jedyny model asystenta; nie ma odpowiednika w parametrach, zmiennych ani ustawieniach. */
  model: string;
  maxTokens: number;
  systemFile: string;
  skillFile: string;
  toolset: readonly ToolGrant[];
  permissions: readonly SideEffects[];
  guard: GuardProfile | null;
}

/** To narzędzia uruchamiające agentów: wykluczone twardo, niezależnie od konfiguracji zestawu. */
const AGENT_TOOLS: readonly string[] = ["AgentStart", "AgentSend", "AgentWorkflow", "AgentReview", "AgentMerge", "TaskDispatch"];
/** To narzędzia edycji plików i repozytorium oraz wykonania poleceń: wykluczone twardo. */
const EDIT_TOOLS: readonly string[] = ["Write", "Edit", "NotebookEdit", "Delete", "CodeRename", "GitCommit", "GitStage", "Bash", "PowerShell", "ProgramsRun"];
/** Nazwy własnych narzędzi programu; asystent nie steruje asystentem. */
const ASSISTANT_TOOLS: readonly string[] = ["SubpromAssist", "SubcorAssist", "SubverAssist"];

const CHECK_TOOLS: readonly ToolGrant[] = ["Read", "SearchFile", "SearchContent", "Stat", "SearchCode", "Lsp", "GitStatus", "GitDiff", "GitLog", "GitShow", "Status", "TaskList", "TaskGet"].map((name) => ({ name }));
const ROLLBACK_GRANTS: readonly ToolGrant[] = [{ name: "Undo" }, { name: "GitCheckpoint", commands: ["create", "list", "compare", "restore"] }];

const SUBPROM: AssistantProfile = {
  id: "subprom",
  tool: "SubpromAssist",
  title: "asystent promptu",
  kind: "on_demand",
  model: "claude-haiku-5-5",
  maxTokens: 1500,
  systemFile: "prompts/subprom-assist.md",
  skillFile: "skills/subprom-assist/SKILL.md",
  toolset: [...CHECK_TOOLS, { name: "Fetch" }, { name: "SearchWeb" }],
  permissions: ["read", "network"],
  guard: null,
};

const SUBCOR: AssistantProfile = {
  id: "subcor",
  tool: "SubcorAssist",
  title: "asystent koordynator",
  kind: "guard",
  model: "claude-fable-5-2",
  maxTokens: 600,
  systemFile: "coordinator/prompts/subcor-assist.md",
  skillFile: "coordinator/skills/subcor-assist/SKILL.md",
  toolset: [
    ...CHECK_TOOLS,
    { name: "TaskCreate" },
    { name: "TaskUpdate" },
    { name: "Work", commands: ["list", "status", "output", "result", "stop"] },
    { name: "PromptQuery", commands: ["count", "list", "show", "add", "move", "first", "last", "swap", "order"] },
    { name: "SessionCost" },
    ...ROLLBACK_GRANTS,
  ],
  permissions: ["read", "write", "exec"],
  guard: { driver: "parallel", mode: "watch", autonomy: "auto", ledger: "write", rules: true, focus: "proces: zgodność z procedurą, zakresem i decyzjami Operatora" },
};

const SUBVER: AssistantProfile = {
  id: "subver",
  tool: "SubverAssist",
  title: "asystent weryfikator",
  kind: "guard",
  model: "claude-opus-5-5",
  maxTokens: 800,
  systemFile: "verifier/prompts/subver-assist.md",
  skillFile: "verifier/skills/subver-assist/SKILL.md",
  toolset: [...CHECK_TOOLS, { name: "TestRun" }, { name: "TestGate" }, { name: "CodeAnalyze" }, { name: "EvidenceVerify" }, { name: "GitReview" }, { name: "SessionAudit" }, ...ROLLBACK_GRANTS],
  permissions: ["read", "write", "exec"],
  guard: { driver: "turn_end", mode: "watch", autonomy: "auto", ledger: "read", rules: true, focus: "wynik: pokrycie twierdzeń dowodami i zgodność raportu końcowego ze stanem faktycznym" },
};

const PROFILES: Readonly<Record<AssistantId, AssistantProfile>> = { subprom: SUBPROM, subcor: SUBCOR, subver: SUBVER };
const ASSISTANT_IDS: readonly AssistantId[] = ["subprom", "subcor", "subver"];

function profileOf(id: AssistantId): AssistantProfile {
  return PROFILES[id];
}

/** Profil narzędzia o podanej nazwie; nazwa spoza programu jest błędem. */
function profileOfTool(tool: string): AssistantProfile {
  const found = ASSISTANT_IDS.map(profileOf).find((profile) => profile.tool === tool);
  if (found === undefined) throw new ToolError("internal", "Narzędzie " + tool + " nie ma profilu asystenta.");
  return found;
}

function guardOf(profile: AssistantProfile): GuardProfile {
  if (profile.guard === null) throw new ToolError("internal", "Profil " + profile.id + " nie jest profilem asystenta nadzorującego.");
  return profile.guard;
}

/** To wykluczenie twarde: agenci, edycja, wykonanie poleceń i własne narzędzia asystentów. */
function isForbiddenTool(name: string): boolean {
  return name.startsWith("Agent") || AGENT_TOOLS.includes(name) || EDIT_TOOLS.includes(name) || ASSISTANT_TOOLS.includes(name);
}

function grantOf(profile: AssistantProfile, name: string): ToolGrant | null {
  if (isForbiddenTool(name)) return null;
  return profile.toolset.find((grant) => grant.name === name) ?? null;
}

/** Powód odmowy wywołania narzędzia przez asystenta albo `null`, gdy wywołanie mieści się w profilu. */
function denialReason(profile: AssistantProfile, name: string, input: Record<string, unknown>): string | null {
  if (isForbiddenTool(name)) return "narzędzie " + name + " jest wykluczone dla asystentów";
  const grant = grantOf(profile, name);
  if (grant === null) return "narzędzie " + name + " jest spoza zestawu asystenta";
  if (grant.commands === undefined) return null;
  const command = typeof input["action"] === "string" ? input["action"] : "";
  return grant.commands.includes(command) ? null : "polecenie " + (command === "" ? "domyślne" : command) + " narzędzia " + name + " jest poza uprawnieniami asystenta";
}

export { AGENT_TOOLS, EDIT_TOOLS, ASSISTANT_TOOLS, ASSISTANT_IDS, PROFILES, profileOf, profileOfTool, guardOf, isForbiddenTool, grantOf, denialReason };
export type { AssistantId, AssistantKind, GuardDriver, GuardMode, GuardAutonomy, InterventionType, ToolGrant, GuardProfile, AssistantProfile };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
