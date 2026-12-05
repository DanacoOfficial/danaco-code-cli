// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/tools/native/terminal/work/index.ts
// Responsibility:   moduł zestawia definicje narzędzi Work i Monitor w jedną tablicę oraz ponownie eksportuje host zadań, centralę subskrypcji i ustawienia programu wraz z ich typami.
// Dependencies:     moduł korzysta z rdzenia narzędzi oraz z modułów monitor, work, host, hub i settings programu zadań w tle.
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import type { ToolDefinition } from "../../core/index.ts";
import { monitor } from "./monitor.ts";
import { work } from "./work.ts";

/** Niezmienna tablica definicji narzędzi programu zadań w tle: Work i Monitor. */
const tools: readonly ToolDefinition[] = [work, monitor];

export { tools, work, monitor };
export { WORK_SERVICE, TERMINAL_SERVICE, createWorkHost } from "./host.ts";
export type { RecordedCall, WorkHost, WorkHostOptions, ExecutorPort, TerminalSession, TerminalSessions } from "./host.ts";
export { MonitorHub } from "./hub.ts";
export type { HubHost, SubscriptionRequest, SubscriptionView } from "./hub.ts";
export { WORK_DEFAULTS, readWorkSettings } from "./settings.ts";
export type { WorkSettings } from "./settings.ts";

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
