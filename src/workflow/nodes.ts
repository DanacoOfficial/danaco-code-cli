// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł fabryk węzłów workflow. Odpowiada za tworzenie węzłów każdego rodzaju z nadanym
// identyfikatorem: agent, orkiestrator, stopień, grupa, zespół, pętla i pipeline.

import { makeNodeId } from "./tree.ts";
import type { Budget } from "../agents/types.ts";
import type {
  AgentNode,
  GroupMode,
  GroupNode,
  LoopNode,
  NodeId,
  OrchestratorNode,
  PipelineNode,
  StageNode,
  StopCondition,
  TeamNode,
} from "./types.ts";
import type { OrchestrationStrategy } from "./types.ts";

// --- Opcje agenta i fabryka węzła agenta ---
/** Opcje węzła agenta: budżet i zawężony zestaw narzędzi. */
interface AgentOptions {
  budget?: Budget;
  tools?: string[];
}

/**
 * Tworzy węzeł agenta z rolą, modelem, stopniem i promptem; budżet i narzędzia dokłada opcjonalnie.
 */
function makeAgent(
  label: string,
  role: string,
  modelCode: string,
  degree: number,
  prompt: string,
  options: AgentOptions = {},
): AgentNode {
  return {
    id: makeNodeId(),
    kind: "agent",
    label,
    role,
    modelCode,
    degree,
    prompt,
    ...(options.budget !== undefined ? { budget: options.budget } : {}),
    ...(options.tools !== undefined ? { tools: options.tools } : {}),
  };
}

// --- Fabryki węzłów złożonych ---
/** Tworzy węzeł orkiestratora z modelem, strategią i listą węzłów podrzędnych. */
function makeOrchestrator(
  label: string,
  modelCode: string,
  strategy: OrchestrationStrategy,
  children: NodeId[],
): OrchestratorNode {
  return { id: makeNodeId(), kind: "orchestrator", label, modelCode, strategy, children };
}

/** Tworzy węzeł stopnia z numerem stopnia i listą dzieci. */
function makeStage(label: string, degree: number, children: NodeId[]): StageNode {
  return { id: makeNodeId(), kind: "stage", label, degree, children };
}

/** Tworzy węzeł grupy z trybem wykonania i listą składowych. */
function makeGroup(label: string, members: NodeId[], mode: GroupMode): GroupNode {
  return { id: makeNodeId(), kind: "group", label, members, mode };
}

/** Tworzy węzeł zespołu z listą składowych, rolami i informacją o dzieleniu kontekstu. */
function makeTeam(
  label: string,
  members: NodeId[],
  roles: string[],
  shareContext: boolean,
): TeamNode {
  return { id: makeNodeId(), kind: "team", label, members, roles, shareContext };
}

/** Tworzy węzeł pętli z ciałem, warunkiem stopu i limitem iteracji (domyślnie bez limitu). */
function makeLoop(label: string, body: NodeId, stop: StopCondition, maxIterations = 0): LoopNode {
  return { id: makeNodeId(), kind: "loop", label, body, stop, maxIterations };
}

/** Tworzy węzeł pipeline z uporządkowaną listą kroków. */
function makePipeline(label: string, steps: NodeId[]): PipelineNode {
  return { id: makeNodeId(), kind: "pipeline", label, steps };
}

export { makeAgent, makeOrchestrator, makeStage, makeGroup, makeTeam, makeLoop, makePipeline };
export type { AgentOptions };
