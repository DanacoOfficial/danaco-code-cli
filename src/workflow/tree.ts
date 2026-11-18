// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł drzewa workflow. Odpowiada za budowę i walidację drzewa węzłów oraz za wyznaczenie
// dzieci każdego węzła niezależnie od jego rodzaju; jedno drzewo służy do projektu i do monitoringu.

import { DanacoError, err, newId, ok } from "../shared/index.ts";
import type { Result } from "../shared/index.ts";
import type { NodeId, Workflow, WorkflowNode } from "./types.ts";

// --- Budowa drzewa, odczyt dzieci i walidacja spójności ---
class WorkflowTree {
  private readonly nodes: Map<NodeId, WorkflowNode>;
  private rootId: NodeId | undefined;
  constructor() {
    this.nodes = new Map();
  }
  add(node: WorkflowNode): WorkflowNode {
    this.nodes.set(node.id, node);
    return node;
  }
  setRoot(id: NodeId): void {
    this.rootId = id;
  }
  get(id: NodeId): WorkflowNode | undefined {
    return this.nodes.get(id);
  }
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
  validate(): Result<Workflow, DanacoError> {
    if (this.rootId === undefined) return err(new DanacoError("workflow_no_root", "The workflow has no root node."));
    if (!this.nodes.has(this.rootId)) {
      return err(new DanacoError("workflow_missing_root", "The workflow root node does not exist: " + this.rootId));
    }
    for (const node of this.nodes.values()) {
      for (const child of this.childrenOf(node.id)) {
        if (!this.nodes.has(child)) {
          return err(new DanacoError("workflow_missing_node", "The workflow references a missing child node: " + child));
        }
      }
    }
    const record: Record<NodeId, WorkflowNode> = {};
    for (const [id, node] of this.nodes) record[id] = node;
    return ok({ id: newId("wf-"), root: this.rootId, nodes: record });
  }
}

function makeNodeId(): NodeId {
  return newId("node-");
}

export { WorkflowTree, makeNodeId };
