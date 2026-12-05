// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/tools/bridge/work-panel.ts
// Responsibility:   Panel zadań w tle dla hosta: efekt polecenia `/tasks` wykonywany na wykonawcy narzędzi natywnych sesji.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import type { CommandEffect } from "../../commands/index.ts";
import { runWorkPanel } from "../../view/work-panel.ts";
import type { WorkPanelAction, WorkPanelOutcome } from "../../view/work-panel.ts";
import { nativeSessions } from "./session.ts";
import type { NativeSessions } from "./session.ts";

const TASKS_VIEW = "tasks";

/** Akcja panelu z efektu polecenia; `undefined`, gdy efekt nie dotyczy panelu zadań. */
function workPanelAction(effect: CommandEffect | undefined): WorkPanelAction | undefined {
  if (effect?.kind === "workPanel") return effect.action;
  return effect?.kind === "openView" && effect.view === TASKS_VIEW ? { kind: "show" } : undefined;
}

/** Wykonuje akcję na zadaniach sesji; sesja bez wywołań narzędzi daje panel pusty. */
function sessionWorkPanel(dir: string, action: WorkPanelAction, now: number, sessions: NativeSessions = nativeSessions): WorkPanelOutcome {
  return runWorkPanel(sessions.get(dir)?.native.executor, action, now);
}

export { sessionWorkPanel, workPanelAction };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
