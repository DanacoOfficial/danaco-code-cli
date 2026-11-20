// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Panel zadań w tle dla hosta: efekt polecenia `/tasks` wykonywany na wykonawcy narzędzi natywnych sesji.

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

//
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie objęte licencją własnościową Danaco Official; wykorzystanie wyłącznie na warunkach
// licencji produktu Danaco Code.
// Kontakt wsparcia: support@danaco-group.pl
// Koniec pliku.
