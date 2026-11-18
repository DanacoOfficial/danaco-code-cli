// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł orkiestratora workflow. Odpowiada za wykonanie drzewa workflow: schodzi po węzłach i w
// zależności od rodzaju uruchamia je sekwencyjnie, równolegle albo w pętli, zbierając wyniki.

import { runLoop } from "./loops.ts";
import type { LoopState } from "./stop-conditions.ts";
import type { AgentNode, NodeId, Workflow, WorkflowNode } from "./types.ts";

// --- Wynik węzła i port wykonawcy agenta ---
/** Wynik pojedynczego węzła: identyfikator węzła i wartość zwrócona przez wykonanie. */
interface NodeResult {
  nodeId: NodeId;
  value: unknown;
}

/** Port wykonawcy agenta: uruchamia węzeł agenta i zwraca jego wartość. */
interface ExecutorPort {
  runAgent(node: AgentNode): Promise<unknown>;
}

/** Zależności orkiestratora: wykonawca węzłów agenta. */
interface OrchestratorDeps {
  executor: ExecutorPort;
}

// --- Orkiestrator schodzący po drzewie workflow ---
/** Orkiestrator wykonujący drzewo workflow przez zejście po węzłach i zebranie wyników liści. */
class Orchestrator {
  private readonly executor: ExecutorPort;
  /** Przyjmuje zależności orkiestratora. */
  constructor(deps: OrchestratorDeps) {
    this.executor = deps.executor;
  }
  /** Wykonuje cały workflow od korzenia i zwraca zebrane wyniki. */
  async run(workflow: Workflow): Promise<NodeResult[]> {
    return this.runNode(workflow, workflow.root);
  }
  /** Zwraca węzeł workflow o danym identyfikatorze albo undefined. */
  private node(workflow: Workflow, id: NodeId): WorkflowNode | undefined {
    return workflow.nodes[id];
  }
  /** Wykonuje węzły po kolei i skleja ich wyniki w jedną listę. */
  private async sequence(workflow: Workflow, ids: NodeId[]): Promise<NodeResult[]> {
    const out: NodeResult[] = [];
    for (const id of ids) out.push(...(await this.runNode(workflow, id)));
    return out;
  }
  /** Wykonuje węzły równolegle i scala ich wyniki w jedną listę. */
  private async concurrent(workflow: Workflow, ids: NodeId[]): Promise<NodeResult[]> {
    const batches = await Promise.all(ids.map((id) => this.runNode(workflow, id)));
    return batches.flat();
  }
  /** Wykonuje pojedynczy węzeł zależnie od rodzaju; nieznany identyfikator daje pustą listę. */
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
