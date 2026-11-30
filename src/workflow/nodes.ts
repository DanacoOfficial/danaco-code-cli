// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł: fabryki węzłów workflow Code CLI.
// Odpowiedzialność: moduł udostępnia funkcje tworzące węzły workflow każdego rodzaju, to jest agenta,
// orkiestratora, stopnia, grupy, zespołu, pętli oraz pipeline'u, nadając każdemu świeży identyfikator
// i ustalając jego pola zgodnie z modelem danych sektora.
// Zależności: moduł korzysta z funkcji makeNodeId modułu tree, typu Budget modułu agents/types oraz
// typów węzłów i strategii orkiestracji modułu types.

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

/** Opcje węzła agenta: opcjonalny budżet zużycia oraz opcjonalny zawężony zestaw narzędzi. */
interface AgentOptions {
  budget?: Budget;
  tools?: string[];
}

/**
 * Tworzy węzeł agenta z rolą, kodem modelu, stopniem zwielokrotnienia oraz promptem.
 *
 * @param label Czytelna etykieta prezentacyjna węzła.
 * @param role Rola agenta w workflow.
 * @param modelCode Kod modelu wykonującego węzeł.
 * @param degree Stopień zwielokrotnienia węzła agenta.
 * @param prompt Prompt przekazywany agentowi.
 * @param options Opcje dokładające budżet oraz zawężony zestaw narzędzi; pominięte pola nie są ustawiane.
 * @returns Węzeł agenta z nadanym identyfikatorem.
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

/**
 * Tworzy węzeł orkiestratora z kodem modelu, strategią orkiestracji oraz listą dzieci.
 *
 * @param label Czytelna etykieta prezentacyjna węzła.
 * @param modelCode Kod modelu orkiestratora.
 * @param strategy Strategia orkiestracji węzłów podrzędnych.
 * @param children Identyfikatory węzłów podrzędnych.
 * @returns Węzeł orkiestratora z nadanym identyfikatorem.
 */
function makeOrchestrator(
  label: string,
  modelCode: string,
  strategy: OrchestrationStrategy,
  children: NodeId[],
): OrchestratorNode {
  return { id: makeNodeId(), kind: "orchestrator", label, modelCode, strategy, children };
}

/**
 * Tworzy węzeł stopnia ze stopniem zwielokrotnienia oraz listą dzieci wykonywanych po kolei.
 *
 * @param label Czytelna etykieta prezentacyjna węzła.
 * @param degree Stopień zwielokrotnienia stopnia.
 * @param children Identyfikatory węzłów podrzędnych.
 * @returns Węzeł stopnia z nadanym identyfikatorem.
 */
function makeStage(label: string, degree: number, children: NodeId[]): StageNode {
  return { id: makeNodeId(), kind: "stage", label, degree, children };
}

/**
 * Tworzy węzeł grupy z listą członków oraz trybem ich wykonania.
 *
 * @param label Czytelna etykieta prezentacyjna węzła.
 * @param members Identyfikatory członków grupy.
 * @param mode Tryb wykonania członków: równoległy albo sekwencyjny.
 * @returns Węzeł grupy z nadanym identyfikatorem.
 */
function makeGroup(label: string, members: NodeId[], mode: GroupMode): GroupNode {
  return { id: makeNodeId(), kind: "group", label, members, mode };
}

/**
 * Tworzy węzeł zespołu z listą członków, rolami oraz znacznikiem współdzielenia kontekstu.
 *
 * @param label Czytelna etykieta prezentacyjna węzła.
 * @param members Identyfikatory członków zespołu.
 * @param roles Role przypisane członkom zespołu.
 * @param shareContext Znacznik współdzielenia kontekstu między członkami zespołu.
 * @returns Węzeł zespołu z nadanym identyfikatorem.
 */
function makeTeam(
  label: string,
  members: NodeId[],
  roles: string[],
  shareContext: boolean,
): TeamNode {
  return { id: makeNodeId(), kind: "team", label, members, roles, shareContext };
}

/**
 * Tworzy węzeł pętli z identyfikatorem ciała, warunkiem zatrzymania oraz limitem iteracji.
 *
 * @param label Czytelna etykieta prezentacyjna węzła.
 * @param body Identyfikator węzła wykonywanego jako ciało pętli.
 * @param stop Warunek zatrzymania pętli.
 * @param maxIterations Limit iteracji; wartość zero oznacza brak limitu.
 * @returns Węzeł pętli z nadanym identyfikatorem.
 */
function makeLoop(label: string, body: NodeId, stop: StopCondition, maxIterations = 0): LoopNode {
  return { id: makeNodeId(), kind: "loop", label, body, stop, maxIterations };
}

/**
 * Tworzy węzeł pipeline'u z uporządkowaną listą kroków wykonywanych kolejno.
 *
 * @param label Czytelna etykieta prezentacyjna węzła.
 * @param steps Identyfikatory kroków pipeline'u w kolejności wykonania.
 * @returns Węzeł pipeline'u z nadanym identyfikatorem.
 */
function makePipeline(label: string, steps: NodeId[]): PipelineNode {
  return { id: makeNodeId(), kind: "pipeline", label, steps };
}

export { makeAgent, makeOrchestrator, makeStage, makeGroup, makeTeam, makeLoop, makePipeline };
export type { AgentOptions };

// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe produktu Danaco Code udostępniane na warunkach licencji własnościowej;
// redystrybucja oraz modyfikacja bez pisemnej zgody podmiotu uprawnionego są zabronione.
// Wsparcie: support@danaco-group.pl.
// Koniec pliku.
