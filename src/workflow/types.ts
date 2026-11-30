// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł: model danych orkiestracji workflow Code CLI.
// Odpowiedzialność: moduł definiuje typy i struktury opisujące drzewo workflow, czyli węzły agenta,
// orkiestratora, stopnia, grupy, zespołu, pętli oraz pipeline'u, wraz z warunkami zatrzymania pętli
// i strategiami orkiestracji, które pozostałe moduły sektora budują, walidują i wykonują.
// Zależności: moduł korzysta z typu Budget modułu agents/types opisującego limity zużycia agenta.

import type { Budget } from "../agents/types.ts";

/** Identyfikator workflow nadawany po pomyślnej walidacji drzewa węzłów. */
type WorkflowId = string;

/** Identyfikator węzła w postaci przedrostka "node-" uzupełnionego o znaki szesnastkowe. */
type NodeId = string;

/** Rodzaj węzła drzewa workflow rozstrzygający o sposobie jego wykonania. */
type NodeKind = "orchestrator" | "stage" | "agent" | "group" | "team" | "loop" | "pipeline";

/** Tryb wykonania członków grupy: równoległy albo sekwencyjny. */
type GroupMode = "parallel" | "sequential";

/** Strategia orkiestratora: rozgałęzienie równoległe, pipeline, panel sędziów albo rotacja. */
type OrchestrationStrategy = "fanout" | "pipeline" | "judge-panel" | "round-robin";

/** Rodzaj warunku zatrzymania pętli: budżet, liczba tur, zastój, osiągnięcie celu albo brak postępu. */
type StopConditionKind = "budget" | "turns" | "stall" | "goal" | "dry";

/** Warunek zatrzymania pętli; pole value niesie próg liczbowy albo etykietę celu zależnie od rodzaju. */
interface StopCondition {
  kind: StopConditionKind;
  value: number | string;
}

/** Wspólna podstawa każdego węzła: identyfikator, rodzaj oraz czytelna etykieta prezentacyjna. */
interface BaseNode {
  id: NodeId;
  kind: NodeKind;
  label: string;
}

/** Węzeł agenta: rola, kod modelu, stopień zwielokrotnienia, prompt oraz opcjonalny budżet i narzędzia. */
interface AgentNode extends BaseNode {
  kind: "agent";
  role: string;
  modelCode: string;
  degree: number;
  prompt: string;
  budget?: Budget;
  tools?: string[];
}

/** Węzeł orkiestratora: kod modelu, strategia orkiestracji oraz lista identyfikatorów węzłów podrzędnych. */
interface OrchestratorNode extends BaseNode {
  kind: "orchestrator";
  modelCode: string;
  strategy: OrchestrationStrategy;
  children: NodeId[];
}

/** Węzeł stopnia: stopień zwielokrotnienia oraz lista identyfikatorów węzłów wykonywanych po kolei. */
interface StageNode extends BaseNode {
  kind: "stage";
  degree: number;
  children: NodeId[];
}

/** Węzeł grupy: tryb wykonania oraz lista identyfikatorów członków grupy. */
interface GroupNode extends BaseNode {
  kind: "group";
  mode: GroupMode;
  members: NodeId[];
}

/** Węzeł zespołu: role, członkowie oraz znacznik współdzielenia kontekstu między członkami zespołu. */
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

/** Węzeł pipeline'u: uporządkowana lista identyfikatorów kroków wykonywanych kolejno. */
interface PipelineNode extends BaseNode {
  kind: "pipeline";
  steps: NodeId[];
}

/** Suma wszystkich rodzajów węzłów workflow rozróżnianych polem kind. */
type WorkflowNode =
  | AgentNode
  | OrchestratorNode
  | StageNode
  | GroupNode
  | TeamNode
  | LoopNode
  | PipelineNode;

/** Zwalidowane drzewo workflow: identyfikator, korzeń oraz mapa węzłów po identyfikatorze. */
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

// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe produktu Danaco Code udostępniane na warunkach licencji własnościowej;
// redystrybucja oraz modyfikacja bez pisemnej zgody podmiotu uprawnionego są zabronione.
// Wsparcie: support@danaco-group.pl.
// Koniec pliku.
