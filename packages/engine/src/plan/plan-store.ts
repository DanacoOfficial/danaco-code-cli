// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/plan/plan-store.ts
// Responsibility:   moduł definiuje magazyn stanu trybu planu zgodny z kontraktem StateStore, obejmujący tryb planu i tryb uprawnień przywracany po wyjściu, dokument planu z krokami oraz obsługę akceptacji operatora. Magazyn przetwarza polecenia na zdarzenia, odtwarza stan ze zdarzeń, udostępnia model widoku, tworzy i odtwarza migawkę stanu oraz kontroluje niezmienniki i stan zdrowia. Załączniki przygotowywane dla następnej tury odpowiadają typom plan_mode, plan_mode_exit oraz plan_mode_reentry.
// Dependencies:     moduł korzysta z konstruktorów wyniku err i ok oraz typu Result modułu shared, z typów i funkcji sektora rdzenia obejmujących kontrakt magazynu stanu, model widoku i raport zdrowia, a także z konfiguracji grupy PLAN i czystych reguł trybu planu modułu transitions.
// Author:           Danaco Official
// Version:          1.1.0
// License:          see the LICENSE file or https://www.danaco-group.pl

import { err, ok } from "@danaco-code-cli/shared/index.ts";
import type { Result } from "@danaco-code-cli/shared/index.ts";
import type { ContentBlob, CoreConfig, EnvelopedEvent, HealthReport, StateStore, StoreCommand, StoreEvent, ViewModel } from "../core/index.ts";
import { HEALTH_OK, violations } from "../core/index.ts";
import type { PlanConfig } from "./keys.ts";
import type { ApprovalRequest, ApprovalResponse, PlanDocument, PlanMode, PlanStep, ReminderKind, StepStatus } from "./transitions.ts";
import { bindApproval, canTransition, currentStep, dependenciesSatisfied, isEditable, isExecutable, isValidSlug, pickSlug, planReturnMode, progressOf, reminderFor, reorderSteps, stepViolations } from "./transitions.ts";

/** To załącznik trybu planu przygotowany dla następnej tury, opisujący rodzaj, przypomnienie i stan pliku planu. */
interface PlanAttachment {
  readonly type: "plan_mode" | "plan_mode_exit" | "plan_mode_reentry";
  readonly reminder?: ReminderKind;
  readonly planFilePath: string;
  readonly planExists: boolean;
}

/** To pełny stan magazynu trybu planu obejmujący tryb, dokument, dane przypomnień oraz dane akceptacji. */
interface PlanState {
  readonly mode: PlanMode;
  readonly returnMode: string;
  readonly document: PlanDocument | null;
  readonly planFilePath: string | null;
  readonly fileExists: boolean;
  readonly hasExitedBefore: boolean;
  readonly pendingAttachment: PlanAttachment | null;
  readonly remindersSent: number;
  readonly turnsSinceReminder: number;
  readonly pendingApproval: ApprovalRequest | null;
  readonly lastResponse: ApprovalResponse | null;
  readonly feedback: string | null;
  readonly slugSeed: string | undefined;
}

/** Suma zdarzeń magazynu trybu planu; każdy wariant utrwala pojedynczą zmianę stanu. */
type PlanEvent =
  | (StoreEvent<{ returnMode: string; slug: string; planFilePath: string; collided: boolean }> & { type: "plan.entered" })
  | (StoreEvent<{ returnMode: string; planExists: boolean }> & { type: "plan.exited" })
  | (StoreEvent<{ document: PlanDocument }> & { type: "plan.document.replaced" })
  | (StoreEvent<{ exists: boolean }> & { type: "plan.file.observed" })
  | (StoreEvent<{ step: PlanStep; index?: number }> & { type: "plan.step.added" })
  | (StoreEvent<{ id: string; text?: string; owner?: string; dependsOn?: readonly string[] }> & { type: "plan.step.edited" })
  | (StoreEvent<{ id: string }> & { type: "plan.step.removed" })
  | (StoreEvent<{ order: readonly string[] }> & { type: "plan.steps.reordered" })
  | (StoreEvent<{ id: string; status: StepStatus }> & { type: "plan.step.marked" })
  | (StoreEvent<{ request: ApprovalRequest }> & { type: "plan.approval.requested" })
  | (StoreEvent<{ response: ApprovalResponse; binding: string }> & { type: "plan.approval.answered" })
  | (StoreEvent<{ mode: PlanMode }> & { type: "plan.mode.changed" })
  | (StoreEvent<{ attachment: PlanAttachment | null }> & { type: "plan.attachment.armed" })
  | (StoreEvent<null> & { type: "plan.attachment.consumed" })
  | (StoreEvent<null> & { type: "plan.turn.passed" })
  | (StoreEvent<null> & { type: "plan.reset" });

