// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł typów workflow. Odpowiada za model danych orkiestracji, w którym pojęciami pierwszorzędnymi
// są agent, orkiestrator, stopień, grupa, zespół, pętla i pipeline.

import type { Budget } from "../agents/types.ts";

// --- Identyfikatory, rodzaje węzłów i warunek stopu ---
/** Identyfikator workflow w postaci "wf-" i znaków szesnastkowych. */
type WorkflowId = string;

/** Identyfikator węzła workflow w postaci "node-" i znaków szesnastkowych. */
type NodeId = string;

/** Rodzaj węzła: orkiestrator, stopień, agent, grupa, zespół, pętla albo pipeline. */
type NodeKind = "orchestrator" | "stage" | "agent" | "group" | "team" | "loop" | "pipeline";

/** Tryb wykonania grupy: równolegle albo sekwencyjnie. */
type GroupMode = "parallel" | "sequential";

/** Strategia orkiestratora: wachlarz, pipeline, panel sędziów albo rotacja. */
type OrchestrationStrategy = "fanout" | "pipeline" | "judge-panel" | "round-robin";

/** Rodzaj warunku stopu pętli: budżet, tury, zastój, cel albo wyczerpanie. */
type StopConditionKind = "budget" | "turns" | "stall" | "goal" | "dry";

/** Warunek stopu pętli: rodzaj i jego wartość progowa. */
interface StopCondition {
  kind: StopConditionKind;
  value: number | string;
}

// --- Węzeł bazowy i węzły poszczególnych rodzajów ---
/** Wspólna część każdego węzła: identyfikator, rodzaj i etykieta. */
interface BaseNode {
  id: NodeId;
  kind: NodeKind;
  label: string;
}

/** Węzeł agenta: rola, model, stopień, prompt oraz opcjonalny budżet i zestaw narzędzi. */
interface AgentNode extends BaseNode {
  kind: "agent";
  role: string;
  modelCode: string;
  degree: number;
  prompt: string;
  budget?: Budget;
  tools?: string[];
}

/** Węzeł orkiestratora: model, strategia i węzły podrzędne, które orkiestruje. */
interface OrchestratorNode extends BaseNode {
  kind: "orchestrator";
  modelCode: string;
  strategy: OrchestrationStrategy;
  children: NodeId[];
}

/** Węzeł stopnia: numer stopnia i węzły wykonywane na tym stopniu. */
interface StageNode extends BaseNode {
  kind: "stage";
  degree: number;
  children: NodeId[];
}

/** Węzeł grupy: tryb wykonania i węzły składowe grupy. */
interface GroupNode extends BaseNode {
  kind: "group";
  mode: GroupMode;
  members: NodeId[];
}

/** Węzeł zespołu: role zespołu, węzły składowe oraz czy dzielą kontekst. */
interface TeamNode extends BaseNode {
  kind: "team";
  roles: string[];
  members: NodeId[];
  shareContext: boolean;
}

/** Węzeł pętli: ciało pętli, warunek stopu i limit iteracji (zero oznacza brak limitu). */
interface LoopNode extends BaseNode {
  kind: "loop";
  body: NodeId;
  stop: StopCondition;
  maxIterations: number;
}

/** Węzeł pipeline: uporządkowane kroki przepływu. */
interface PipelineNode extends BaseNode {
  kind: "pipeline";
  steps: NodeId[];
}

/** Dowolny węzeł workflow jako suma rozłączna rodzajów węzłów. */
type WorkflowNode =
  | AgentNode
  | OrchestratorNode
  | StageNode
  | GroupNode
  | TeamNode
  | LoopNode
  | PipelineNode;

/** Pełny workflow: identyfikator, korzeń i mapa węzłów po identyfikatorze. */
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
