// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł: orkiestrator wykonania drzewa workflow Code CLI.
// Odpowiedzialność: moduł wykonuje zwalidowane drzewo workflow przez zejście od korzenia po węzłach,
// uruchamiając węzły agenta przez wstrzyknięty port wykonawcy, a węzły złożone sekwencyjnie, równolegle
// albo w pętli zależnie od ich rodzaju i strategii, i zwraca zebrane wyniki liści.
// Zależności: moduł korzysta z funkcji runLoop modułu loops, typu LoopState modułu stop-conditions
// oraz typów AgentNode, NodeId, Workflow i WorkflowNode modułu types.

import { runLoop } from "./loops.ts";
import type { LoopState } from "./stop-conditions.ts";
import type { AgentNode, NodeId, Workflow, WorkflowNode } from "./types.ts";

/** Wynik węzła: identyfikator węzła oraz zwrócona przez niego wartość. */
interface NodeResult {
  nodeId: NodeId;
  value: unknown;
}

/** Port wykonawcy węzłów agenta: uruchamia węzeł agenta i zwraca jego wartość. */
interface ExecutorPort {
  runAgent(node: AgentNode): Promise<unknown>;
}

/** Zależności orkiestratora: port wykonawcy węzłów agenta. */
interface OrchestratorDeps {
  executor: ExecutorPort;
}

/** Orkiestrator wykonujący drzewo workflow przez zejście po węzłach i zebranie wyników liści. */
class Orchestrator {
  private readonly executor: ExecutorPort;
  constructor(deps: OrchestratorDeps) {
    this.executor = deps.executor;
  }

  /**
   * Wykonuje cały workflow od korzenia i zwraca zebrane wyniki jego liści.
   *
   * @param workflow Zwalidowane drzewo workflow do wykonania.
   * @returns Lista wyników węzłów agenta w kolejności ich zakończenia zejściem po drzewie.
   */
  async run(workflow: Workflow): Promise<NodeResult[]> {
    return this.runNode(workflow, workflow.root);
  }

  private node(workflow: Workflow, id: NodeId): WorkflowNode | undefined {
    return workflow.nodes[id];
  }

  /** Wykonuje wskazane węzły po kolei i zwraca połączone wyniki. */
  private async sequence(workflow: Workflow, ids: NodeId[]): Promise<NodeResult[]> {
    const out: NodeResult[] = [];
    for (const id of ids) out.push(...(await this.runNode(workflow, id)));
    return out;
  }

  /** Wykonuje wskazane węzły równolegle i zwraca spłaszczone wyniki. */
  private async concurrent(workflow: Workflow, ids: NodeId[]): Promise<NodeResult[]> {
    const batches = await Promise.all(ids.map((id) => this.runNode(workflow, id)));
    return batches.flat();
  }

  /**
   * Wykonuje pojedynczy węzeł zależnie od jego rodzaju i strategii, schodząc rekurencyjnie po dzieciach.
   *
   * @param workflow Drzewo workflow, w którym wyszukiwany jest węzeł.
   * @param id Identyfikator węzła do wykonania.
   * @returns Wyniki węzła oraz jego poddrzewa; nieznany identyfikator daje pustą listę.
   */
  private async runNode(workflow: Workflow, id: NodeId): Promise<NodeResult[]> {
    const node = this.node(workflow, id);
    if (!node) return [];
    switch (node.kind) {
      case "agent": {
        const value = await this.executor.runAgent(node);
        return [{ nodeId: node.id, value }];
      }
      case "pipeline":
        return this.sequence(workflow, node.steps);
      case "stage":
        return this.sequence(workflow, node.children);
      case "group":
        return node.mode === "sequential"
          ? this.sequence(workflow, node.members)
          : this.concurrent(workflow, node.members);
      case "team":
        return this.concurrent(workflow, node.members);
      case "orchestrator":
        return node.strategy === "pipeline"
          ? this.sequence(workflow, node.children)
          : this.concurrent(workflow, node.children);
      case "loop": {
        const results: NodeResult[] = [];
        const body = node.body;
        await runLoop(node, {
          runBody: async (): Promise<Partial<LoopState>> => {
            const produced = await this.runNode(workflow, body);
            results.push(...produced);
            return { freshResults: produced.length };
          },
        });
        return results;
      }
    }
  }
}

export { Orchestrator };
export type { ExecutorPort, OrchestratorDeps, NodeResult };

// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe produktu Danaco Code udostępniane na warunkach licencji własnościowej;
// redystrybucja oraz modyfikacja bez pisemnej zgody podmiotu uprawnionego są zabronione.
// Wsparcie: support@danaco-group.pl.
// Koniec pliku.
