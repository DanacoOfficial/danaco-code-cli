// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/tools/native/session/rewind/index.ts
// Responsibility:   moduł zestawia definicję narzędzia SessionRewind w tablicę oraz ponownie eksportuje interfejs sterowania rozmową i księgę prób cofnięcia wraz z typami.
// Dependencies:     moduł korzysta z rdzenia narzędzi oraz z modułów rewind i conversation programu cofania.
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import type { ToolDefinition } from "../../core/index.ts";
import { sessionRewind } from "./rewind.ts";

/** Niezmienna tablica definicji narzędzi programu cofania rozmowy: SessionRewind. */
const tools: readonly ToolDefinition[] = [sessionRewind];

export { tools, sessionRewind };
export { CONVERSATION_SERVICE, conversationOf, readLedger, addAttempt, findAttempt } from "./conversation.ts";
export type { ConversationControl, ConversationTurn, Attempt, AttemptReason, Ledger } from "./conversation.ts";
export type { RewindPayload } from "./rewind.ts";

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