/** Suma poleceń magazynu trybu planu; każdy wariant żąda pojedynczej operacji przetwarzanej na zdarzenia. */
type PlanCommand =
  | (StoreCommand<{ returnMode?: string; slugSeed?: string; takenFiles?: readonly string[]; slug?: string }> & { type: "plan.enter" })
  | (StoreCommand<{ reason?: string }> & { type: "plan.exit" })
  | (StoreCommand<{ title?: string; steps?: readonly PlanStep[]; notes?: string }> & { type: "plan.setDocument" })
  | (StoreCommand<{ exists: boolean }> & { type: "plan.observeFile" })
  | (StoreCommand<{ step: PlanStep; index?: number }> & { type: "plan.addStep" })
  | (StoreCommand<{ id: string; text?: string; owner?: string; dependsOn?: readonly string[] }> & { type: "plan.editStep" })
  | (StoreCommand<{ id: string }> & { type: "plan.removeStep" })
  | (StoreCommand<{ order: readonly string[] }> & { type: "plan.reorderSteps" })
  | (StoreCommand<{ id: string; status: StepStatus }> & { type: "plan.markStep" })
  | (StoreCommand<{ requestId: string; from: string; planDigest: string; planBytes: number }> & { type: "plan.propose" })
  | (StoreCommand<{ response: ApprovalResponse; requireDigest?: boolean }> & { type: "plan.respond" })
  | (StoreCommand<null> & { type: "plan.startExecution" })
  | (StoreCommand<null> & { type: "plan.complete" })
  | (StoreCommand<null> & { type: "plan.consumeAttachment" })
  | (StoreCommand<null> & { type: "plan.turnPassed" })
  | (StoreCommand<null> & { type: "plan.reset" });

/** To model widoku magazynu trybu planu udostępniający stan planu w postaci przeznaczonej do prezentacji. */
interface PlanView extends ViewModel {
  readonly kind: "plan";
  readonly mode: PlanMode;
  readonly returnMode: string;
  readonly slug: string | null;
  readonly planFilePath: string | null;
  readonly fileExists: boolean;
  readonly steps: readonly PlanStep[];
  readonly progress: number;
  readonly currentStepId: string | null;
  readonly awaitingOperator: boolean;
  readonly feedback: string | null;
  readonly editable: boolean;
  readonly pendingAttachment: PlanAttachment | null;
}

/** To zależności magazynu trybu planu: konfiguracja grupy PLAN oraz funkcja zwracająca losowe słowo. */
interface PlanStoreDeps {
  readonly config: PlanConfig;
  readonly randomWord: () => string;
}

/**
 * Tworzy stan początkowy magazynu trybu planu z wartościami wynikającymi z konfiguracji. Stan
 * początkowy odpowiada trybowi wyłączonemu bez dokumentu planu, bez oczekującej akceptacji i bez
 * przygotowanego załącznika.
 *
 * @param config Konfiguracja grupy PLAN dostarczająca między innymi domyślny tryb powrotu.
 * @returns Stan początkowy magazynu trybu planu.
 */
function initialState(config: PlanConfig): PlanState {
  return {
    mode: "off",
    returnMode: config.returnMode,
    document: null,
    planFilePath: null,
    fileExists: false,
    hasExitedBefore: false,
    pendingAttachment: null,
    remindersSent: 0,
    turnsSinceReminder: 0,
    pendingApproval: null,
    lastResponse: null,
    feedback: null,
    slugSeed: undefined,
  };
}

/**
 * Składa ścieżkę pliku planu z katalogu dokumentów planu, identyfikatora dokumentu oraz rozszerzenia
 * pliku określonych w konfiguracji.
 *
 * @param config Konfiguracja grupy PLAN dostarczająca katalog oraz rozszerzenie pliku.
 * @param slug Identyfikator dokumentu planu.
 * @returns Ścieżka pliku planu właściwa dla podanego identyfikatora.
 */
