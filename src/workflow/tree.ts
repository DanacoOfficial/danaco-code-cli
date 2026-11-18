// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł drzewa workflow. Odpowiada za budowę i walidację drzewa węzłów oraz za wyznaczenie dzieci
// każdego węzła; jedno drzewo służy do projektowania i do monitoringu.

import { DanacoError, err, newId, ok } from "../shared/index.ts";
import type { Result } from "../shared/index.ts";
import type { NodeId, Workflow, WorkflowNode } from "./types.ts";

// --- Budowa i walidacja drzewa ---
/** Drzewo workflow w budowie: zbiera węzły, wskazuje korzeń i waliduje spójność odwołań. */
class WorkflowTree {
  private readonly nodes: Map<NodeId, WorkflowNode>;
  private rootId: NodeId | undefined;
  /** Tworzy puste drzewo bez węzłów i bez korzenia. */
  constructor() {
    this.nodes = new Map();
  }
  /** Dodaje węzeł do drzewa i zwraca go. */
  add(node: WorkflowNode): WorkflowNode {
    this.nodes.set(node.id, node);
    return node;
  }
  /** Ustawia korzeń drzewa na węzeł o danym identyfikatorze. */
  setRoot(id: NodeId): void {
    this.rootId = id;
  }
  /** Zwraca węzeł o danym identyfikatorze albo undefined. */
  get(id: NodeId): WorkflowNode | undefined {
    return this.nodes.get(id);
  }
  /** Zwraca identyfikatory dzieci węzła zależnie od jego rodzaju; agent nie ma dzieci. */
  childrenOf(id: NodeId): NodeId[] {
    const node = this.nodes.get(id);
    if (!node) return [];
    switch (node.kind) {
      case "orchestrator":
      case "stage":
        return node.children;
      case "group":
      case "team":
        return node.members;
      case "pipeline":
        return node.steps;
      case "loop":
        return [node.body];
      case "agent":
        return [];
    }
  }
  /** Waliduje drzewo: wymaga istniejącego korzenia i obecności każdego wskazanego dziecka. */
  validate(): Result<Workflow, DanacoError> {
    if (this.rootId === undefined) {
      return err(new DanacoError("workflow_no_root", "The workflow has no root node."));
    }
    if (!this.nodes.has(this.rootId)) {
      const message = "The workflow root node does not exist.";
      return err(new DanacoError("workflow_missing_root", message));
    }
    for (const node of this.nodes.values()) {
      for (const child of this.childrenOf(node.id)) {
        if (!this.nodes.has(child)) {
          const message = "A workflow node references a missing child.";
          return err(new DanacoError("workflow_missing_node", message));
        }
      }
    }
    const record: Record<NodeId, WorkflowNode> = {};
    for (const [id, node] of this.nodes) record[id] = node;
    return ok({ id: newId("wf-"), root: this.rootId, nodes: record });
  }
}

/** Tworzy nowy identyfikator węzła workflow. */
function makeNodeId(): NodeId {
  return newId("node-");
}

export { WorkflowTree, makeNodeId };
