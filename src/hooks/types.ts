// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł kontraktów hooków. Odpowiada za kształt celu, kontekstu, decyzji, handlera
// oraz wyniku złożonego z przebiegu całego łańcucha hooków.

import type { Clock } from "../shared/index.ts";
import type { ViewModel } from "../view/view-model.ts";
import type { HookEvent } from "./events.ts";
import type { HookSite } from "./sites.ts";

// --- Cel, kontekst i decyzja pojedynczego hooka ---
type HookTarget = HookEvent | HookSite;

type HookAction = "allow" | "deny" | "ask" | "passthrough";

interface HookContext {
  target: HookTarget;
  sessionId: string;
  signal: AbortSignal;
  clock: Clock;
  hardKillOnBudget: boolean;
}

interface HookDecision {
  action?: HookAction;
  mutatedInput?: unknown;
  reason?: string;
  view?: ViewModel;
}

// --- Handler, rejestracja i wynik łańcucha ---
interface HookHandler {
  name: string;
  isCore?: boolean;
  budgetMs: number;
  run(payload: unknown, context: HookContext): Promise<HookDecision | void> | HookDecision | void;
}

interface HookRegistration {
  target: HookTarget;
  handler: HookHandler;
}

interface DispatchResult {
  action: HookAction;
  input: unknown;
  views: ViewModel[];
  reason?: string;
}

export type { HookTarget, HookAction, HookContext, HookDecision, HookHandler, HookRegistration, DispatchResult };
