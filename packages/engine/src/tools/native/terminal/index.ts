// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/tools/native/terminal/index.ts
// Responsibility:   moduł pełni funkcję punktu wejścia programu Danaco Terminal i ponownie eksportuje definicje narzędzi Bash oraz PowerShell, a także publiczne funkcje przeglądu poleceń, obsługi sesji terminala i odczytu ustawień, aby pozostałe części produktu korzystały z jednego spójnego interfejsu.
// Dependencies:     typ ToolDefinition z modułu wspólnego narzędzi natywnych oraz moduły bash, powershell, guard, session i settings programu Danaco Terminal.
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import type { ToolDefinition } from "../core/index.ts";
import { bash } from "./bash.ts";
import { powershell } from "./powershell.ts";

/** Zbiór definicji narzędzi programu Danaco Terminal udostępnianych środowisku wykonawczemu narzędzi natywnych. */
const tools: readonly ToolDefinition[] = [bash, powershell] as readonly ToolDefinition[];

export { tools, bash, powershell };
export { reviewCommand } from "./guard.ts";
export { listSessions, sessionsService, sessionCwd, stateDirectory } from "./session.ts";
export type { SessionInfo, SessionEntry, Dialect } from "./session.ts";
export { readTerminalSettings } from "./settings.ts";
export type { TerminalSettings } from "./settings.ts";

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
