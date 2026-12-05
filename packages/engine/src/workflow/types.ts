// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/workflow/types.ts
// Responsibility:   moduł definiuje typy i struktury opisujące drzewo workflow, czyli węzły agenta, orkiestratora, stopnia, grupy, zespołu, pętli oraz pipeline'u, wraz z warunkami zatrzymania pętli i strategiami orkiestracji, które pozostałe moduły sektora budują, walidują i wykonują.
// Dependencies:     moduł korzysta z typu Budget modułu agents/types opisującego limity zużycia agenta.
// Author:           Danaco Official
// Version:          1.1.0
// License:          see the LICENSE file or https://www.danaco-group.pl

import type { Budget } from "../agents/types.ts";

/** To identyfikator workflow nadawany po pomyślnej walidacji drzewa węzłów. */
type WorkflowId = string;

/** To identyfikator węzła w postaci przedrostka "node-" uzupełnionego o znaki szesnastkowe. */
type NodeId = string;

/** To rodzaj węzła drzewa workflow rozstrzygający o sposobie jego wykonania. */
type NodeKind = "orchestrator" | "stage" | "agent" | "group" | "team" | "loop" | "pipeline";

/** To tryb wykonania członków grupy: równoległy albo sekwencyjny. */
type GroupMode = "parallel" | "sequential";

/** To strategia orkiestratora: rozgałęzienie równoległe, pipeline, panel sędziów albo rotacja. */
type OrchestrationStrategy = "fanout" | "pipeline" | "judge-panel" | "round-robin";

/** To rodzaj warunku zatrzymania pętli: budżet, liczba tur, zastój, osiągnięcie celu albo brak postępu. */
type StopConditionKind = "budget" | "turns" | "stall" | "goal" | "dry";

/** Warunek zatrzymania pętli; pole value niesie próg liczbowy albo etykietę celu zależnie od rodzaju. */
interface StopCondition {
  kind: StopConditionKind;
  value: number | string;
}

/** To wspólna podstawa każdego węzła: identyfikator, rodzaj oraz czytelna etykieta prezentacyjna. */
interface BaseNode {
  id: NodeId;
  kind: NodeKind;
  label: string;
}

/** To węzeł agenta: rola, kod modelu, stopień zwielokrotnienia, prompt oraz opcjonalny budżet i narzędzia. */
interface AgentNode extends BaseNode {
  kind: "agent";
  role: string;
  modelCode: string;
  degree: number;
  prompt: string;
  budget?: Budget;
  tools?: string[];
}

/** To węzeł orkiestratora: kod modelu, strategia orkiestracji oraz lista identyfikatorów węzłów podrzędnych. */
interface OrchestratorNode extends BaseNode {
  kind: "orchestrator";
  modelCode: string;
  strategy: OrchestrationStrategy;
  children: NodeId[];
}

/** To węzeł stopnia: stopień zwielokrotnienia oraz lista identyfikatorów węzłów wykonywanych po kolei. */
interface StageNode extends BaseNode {
  kind: "stage";
  degree: number;
  children: NodeId[];
}

/** To węzeł grupy: tryb wykonania oraz lista identyfikatorów członków grupy. */
interface GroupNode extends BaseNode {
  kind: "group";
  mode: GroupMode;
  members: NodeId[];
}

/** To węzeł zespołu: role, członkowie oraz znacznik współdzielenia kontekstu między członkami zespołu. */
interface TeamNode extends BaseNode {
  kind: "team";
  roles: string[];
  members: NodeId[];
  shareContext: boolean;
}

/** Węzeł pętli: identyfikator ciała, warunek zatrzymania oraz limit iteracji; wartość zero oznacza brak limitu. */
interface LoopNode extends BaseNode {
  kind: "loop";
  body: NodeId;
  stop: StopCondition;
  maxIterations: number;
}

/** To węzeł pipeline'u: uporządkowana lista identyfikatorów kroków wykonywanych kolejno. */
interface PipelineNode extends BaseNode {
  kind: "pipeline";
  steps: NodeId[];
}

/** To suma wszystkich rodzajów węzłów workflow rozróżnianych polem kind. */
type WorkflowNode =
  | AgentNode
  | OrchestratorNode
  | StageNode
  | GroupNode
  | TeamNode
  | LoopNode
  | PipelineNode;

/** To zwalidowane drzewo workflow: identyfikator, korzeń oraz mapa węzłów po identyfikatorze. */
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

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
