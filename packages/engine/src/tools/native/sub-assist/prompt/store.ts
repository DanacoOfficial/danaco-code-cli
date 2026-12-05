// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/tools/native/sub-assist/prompt/store.ts
// Responsibility:   Moduł store.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { ToolError } from "../../core/index.ts";
import { WindowStore, emptyWindow } from "../shared/window.ts";
import type { BaseState, StoreOptions } from "../shared/window.ts";

type ProposalState = "drafting" | "waiting_operator" | "ready" | "sent" | "rejected" | "failed";
type Author = "assistant" | "operator";
type Target = "queue" | "main";
type MessageKind = "content" | "remarks" | "edit" | "answer" | "reply" | "decision";

interface Version {
  number: number;
  content: string;
  author: Author;
  /** Poprawki wątpliwe oznaczone przez asystenta do potwierdzenia. */
  confirmations: string[];
  created_at: number;
  path: string;
}

interface Dispatch {
  target: Target;
  version: number;
  at: number;
  queue_id: string | null;
  queue_number: number | null;
  path: string;
}

interface Proposal {
  id: string;
  state: ProposalState;
  /** Dosłowna treść zgłoszona przez Operatora. */
  source: string;
  versions: Version[];
  created_at: number;
  updated_at: number;
  error: string | null;
  dispatch: Dispatch | null;
  reject_reason: string | null;
  /** PID procesu prowadzącego bieżącą turę redakcji. */
  host?: number;
}

interface Question {
  id: string;
  proposal_id: string;
  text: string;
  options: string[];
  answer: string | null;
  asked_at: number;
  answered_at: number | null;
}

interface SideMessage {
  role: Author;
  kind: MessageKind;
  proposal_id: string;
  text: string;
  at: number;
}

interface AssistState extends BaseState {
  counters: { proposal: number; question: number };
  messages: SideMessage[];
  proposals: Proposal[];
  questions: Question[];
}

const INTERRUPTED = "Redakcja została przerwana przed otrzymaniem odpowiedzi asystenta.";

/** Trwające tury w tym procesie; klucz zaczyna się od ścieżki pliku stanu. */
const activeTurns = new Set<string>();

function emptyState(): AssistState {
  return { version: 1, window: emptyWindow(), counters: { proposal: 0, question: 0 }, messages: [], proposals: [], questions: [] };
}

/** Trwały stan asystenta promptu jednej sesji. */
class AssistStore extends WindowStore<AssistState> {
  constructor(base: Pick<StoreOptions<AssistState>, "session" | "clock" | "lock">) {
    super({ ...base, window: "subprom", empty: emptyState, valid: (state) => Array.isArray(state.proposals) });
  }

  #turnKey(proposalId: string): string {
    return this.statePath + "#" + proposalId;
  }

  beginTurn(proposalId: string): void {
    activeTurns.add(this.#turnKey(proposalId));
  }

  /** Czy turę propozycji prowadzi ten proces albo inny działający proces. */
  #hosted(proposal: Proposal): boolean {
    if (activeTurns.has(this.#turnKey(proposal.id))) return true;
    if (proposal.host === undefined || proposal.host === process.pid) return false;
    try {
      process.kill(proposal.host, 0);
      return true;
    } catch {
      return false;
    }
  }

  endTurn(proposalId: string): void {
    activeTurns.delete(this.#turnKey(proposalId));
  }

  isActive(proposalId: string): boolean {
    return activeTurns.has(this.#turnKey(proposalId));
  }

  /** Propozycje w redakcji bez działającego procesu tury (po restarcie) przechodzą do stanu `failed`; treść zostaje. */
  recover(): string[] {
    const lost = this.read().proposals.filter((proposal) => proposal.state === "drafting" && !this.#hosted(proposal));
    if (lost.length === 0) return [];
    const ids = lost.map((proposal) => proposal.id);
    this.update((state) => {
      for (const proposal of state.proposals) {
        if (!ids.includes(proposal.id)) continue;
        proposal.state = "failed";
        proposal.error = INTERRUPTED;
        proposal.updated_at = this.now();
      }
    });
    return ids;
  }
}

function findProposal(state: AssistState, id: string): Proposal {
  const found = state.proposals.find((proposal) => proposal.id === id);
  if (found === undefined) throw new ToolError("not_found", "Nie ma propozycji " + id + ".", "Wykaz propozycji zwraca polecenie list.");
  return found;
}

function latestVersion(proposal: Proposal): Version | null {
  return proposal.versions[proposal.versions.length - 1] ?? null;
}

function openQuestions(state: AssistState, proposalId: string): Question[] {
  return state.questions.filter((question) => question.proposal_id === proposalId && question.answer === null);
}

export { INTERRUPTED, AssistStore, emptyState, findProposal, latestVersion, openQuestions };
export type { ProposalState, Author, Target, MessageKind, Version, Dispatch, Proposal, Question, SideMessage, AssistState };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
