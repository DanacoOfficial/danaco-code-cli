// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Model danych orkiestracji: agent, orkiestrator, stopień, grupa, zespół, pętla i pipeline.

import type { Budget } from "../agents/types.ts";

type WorkflowId = string;

/** Identyfikator węzła w postaci "node-" i znaków szesnastkowych. */
type NodeId = string;

type NodeKind = "orchestrator" | "stage" | "agent" | "group" | "team" | "loop" | "pipeline";

type GroupMode = "parallel" | "sequential";

/** Strategia orkiestratora: rozgałęzienie równoległe, pipeline, panel sędziów albo rotacja. */
type OrchestrationStrategy = "fanout" | "pipeline" | "judge-panel" | "round-robin";

type StopConditionKind = "budget" | "turns" | "stall" | "goal" | "dry";

interface StopCondition {
  kind: StopConditionKind;
  value: number | string;
}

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

/** Pętla; `maxIterations` równe zero oznacza brak limitu. */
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

interface Workflow {
  id: WorkflowId;
  root: NodeId;
  nodes: Record<NodeId, WorkflowNode>;
}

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
