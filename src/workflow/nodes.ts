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
interface AgentOptions {
  budget?: Budget;
  tools?: string[];
}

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
function makeOrchestrator(
  label: string,
  modelCode: string,
  strategy: OrchestrationStrategy,
  children: NodeId[],
): OrchestratorNode {
  return { id: makeNodeId(), kind: "orchestrator", label, modelCode, strategy, children };
}

function makeStage(label: string, degree: number, children: NodeId[]): StageNode {
  return { id: makeNodeId(), kind: "stage", label, degree, children };
}

function makeGroup(label: string, members: NodeId[], mode: GroupMode): GroupNode {
  return { id: makeNodeId(), kind: "group", label, members, mode };
}

function makeTeam(label: string, members: NodeId[], roles: string[], shareContext: boolean): TeamNode {
  return { id: makeNodeId(), kind: "team", label, members, roles, shareContext };
}

function makeLoop(label: string, body: NodeId, stop: StopCondition, maxIterations = 0): LoopNode {
  return { id: makeNodeId(), kind: "loop", label, body, stop, maxIterations };
}

function makePipeline(label: string, steps: NodeId[]): PipelineNode {
  return { id: makeNodeId(), kind: "pipeline", label, steps };
}

export { makeAgent, makeOrchestrator, makeStage, makeGroup, makeTeam, makeLoop, makePipeline };
export type { AgentOptions };
