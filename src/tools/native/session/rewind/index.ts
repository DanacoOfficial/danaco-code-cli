// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł: punkt zbiorczy programu cofania rozmowy Code CLI.
// Odpowiedzialność: moduł zestawia definicję narzędzia SessionRewind w tablicę oraz ponownie eksportuje interfejs
// sterowania rozmową i księgę prób cofnięcia wraz z typami.
// Zależności: moduł korzysta z rdzenia narzędzi oraz z modułów rewind i conversation programu cofania.

import type { ToolDefinition } from "../../core/index.ts";
import { sessionRewind } from "./rewind.ts";

/** Niezmienna tablica definicji narzędzi programu cofania rozmowy: SessionRewind. */
const tools: readonly ToolDefinition[] = [sessionRewind];

export { tools, sessionRewind };
export { CONVERSATION_SERVICE, conversationOf, readLedger, addAttempt, findAttempt } from "./conversation.ts";
export type { ConversationControl, ConversationTurn, Attempt, AttemptReason, Ledger } from "./conversation.ts";
export type { RewindPayload } from "./rewind.ts";

// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe produktu Danaco Code udostępniane na warunkach licencji własnościowej;
// redystrybucja oraz modyfikacja bez pisemnej zgody podmiotu uprawnionego są zabronione.
// Wsparcie: support@danaco-group.pl.
// Koniec pliku.
