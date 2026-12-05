// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/operator/index.ts
// Responsibility:   Moduł index.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

/**
 * Moduł: operator — publiczne API funkcji Operatora.
 *
 * Odpowiedzialność: moduł ponownie eksportuje publiczne symbole sektora Operatora: pliki asystentów,
 * blokadę końca tury, host, klientów modelu oraz sesje Operatora.
 *
 * Zależności: moduł agreguje eksporty modułów `assistant-files`, `debug-lock`, `host`, `models` i
 * `session`.
 *
 * Autor: Danaco Official — Danaco Agent.
 * Wersja: 1.1.0.
 * Licencja: oprogramowanie własnościowe Danaco; wszelkie prawa zastrzeżone.
 */

export { ASSISTANT_FILES, unpackAssistantFiles } from "./assistant-files.ts";
export { runLockedLoop } from "./debug-lock.ts";
export type { LockedOptions, LockedResult } from "./debug-lock.ts";
export { operatorHost } from "./host.ts";
export type { OperatorHost, OperatorToolEffect } from "./host.ts";
export { assistantModel, sessionModel, wireParams } from "./models.ts";
export { OPERATOR_TOOLS, OperatorSession, OperatorSessions, operatorSessions } from "./session.ts";
export type { Connections, OperatorEvent, OperatorListener } from "./session.ts";
export { MainStream, attestOperatorChannel, isAttested, requireAttested } from "./signals.ts";
export type { LoopPort, LoopSignal, MessageOrigin, MessageSource, ModelPort, OperatorAttestation, OperatorChannel, SideEffects, SignalSource } from "./signals.ts";

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
