// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/tools/conversation/index.ts
// Responsibility:   Składanie i rejestracja narzędzi rozmowy: sterowanie rozmową, komunikacja z użytkownikiem, zgłoszenia jakości i wdrożenie użytkownika.
// Dependencies:     moduły control, messaging, feedback, onboarding, tool.
// Author:           Danaco Official
// Version:          1.1.0
// License:          see the LICENSE file or https://www.danaco-group.pl

import type { ToolDefinition, ToolRegistry } from "../tool.ts";
import type { ConversationPorts } from "./common.ts";
import { createEndConversationTool, createProposeGoalTool, createTodoWriteTool, createWrapUpTool } from "./control.ts";
import { createSendFeedbackTool } from "./feedback.ts";
import { createFetchInboxMessageTool, createPushNotificationTool, createReadNotificationsTool, createSendFileTool, createSendUserFileTool, createSendUserMessageTool } from "./messaging.ts";
import { createRolePickerTool, createShareGuideTool } from "./onboarding.ts";

/**
 * Buduje narzędzia rozmowy z portami hosta.
 *
 * @param ports Porty hosta; brak portu ogranicza narzędzie do zapisu w katalogu sesji.
 * @returns Lista definicji narzędzi.
 */
function conversationTools(ports: ConversationPorts = {}): ToolDefinition[] {
  return [
    createTodoWriteTool(),
    createProposeGoalTool(ports),
    createWrapUpTool(),
    createEndConversationTool(ports),
    createSendUserMessageTool(ports),
    createSendUserFileTool(ports),
    createSendFileTool(ports),
    createPushNotificationTool(ports),
    createReadNotificationsTool(),
    createFetchInboxMessageTool(),
    createSendFeedbackTool(ports),
    createRolePickerTool(ports),
    createShareGuideTool(ports),
  ];
}

/** Nazwy narzędzi rozmowy w kolejności wykazu. */
const CONVERSATION_TOOL_NAMES: readonly string[] = conversationTools().map((tool) => tool.name);

/**
 * Rejestruje narzędzia rozmowy; narzędzie o tej samej nazwie zarejestrowane wcześniej jest zastępowane.
 *
 * @throws Error rejestracji, gdy rejestr odrzuci narzędzie.
 */
function registerConversation(registry: ToolRegistry, ports: ConversationPorts = {}): void {
  for (const tool of conversationTools(ports)) {
    registry.unregister(tool.name);
    const outcome = registry.register(tool);
    if (!outcome.ok) throw outcome.error;
  }
}

export { CONVERSATION_TOOL_NAMES, conversationTools, registerConversation };
export { CONVERSATION_AREA } from "./common.ts";
export type { ConversationPorts, EndRequest, FeedbackReport, GoalProposal, InboxEntry, OnboardingRole, OutgoingMessage, PushRequest } from "./common.ts";
export { END_REASONS, TODO_STATUSES } from "./control.ts";
export type { TodoItem, TodoStatus } from "./control.ts";
export { REGRESSION_CATEGORIES, REGRESSION_TAXONOMY } from "./feedback.ts";
export { postInbox } from "./messaging.ts";
export { setSessionGoal } from "./common.ts";
export { DEFAULT_ROLES } from "./onboarding.ts";

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
