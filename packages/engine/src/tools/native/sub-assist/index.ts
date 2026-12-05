// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/tools/native/sub-assist/index.ts
// Responsibility:   Moduł index.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import type { ToolDefinition } from "../core/index.ts";
import { rules as coordinatorRules, subcorAssist } from "./coordinator/index.ts";
import type { ExtraRules } from "./guard/guardian.ts";
import { subpromAssist } from "./prompt/tool.ts";
import { rules as verifierRules, subverAssist } from "./verifier/index.ts";

/** Trzy narzędzia programu; podkatalogi asystentów nie eksportują własnych tablic `tools`. */
const tools: readonly ToolDefinition[] = [subpromAssist, subcorAssist, subverAssist];

/** Dodatkowe reguły deterministyczne z podkatalogów asystentów; wartość dla pola `rules` funkcji `createWiring`. */
const GUARD_RULES: { subcor?: ExtraRules; subver?: ExtraRules } = {
  ...(coordinatorRules === undefined ? {} : { subcor: coordinatorRules }),
  ...(verifierRules === undefined ? {} : { subver: verifierRules }),
};

export { tools, subpromAssist, subcorAssist, subverAssist, GUARD_RULES };
export { GUARD_IDS, createWiring } from "./wiring.ts";
export type { GuardId, Wiring, WiringOptions } from "./wiring.ts";
export { OperatorGate, hasOperatorRole, requireOperator } from "./shared/access.ts";
export type { Submit } from "./shared/access.ts";
export { AGENT_TOOLS, ASSISTANT_IDS, ASSISTANT_TOOLS, EDIT_TOOLS, PROFILES, denialReason, grantOf, guardOf, isForbiddenTool, profileOf, profileOfTool } from "./shared/profile.ts";
export type { AssistantId, AssistantKind, AssistantProfile, GuardAutonomy, GuardDriver, GuardMode, GuardProfile, InterventionType, ToolGrant } from "./shared/profile.ts";
export { AREA, PREFIX, SERVICES, guardService, readAssistSettings, toolsService } from "./shared/settings.ts";
export type { AssistSettings } from "./shared/settings.ts";
export { PROGRAM_DIRECTORY, loadInstructions } from "./shared/instructions.ts";
export type { Instructions } from "./shared/instructions.ts";
export { ModelFailure, buildRequest, requireAssistantModel, requireProfiledRequest } from "./shared/model.ts";
export type { AssistantModel, ModelMessage, ModelReply, ModelRequest, ToolCall, ToolSpec } from "./shared/model.ts";
export { TOKENS_VARIABLE, cliModel } from "./shared/gateway.ts";
export { renderMainContext } from "./shared/context.ts";
export type { MainContextProvider, MainMessage, MainSessionContext, MainTask } from "./shared/context.ts";
export { createAssistantChecks } from "./shared/checks.ts";
export type { AssistantChecks, AssistantTools, ChecksOptions, ToolOutcome } from "./shared/checks.ts";
export { converse } from "./shared/loop.ts";
export type { LoopOptions, LoopRuntime } from "./shared/loop.ts";
export { isBusy, unblocked, withFileLock } from "./shared/lock.ts";
export type { LockOptions, RetryOptions } from "./shared/lock.ts";
export { EVENTS_FILE, LOCK_FILE, STATE_FILE, WindowStore, optionalService, setWindowOpen } from "./shared/window.ts";
export type { BaseState, EventType, WindowAction, WindowEvent, WindowSink, WindowState } from "./shared/window.ts";
export { DISPATCH_COMMAND, OPERATOR_MESSAGE } from "./prompt/dispatch.ts";
export type { PromptQueuePort, QueuedPrompt } from "./prompt/dispatch.ts";
export { AssistStore } from "./prompt/store.ts";
export type { AssistState, Proposal, ProposalState, Question, SideMessage, Version } from "./prompt/store.ts";
export { windowView } from "./prompt/view.ts";
export type { ProposalView, WindowView } from "./prompt/view.ts";
export { EventQueue, cutMiddle, inert, isChangingEvent, isReadEvent, renderBatch } from "./guard/events.ts";
export type { Batch, MainEvent, MainEventKind, MainListener, MainSessionStream, ReadSummary } from "./guard/events.ts";
export { ParallelDriver, PeriodicDriver, TurnEndDriver, periodicAssignment } from "./guard/drivers.ts";
export { Backlog, COMPACT_ROWS } from "./guard/backlog.ts";
export { ScheduleKeeper, missingSchedule, scheduleName } from "./guard/schedule.ts";
export type { GuardSchedule, ScheduleEntry } from "./guard/schedule.ts";
export { directDenial, pointerDenial, pointerOf, rangeDenial, screened } from "./guard/rollback.ts";
export type { Pointer, RollbackScope } from "./guard/rollback.ts";
export type { Assignment, Driver, DriverOptions } from "./guard/drivers.ts";
export { Guardian, INTERRUPTED, sessionAudit } from "./guard/guardian.ts";
export type { ExtraRules, GuardPort, GuardianOptions, RuleScope } from "./guard/guardian.ts";
export { FIXED_RULES, basisDenial, basisLabel, fixedRule, fixedRulesText } from "./guard/basis.ts";
export type { BasisClaim, FixedRule } from "./guard/basis.ts";
export { Interventions, ROLLBACK_TOOLS, basisOf, controlText } from "./guard/intervention.ts";
export type { Actuators, ControlMeta, InterventionMeta, InterventionPlan, MainControl } from "./guard/intervention.ts";
export { KINDS, LedgerStore, REACTIONS, ledgerText, parseRule } from "./guard/ledger.ts";
export type { Agreement, AgreementDraft, AgreementKind, AgreementState, LedgerActor, LedgerReader, LedgerRule, LedgerState, Matcher } from "./guard/ledger.ts";
export { REPORTED_KEEP, checkRules, cleanPath, emptyMemory, pathMatches } from "./guard/rules.ts";
export type { RuleMemory, Violation } from "./guard/rules.ts";
export { EVERY_MIN_DEFAULT, EVERY_MIN_MAX, PERIODIC, effectiveModes, effectiveTrigger, modeVariables, readGuardSettings, triggerText, triggerVariables, triggersOf } from "./guard/modes.ts";
export type { EffectiveModes, EffectiveTrigger, GuardSettings, GuardTrigger, ModeChoice, WorkingTrigger } from "./guard/modes.ts";
export { BACKLOG_FILE, GuardStore, JOURNAL_FILE } from "./guard/store.ts";
export type { Assessment, GuardMessage, GuardState, Intervention, InterventionOrigin, InterventionState, RollbackStep, VerdictStatus } from "./guard/store.ts";
export { hasVerdict, parseVerdict } from "./guard/verdict.ts";
export type { Verdict } from "./guard/verdict.ts";
export { assess, defaultBrief } from "./guard/assess.ts";
export type { AssessHooks, AssessRequest, BriefInput, Followup, GuardRuntime } from "./guard/assess.ts";
export { guardView } from "./guard/view.ts";
export type { GuardView, Toggle } from "./guard/view.ts";
export { defineGuardTool } from "./guard/tool.ts";
export type { GuardExtension } from "./guard/tool.ts";
export { MainSessionSimulator, ScheduleSimulator } from "./guard/simulator.ts";
export type { ControlRecord } from "./guard/simulator.ts";

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
