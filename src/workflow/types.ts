// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł typów workflow. Odpowiada za model danych orkiestracji, w którym pojęciami
// pierwszorzędnymi są: agent, orkiestrator, stopień, grupa, zespół, pętla i pipeline.

// --- Identyfikatory, rodzaje węzłów i warunek stopu ---
type WorkflowId = string;
type NodeId = string;
type NodeKind = "orchestrator" | "stage" | "agent" | "group" | "team" | "loop" | "pipeline";
type GroupMode = "parallel" | "sequential";
type OrchestrationStrategy = "fanout" | "pipeline" | "judge-panel" | "round-robin";
type StopConditionKind = "budget" | "turns" | "stall" | "goal" | "dry";

interface StopCondition {
  kind: StopConditionKind;
  value: number | string;
}

// --- Węzeł bazowy i węzły poszczególnych rodzajów ---
interface BaseNode {
  id: NodeId;
  kind: NodeKind;
  label: string;
}

interface AgentNode extends BaseNode {
  kind: "agent";
  role: string;
  modelCode: string;
  degree: number;
  prompt: string;
  budget?: Budget;
  tools?: string[];
}

interface OrchestratorNode extends BaseNode {
  kind: "orchestrator";
  modelCode: string;
  strategy: OrchestrationStrategy;
  children: NodeId[];
}

interface StageNode extends BaseNode {
  kind: "stage";
  degree: number;
  children: NodeId[];
}

interface GroupNode extends BaseNode {
  kind: "group";
  mode: GroupMode;
  members: NodeId[];
}

interface TeamNode extends BaseNode {
  kind: "team";
  roles: string[];
  members: NodeId[];
  shareContext: boolean;
}

interface LoopNode extends BaseNode {
  kind: "loop";
  body: NodeId;
  stop: StopCondition;
  maxIterations: number;
}

interface PipelineNode extends BaseNode {
  kind: "pipeline";
  steps: NodeId[];
}

type WorkflowNode =
  | AgentNode
  | OrchestratorNode
  | StageNode
  | GroupNode
  | TeamNode
  | LoopNode
  | PipelineNode;

// --- Pełny workflow jako korzeń i mapa węzłów ---
interface Workflow {
  id: WorkflowId;
  root: NodeId;
  nodes: Record<NodeId, WorkflowNode>;
}

import type { Budget } from "../agents/types.ts";

export type {
  WorkflowId,
  NodeId,
  NodeKind,
  GroupMode,
  OrchestrationStrategy,
  StopConditionKind,
  StopCondition,
  BaseNode,
  AgentNode,
  OrchestratorNode,
  StageNode,
  GroupNode,
  TeamNode,
  LoopNode,
  PipelineNode,
  WorkflowNode,
  Workflow,
};
