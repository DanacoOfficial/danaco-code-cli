// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/workflow/tree.ts
// Responsibility:   moduł udostępnia mutowalne drzewo workflow gromadzące węzły i korzeń, metodę wyznaczania identyfikatorów węzłów podrzędnych zależnie od rodzaju węzła oraz walidację sprawdzającą istnienie korzenia i obecność każdego wskazanego dziecka przed wydaniem zwalidowanego workflow.
// Dependencies:     moduł korzysta z klasy DanacoError oraz funkcji err, newId i ok modułu shared, typu Result modułu shared, a także z typów NodeId, Workflow i WorkflowNode modułu types.
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { DanacoError, err, newId, ok } from "@danaco-code-cli/shared/index.ts";
import type { Result } from "@danaco-code-cli/shared/index.ts";
import type { NodeId, Workflow, WorkflowNode } from "./types.ts";

/** Mutowalne drzewo workflow w budowie wraz z walidacją odwołań między węzłami. */
class WorkflowTree {
  private readonly nodes: Map<NodeId, WorkflowNode>;
  private rootId: NodeId | undefined;
  constructor() {
    this.nodes = new Map();
  }

  /**
   * Dodaje węzeł do drzewa pod jego identyfikatorem, nadpisując wcześniejszy węzeł o tym samym identyfikatorze.
   *
   * @param node Węzeł dodawany do drzewa.
   * @returns Dodany węzeł.
   */
  add(node: WorkflowNode): WorkflowNode {
    this.nodes.set(node.id, node);
    return node;
  }

  /**
   * Ustawia identyfikator korzenia drzewa workflow.
   *
   * @param id Identyfikator węzła ustawianego jako korzeń.
   */
  setRoot(id: NodeId): void {
    this.rootId = id;
  }

  /**
   * Zwraca węzeł o podanym identyfikatorze albo wartość undefined, gdy węzeł nie istnieje.
   *
   * @param id Identyfikator poszukiwanego węzła.
   * @returns Węzeł o podanym identyfikatorze albo undefined.
   */
  get(id: NodeId): WorkflowNode | undefined {
    return this.nodes.get(id);
  }

  /**
   * Wyznacza identyfikatory węzłów podrzędnych danego węzła zależnie od jego rodzaju.
   *
   * @param id Identyfikator węzła, którego dzieci są wyznaczane.
   * @returns Lista identyfikatorów węzłów podrzędnych; węzeł agenta oraz węzeł nieistniejący nie mają dzieci.
   */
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

  /**
   * Waliduje drzewo przez sprawdzenie istnienia korzenia oraz obecności każdego wskazanego dziecka.
   *
   * @returns Wynik pomyślny ze zwalidowanym workflow albo błąd opisujący brak korzenia, nieistniejący
   * korzeń bądź odwołanie do nieobecnego węzła.
   * @remarks Pomyślna walidacja nadaje workflow nowy identyfikator z przedrostkiem "wf-".
   */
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

/**
 * Tworzy nowy identyfikator węzła z przedrostkiem "node-".
 *
 * @returns Świeży identyfikator węzła.
 */
function makeNodeId(): NodeId {
  return newId("node-");
}

export { WorkflowTree, makeNodeId };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
