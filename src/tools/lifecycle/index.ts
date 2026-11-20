// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
//
// Moduł: lifecycle
// Odpowiedzialność: Moduł udostępnia narzędzia cyklu życia rozmowy (ProposeGoal, WrapUp,
//   EndConversation) jako samowystarczalne definicje gotowe do rejestracji w rejestrze narzędzi.
// Zależności: moduły lifecycle/propose-goal, lifecycle/wrap-up, lifecycle/end-conversation
//   oraz kontrakt narzędzia (moduł tool).
// Autor: Danaco Official — Danaco Agent
// Wersja: 1.0.0
// Licencja: Własnościowa, Danaco Official.

import type { ToolDefinition, ToolRegistry } from "../tool.ts";
import { createProposeGoalTool } from "./propose-goal.ts";
import type { ProposeGoalDeps } from "./propose-goal.ts";
import { createWrapUpTool } from "./wrap-up.ts";
import type { WrapUpDeps } from "./wrap-up.ts";
import { createEndConversationTool } from "./end-conversation.ts";
import type { EndConversationDeps } from "./end-conversation.ts";

/** Zależności wszystkich narzędzi cyklu życia rozmowy; każda jest opcjonalna. */
interface LifecycleToolDeps {
  /** Zależności narzędzia ProposeGoal. */
  proposeGoal?: ProposeGoalDeps;
  /** Zależności narzędzia WrapUp. */
  wrapUp?: WrapUpDeps;
  /** Zależności narzędzia EndConversation. */
  endConversation?: EndConversationDeps;
}

/**
 * Tworzy definicje narzędzi cyklu życia rozmowy w kolejności ProposeGoal, WrapUp, EndConversation.
 *
 * @param deps Zależności narzędzi, w szczególności porty hosta odbierające wyniki.
 * @returns Nowa lista definicji gotowych do rejestracji.
 */
function lifecycleTools(deps: LifecycleToolDeps = {}): ToolDefinition[] {
  return [createProposeGoalTool(deps.proposeGoal), createWrapUpTool(deps.wrapUp), createEndConversationTool(deps.endConversation)];
}

/**
 * Rejestruje narzędzia cyklu życia rozmowy we wskazanym rejestrze.
 *
 * @param registry Rejestr, w którym rejestrowane są narzędzia.
 * @param deps Zależności narzędzi.
 * @throws ToolError z kodem duplicate_tool, gdy narzędzie o tej samej nazwie jest już zarejestrowane.
 */
function registerLifecycle(registry: ToolRegistry, deps: LifecycleToolDeps = {}): void {
  for (const tool of lifecycleTools(deps)) {
    const outcome = registry.register(tool);
    if (!outcome.ok) throw outcome.error;
  }
}

export { lifecycleTools, registerLifecycle };
export { PROPOSE_GOAL, PROPOSE_GOAL_DESCRIPTION, PROPOSE_GOAL_SCHEMA, createProposeGoalTool } from "./propose-goal.ts";
export { WRAP_UP, WRAP_UP_DESCRIPTION, WRAP_UP_SCHEMA, createWrapUpTool } from "./wrap-up.ts";
export { END_CONVERSATION, END_CONVERSATION_DESCRIPTION, END_CONVERSATION_SCHEMA, END_REASONS, createEndConversationTool } from "./end-conversation.ts";
export { DEFAULT_TEXT_LIMIT, LIFECYCLE_END_ENABLE_ENV, LIFECYCLE_TEXT_LIMIT_ENV, MAX_LIST_ITEMS, MAX_TEXT_LIMIT, resolveEndEnabled, resolveTextLimit } from "./common.ts";
export type { GoalProposal, GoalSink, ProposeGoalDeps } from "./propose-goal.ts";
export type { WrapUpDeps, WrapUpReport, WrapUpSink } from "./wrap-up.ts";
export type { ConversationEnd, EndConversationDeps, EndReason, EndSink } from "./end-conversation.ts";
export type { LifecycleToolDeps };

// Copyright (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe; kopiowanie, modyfikowanie i redystrybucja wymagają pisemnej zgody Danaco Official.
// Wsparcie: support@danaco-group.pl
// Koniec pliku: lifecycle