function planFilePath(config: PlanConfig, slug: string): string {
  return `${config.directory}/${slug}${config.fileSuffix}`;
}

/**
 * Zwraca nowy stan z podstawionym dokumentem planu, pozostawiając pozostałe pola stanu bez zmiany.
 *
 * @param state Stan bieżący magazynu trybu planu.
 * @param document Dokument planu podstawiany do stanu.
 * @returns Nowy stan zawierający podany dokument.
 */
function withDocument(state: PlanState, document: PlanDocument): PlanState {
  return { ...state, document };
}

/**
 * Zwraca nowy stan, w którym krok o podanym identyfikatorze został przekształcony podaną funkcją, a
 * pozostałe kroki pozostały bez zmiany. Brak dokumentu planu skutkuje zwróceniem stanu bieżącego.
 *
 * @param state Stan bieżący magazynu trybu planu.
 * @param id Identyfikator kroku podlegającego przekształceniu.
 * @param update Funkcja przekształcająca wskazany krok.
 * @returns Nowy stan z przekształconym krokiem albo stan bieżący, gdy dokument nie istnieje.
 */
function mapStep(state: PlanState, id: string, update: (step: PlanStep) => PlanStep): PlanState {
  if (!state.document) return state;
  return withDocument(state, { ...state.document, steps: state.document.steps.map((step) => (step.id === id ? update(step) : step)) });
}

/**
 * Tworzy magazyn stanu trybu planu zgodny z kontraktem StateStore. Magazyn inicjalizuje stan,
 * przetwarza polecenia na zdarzenia, odtwarza stan ze zdarzeń, udostępnia model widoku, tworzy oraz
 * odtwarza migawkę stanu, a także kontroluje niezmienniki i stan zdrowia. Edycja dokumentu planu jest
 * dopuszczalna wyłącznie w trybach planning oraz rejected, a wykonanie kroków wyłącznie w trybach
 * approved oraz executing.
 *
 * @param deps Zależności magazynu obejmujące konfigurację grupy PLAN oraz funkcję losującą słowo.
 * @returns Magazyn stanu trybu planu zgodny z kontraktem StateStore.
 */
