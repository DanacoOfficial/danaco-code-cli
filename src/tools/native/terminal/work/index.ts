// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł: punkt zbiorczy programu zadań w tle Code CLI.
// Odpowiedzialność: moduł zestawia definicje narzędzi Work i Monitor w jedną tablicę oraz ponownie eksportuje
// host zadań, centralę subskrypcji i ustawienia programu wraz z ich typami.
// Zależności: moduł korzysta z rdzenia narzędzi oraz z modułów monitor, work, host, hub i settings programu zadań w tle.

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

// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe produktu Danaco Code udostępniane na warunkach licencji własnościowej;
// redystrybucja oraz modyfikacja bez pisemnej zgody podmiotu uprawnionego są zabronione.
// Wsparcie: support@danaco-group.pl.
// Koniec pliku.
