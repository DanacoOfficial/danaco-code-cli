// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: prompt-query/index (publiczny interfejs narzędzia PromptQuery).
// Odpowiedzialność: moduł udostępnia jako jeden punkt wejścia narzędzie PromptQuery wraz z kontrolą dostępu,
//   kolejką promptów, mechanizmem wydawania pozycji po zakończonej turze oraz typami stanu
//   kolejki.
// Zależności: moduły access, queue, release, store, model oraz tool tego samego narzędzia i moduł
//   rdzenia narzędzi.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import type { ToolDefinition } from "../core/index.ts";
import { promptQuery } from "./tool.ts";

/**
 * Wykaz definicji narzędzi udostępnianych przez ten moduł: narzędzie PromptQuery.
 */
const tools: readonly ToolDefinition[] = [promptQuery];

export { tools, promptQuery };
export { ASSISTANT_COMMANDS, OperatorGate, hasAssistantGrant, hasOperatorRole, requireOperator, requireQueueAccess } from "./access.ts";
export type { Submit as OperatorSubmit } from "./access.ts";
export { PromptQueue } from "./queue.ts";
export type { QueueOptions, Change } from "./queue.ts";
export { ASSISTANT_MESSAGE, OPERATOR_MESSAGE, RELEASE_COMMAND, createPromptRelease } from "./release.ts";
export { OPERATOR_ORIGIN } from "./model.ts";
export type { PromptRelease, ReleaseOptions, ReleaseOutcome, ReleaseReason, ReleasedPrompt, TurnSignal } from "./release.ts";
export { AREA, readStoreSettings } from "./store.ts";
export type { StoreSettings } from "./store.ts";
export type { ItemState, PromptItem, QueueState, Scope } from "./model.ts";

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