function createPlanStore(deps: PlanStoreDeps): StateStore<PlanState, PlanEvent, PlanCommand, PlanView> {
  const { config } = deps;
  return {
    id: "plan",
    schemaVersion: 1,

    init(_core: CoreConfig): PlanState {
      return initialState(config);
    },

    reduce(state: PlanState, event: EnvelopedEvent): PlanState {
      switch (event.type) {
        case "plan.entered": {
          const payload = event.payload as { returnMode: string; slug: string; planFilePath: string; collided: boolean };
          const reentry = state.hasExitedBefore && state.fileExists;
          return {
            ...state,
            mode: "planning",
            returnMode: payload.returnMode,
            planFilePath: payload.planFilePath,
            document: state.document && state.document.slug === payload.slug ? state.document : { slug: payload.slug, title: "", steps: [], notes: "" },
            pendingAttachment: { type: reentry ? "plan_mode_reentry" : "plan_mode", reminder: "full", planFilePath: payload.planFilePath, planExists: state.fileExists },
            remindersSent: 1,
            turnsSinceReminder: 0,
            feedback: null,
          };
        }
        case "plan.exited": {
          const payload = event.payload as { returnMode: string; planExists: boolean };
          return {
            ...state,
            mode: "off",
            returnMode: payload.returnMode,
            hasExitedBefore: true,
            pendingApproval: null,
            pendingAttachment: { type: "plan_mode_exit", planFilePath: state.planFilePath ?? "", planExists: payload.planExists },
          };
        }
        case "plan.document.replaced":
          return withDocument(state, (event.payload as { document: PlanDocument }).document);
        case "plan.file.observed":
          return { ...state, fileExists: (event.payload as { exists: boolean }).exists };
        case "plan.step.added": {
          const payload = event.payload as { step: PlanStep; index?: number };
          if (!state.document) return state;
          const steps = [...state.document.steps];
          steps.splice(payload.index ?? steps.length, 0, payload.step);
          return withDocument(state, { ...state.document, steps });
        }
        case "plan.step.edited": {
          const payload = event.payload as { id: string; text?: string; owner?: string; dependsOn?: readonly string[] };
          return mapStep(state, payload.id, (step) => ({ ...step, ...(payload.text !== undefined && { text: payload.text }), ...(payload.owner !== undefined && { owner: payload.owner }), ...(payload.dependsOn !== undefined && { dependsOn: payload.dependsOn }) }));
        }
        case "plan.step.removed": {
          const id = (event.payload as { id: string }).id;
          if (!state.document) return state;
          return withDocument(state, { ...state.document, steps: state.document.steps.filter((step) => step.id !== id).map((step) => ({ ...step, dependsOn: step.dependsOn.filter((dependency) => dependency !== id) })) });
        }
        case "plan.steps.reordered": {
          const order = (event.payload as { order: readonly string[] }).order;
          if (!state.document) return state;
          const byId = new Map(state.document.steps.map((step) => [step.id, step]));
          return withDocument(state, { ...state.document, steps: order.map((id) => byId.get(id)).filter((step): step is PlanStep => step !== undefined) });
        }
        case "plan.step.marked": {
          const payload = event.payload as { id: string; status: StepStatus };
          const marked = mapStep(state, payload.id, (step) => ({ ...step, status: payload.status }));
          return marked.mode === "approved" && payload.status === "in_progress" ? { ...marked, mode: "executing" } : marked;
        }
        case "plan.approval.requested":
          return { ...state, mode: "awaiting_approval", pendingApproval: (event.payload as { request: ApprovalRequest }).request, feedback: null };
        case "plan.approval.answered": {
          const payload = event.payload as { response: ApprovalResponse; binding: string };
          if (payload.binding !== "bound") return { ...state, lastResponse: payload.response };
          const answered = state.pendingApproval ? { ...state.pendingApproval, answered: true } : null;
          if (!payload.response.approved) return { ...state, mode: "rejected", pendingApproval: answered, lastResponse: payload.response, feedback: payload.response.feedback ?? null };
          const returnMode = planReturnMode(payload.response.permissionMode, state.returnMode);
          const base = { ...state, mode: "approved" as PlanMode, pendingApproval: answered, lastResponse: payload.response, feedback: payload.response.feedback ?? null, returnMode };
          return config.autoExitOnApprove ? { ...base, mode: "off", hasExitedBefore: true, pendingAttachment: { type: "plan_mode_exit", planFilePath: state.planFilePath ?? "", planExists: state.fileExists } } : base;
        }
        case "plan.mode.changed":
          return { ...state, mode: (event.payload as { mode: PlanMode }).mode };
        case "plan.attachment.armed":
          return { ...state, pendingAttachment: (event.payload as { attachment: PlanAttachment | null }).attachment };
        case "plan.attachment.consumed":
          return { ...state, pendingAttachment: null };
        case "plan.turn.passed": {
          if (state.mode === "off") return state;
          const turns = state.turnsSinceReminder + 1;
          const reminder = reminderFor({ turnsSinceLast: turns, attachmentsSoFar: state.remindersSent, forceFull: false }, config);
          if (reminder === undefined || state.pendingAttachment !== null) return { ...state, turnsSinceReminder: turns };
          return { ...state, turnsSinceReminder: 0, remindersSent: state.remindersSent + 1, pendingAttachment: { type: "plan_mode", reminder, planFilePath: state.planFilePath ?? "", planExists: state.fileExists } };
        }
        case "plan.reset":
          return initialState(config);
        default:
          return state;
      }
    },

    apply(state: PlanState, command: PlanCommand): Result<readonly PlanEvent[], Error> {
      switch (command.type) {
        case "plan.enter": {
          if (!canTransition(state.mode, "planning")) return err(new Error(`Plan mode cannot be entered from ${state.mode}`));
          const taken = new Set(command.payload.takenFiles ?? []);
          let slug = command.payload.slug ?? state.document?.slug;
          let collided = false;
          if (slug !== undefined && !isValidSlug(slug)) return err(new Error(`Invalid plan slug: ${JSON.stringify(slug)}`));
          if (slug === undefined) {
            const picked = pickSlug(command.payload.slugSeed, taken, deps.randomWord, { words: config.slugWords, maxLength: config.slugMaxLength, retries: config.slugCollisionRetries, suffix: config.fileSuffix });
            slug = picked.slug;
            collided = picked.collided;
          }
          return ok([{ type: "plan.entered", payload: { returnMode: planReturnMode(command.payload.returnMode, state.returnMode), slug, planFilePath: planFilePath(config, slug), collided } }]);
        }
        case "plan.exit":
          if (state.mode === "off") return err(new Error("You are not in plan mode"));
          if (state.mode === "awaiting_approval" && config.approvalRequired) return err(new Error("The plan awaits the operator's decision; answer it before leaving plan mode"));
          return ok([{ type: "plan.exited", payload: { returnMode: state.returnMode, planExists: state.fileExists } }]);
        case "plan.setDocument": {
          if (!state.document) return err(new Error("There is no plan document; enter plan mode first"));
          if (!isEditable(state.mode)) return err(new Error(`The plan cannot be edited while the mode is ${state.mode}`));
          const steps = command.payload.steps ?? state.document.steps;
          if (steps.length > config.maxSteps) return err(new Error(`The plan exceeds the step limit (${config.maxSteps})`));
          const problems = stepViolations(steps);
          if (problems.length > 0) return err(new Error(problems.join("; ")));
          return ok([{ type: "plan.document.replaced", payload: { document: { ...state.document, title: command.payload.title ?? state.document.title, steps, notes: command.payload.notes ?? state.document.notes } } }]);
        }
        case "plan.observeFile":
          return ok([{ type: "plan.file.observed", payload: { exists: command.payload.exists } }]);
        case "plan.addStep": {
          if (!state.document) return err(new Error("There is no plan document; enter plan mode first"));
          if (!isEditable(state.mode)) return err(new Error(`The plan cannot be edited while the mode is ${state.mode}`));
          if (state.document.steps.length >= config.maxSteps) return err(new Error(`The plan exceeds the step limit (${config.maxSteps})`));
          if (command.payload.step.text.trim() === "") return err(new Error("step text must not be empty"));
          const steps = [...state.document.steps];
          steps.splice(command.payload.index ?? steps.length, 0, command.payload.step);
          const problems = stepViolations(steps);
          if (problems.length > 0) return err(new Error(problems.join("; ")));
          return ok([{ type: "plan.step.added", payload: command.payload }]);
        }
        case "plan.editStep": {
          if (!state.document?.steps.some((step) => step.id === command.payload.id)) return err(new Error(`unknown step ${command.payload.id}`));
          if (!isEditable(state.mode)) return err(new Error(`The plan cannot be edited while the mode is ${state.mode}`));
          if (command.payload.text !== undefined && command.payload.text.trim() === "") return err(new Error("step text must not be empty"));
          if (command.payload.dependsOn !== undefined) {
            const steps = state.document.steps.map((step) => (step.id === command.payload.id ? { ...step, dependsOn: command.payload.dependsOn ?? step.dependsOn } : step));
            const problems = stepViolations(steps);
            if (problems.length > 0) return err(new Error(problems.join("; ")));
          }
          return ok([{ type: "plan.step.edited", payload: command.payload }]);
        }
        case "plan.removeStep":
          if (!state.document?.steps.some((step) => step.id === command.payload.id)) return err(new Error(`unknown step ${command.payload.id}`));
          if (!isEditable(state.mode)) return err(new Error(`The plan cannot be edited while the mode is ${state.mode}`));
          return ok([{ type: "plan.step.removed", payload: command.payload }]);
        case "plan.reorderSteps": {
          if (!state.document) return err(new Error("There is no plan document; enter plan mode first"));
          if (!isEditable(state.mode)) return err(new Error(`The plan cannot be edited while the mode is ${state.mode}`));
          const reordered = reorderSteps(state.document.steps, command.payload.order);
          if (!reordered.ok) return reordered;
          return ok([{ type: "plan.steps.reordered", payload: { order: command.payload.order } }]);
        }
        case "plan.markStep": {
          const step = state.document?.steps.find((candidate) => candidate.id === command.payload.id);
          if (!step || !state.document) return err(new Error(`unknown step ${command.payload.id}`));
          if (!isExecutable(state.mode)) return err(new Error(`Steps can be executed only after approval, not while the mode is ${state.mode}`));
          if ((command.payload.status === "in_progress" || command.payload.status === "done") && !dependenciesSatisfied(step, state.document.steps)) return err(new Error(`step ${step.id} has unfinished dependencies`));
          return ok([{ type: "plan.step.marked", payload: command.payload }]);
        }
        case "plan.propose": {
          if (state.mode !== "planning" && state.mode !== "rejected") return err(new Error(state.mode === "off" ? "You are not in plan mode" : `A plan cannot be proposed while the mode is ${state.mode}`));
          if (!state.document || (state.document.steps.length === 0 && !state.fileExists)) return err(new Error("The plan is empty; write the plan before requesting approval"));
          if (command.payload.planBytes > config.maxPlanBytes) return err(new Error(`The plan is too large (${command.payload.planBytes} bytes > ${config.maxPlanBytes})`));
          if (command.payload.requestId === "") return err(new Error("requestId must not be empty"));
          if (!config.approvalRequired) return ok([{ type: "plan.mode.changed", payload: { mode: "approved" } }]);
          return ok([{ type: "plan.approval.requested", payload: { request: { requestId: command.payload.requestId, from: command.payload.from, planFilePath: state.planFilePath ?? "", planDigest: command.payload.planDigest, at: 0, answered: false } } }]);
        }
        case "plan.respond": {
          if (state.mode !== "awaiting_approval") return err(new Error("No plan awaits approval"));
          const binding = bindApproval(state.pendingApproval ?? undefined, command.payload.response, command.payload.requireDigest ?? false);
          return ok([{ type: "plan.approval.answered", payload: { response: command.payload.response, binding } }]);
        }
        case "plan.startExecution":
          if (state.mode !== "approved") return err(new Error(`Execution can start only from approved, not ${state.mode}`));
          return ok([{ type: "plan.mode.changed", payload: { mode: "executing" } }]);
        case "plan.complete": {
          if (!isExecutable(state.mode)) return err(new Error(`The plan is not being executed (mode ${state.mode})`));
          const unfinished = state.document?.steps.filter((step) => step.status === "pending" || step.status === "in_progress") ?? [];
          if (unfinished.length > 0) return err(new Error(`${unfinished.length} step(s) are still unfinished`));
          return ok([{ type: "plan.exited", payload: { returnMode: state.returnMode, planExists: state.fileExists } }]);
        }
        case "plan.consumeAttachment":
          return ok([{ type: "plan.attachment.consumed", payload: null }]);
        case "plan.turnPassed":
          return ok([{ type: "plan.turn.passed", payload: null }]);
        case "plan.reset":
          return ok([{ type: "plan.reset", payload: null }]);
      }
    },

    selectView(state: PlanState, _core: CoreConfig, seq: number): PlanView {
      const steps = state.document?.steps ?? [];
      return {
        kind: "plan",
        title: state.document?.title || "Plan",
        updatedSeq: seq,
        mode: state.mode,
        returnMode: state.returnMode,
        slug: state.document?.slug ?? null,
        planFilePath: state.planFilePath,
        fileExists: state.fileExists,
        steps,
        progress: progressOf(steps),
        currentStepId: currentStep(steps)?.id ?? null,
        awaitingOperator: state.mode === "awaiting_approval",
        feedback: state.feedback,
        editable: isEditable(state.mode),
        pendingAttachment: state.pendingAttachment,
      };
    },

    snapshot(state: PlanState): ContentBlob {
      return { schemaVersion: 1, data: state };
    },

    restore(blob: ContentBlob): PlanState {
      return blob.data as PlanState;
    },

    invariants(state: PlanState) {
      const list: string[] = [];
      if (state.document) list.push(...stepViolations(state.document.steps));
      if (state.mode === "awaiting_approval" && state.pendingApproval === null) list.push("awaiting approval without a pending request");
      if (state.mode !== "off" && state.planFilePath === null) list.push("plan mode active without a plan file path");
      return violations(list);
    },

    healthProbe(state: PlanState): HealthReport {
      if (state.mode === "awaiting_approval") return { level: "degraded", details: ["the plan awaits the operator's decision"] };
      return HEALTH_OK;
    },
  };
}

export { createPlanStore, planFilePath, initialState };
export type { PlanAttachment, PlanState, PlanEvent, PlanCommand, PlanView, PlanStoreDeps };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
