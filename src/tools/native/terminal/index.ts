// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: terminal (program Danaco Terminal w sektorze narzędzi natywnych Danaco Code).
// Odpowiedzialność: moduł pełni funkcję punktu wejścia programu Danaco Terminal i ponownie
//   eksportuje definicje narzędzi Bash oraz PowerShell, a także publiczne funkcje przeglądu
//   poleceń, obsługi sesji terminala i odczytu ustawień, aby pozostałe części produktu
//   korzystały z jednego spójnego interfejsu.
// Zależności: typ ToolDefinition z modułu wspólnego narzędzi natywnych oraz moduły bash,
//   powershell, guard, session i settings programu Danaco Terminal.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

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

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
