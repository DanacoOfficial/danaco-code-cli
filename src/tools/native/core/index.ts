// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: index (sektor narzędzi natywnych Danaco Code).
// Odpowiedzialność: moduł stanowi publiczną powierzchnię sektora narzędzi natywnych. Ponownie
//   udostępnia wartości i typy modułów składowych sektora, aby pozostałe warstwy produktu odwoływały
//   się do jednego punktu importu zamiast do pojedynczych plików implementacji.
// Zależności: moduły składowe sektora narzędzi natywnych, których symbole są tu ponownie udostępniane.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

export { systemClock, isoStamp, formatDuration } from "./clock.ts";
export type { Clock } from "./clock.ts";
export { DEFAULTS, POOL_NAME, readSettings, toolSetting } from "./settings.ts";
export type { CoreSettings, EnvSource } from "./settings.ts";
export { ToolError, ContextualService, contextual, errorText, validateInput, issuesText, defineTool, defineCommandTool, selectedCommand, hasOperatorRole, requireOperator, operatorRequired } from "./contract.ts";
export type * from "./contract.ts";
export { NATIVE_AREA, SessionStore } from "./session.ts";
export { LIMIT_PARAMETER, RESULTS_DIRECTORY, shapeResult, resolveLimit, cleanOutput } from "./result.ts";
export type { ShapedResult } from "./result.ts";
export { MASK_LABELS, maskMarker, mask, maskResult, maskValue } from "./mask.ts";
export type { MaskKind, MaskSettings } from "./mask.ts";
export { Guard, canonical, isUnder } from "./guard.ts";
export type { GuardOptions, WorkspaceGate } from "./guard.ts";
export { AUDIT_FILE, AUDIT_GENESIS, auditDigest, AuditLog, verifyAudit } from "./audit.ts";
export type { AuditVerdict } from "./audit.ts";
export { METRICS_FILE, MetricsLog, parseMetrics } from "./metrics.ts";
export type { CallMetric, ToolTotals, MetricsSummary } from "./metrics.ts";
export { findWaitingCommand, plainCommand, rejectWaitingCommand, reviewByTerminal } from "./waiting.ts";
export { parseCommandLine, bareText } from "./cmdline.ts";
export type { CommandDialect, CommandLine, CommandUnit, LoopBlock, Word, WordPart, Redirect, Assignment } from "./cmdline.ts";
export { analyzeCommand, operands, optionValue, hasOption, baseName, makeWord } from "./invocation.ts";
export type { Invocation, Unresolved, CommandAnalysis, AnalysisOptions } from "./invocation.ts";
export { inspectWaiting, waitingOf, denyWaiting, MAX_SECONDS, POWER_EXPRESSIONS } from "./waitrules.ts";
export { inspectCode, codeLaunches, foldCode } from "./embedded.ts";
export type { CodeFinding, CodeLaunches } from "./embedded.ts";
export type { WaitingFinding, WaitingOptions } from "./waitrules.ts";
export { timerText, statusText, eventHeading } from "./delivery.ts";
export type { ResultEvent, TimerEvent, StatusEvent, NoticeEvent, OperatorEvent, DefinitionEvent, EscalationEvent, AssistantEvent, DefinitionReason, OperatorMessage, DeliveryEvent, DeliveryChannel, Receipt } from "./delivery.ts";
export { WORK_DIRECTORY, WorkRegistry, isFinished } from "./work.ts";
export { CALL_MARKER, CALL_TOKEN, childEnvironment, killTree } from "./process.ts";
export { SERVICE_DIRECTORY, ServiceManager, processStamp } from "./service.ts";
export { DEFERRED_DIRECTORY, DeferredManager } from "./deferred.ts";
export { FAMILIES, BARE, PROGRAMS, ANNOUNCED_PROGRAMS, FORBIDDEN_WORDS, PARAMETER_EXCEPTIONS, NamingError, family, nameProblems, programProblems, toolProblems, checkNames, requireNames } from "./naming.ts";
export { ToolRegistry, validateCall, withLimit } from "./registry.ts";
export type { WireTool, ValidatedCall } from "./registry.ts";
export { DEFINITION_PARAMETER, SHORT_LIMIT, SHORT_TARGET, SKILL_SECTIONS, ESSENTIAL_SECTIONS, ToolCatalog, pluginOf, skillName, schemaDocument, parseSkill, essentialSkill } from "./catalog.ts";
export type { PluginManifest, ToolManifest, SchemaDocument, SkillDocument, StartCatalog, CatalogPlugin, CatalogTool, LoadedDefinition, CatalogMeasure } from "./catalog.ts";
export { CATALOG_AREA, DefinitionLoader } from "./definitions.ts";
export { SEAL_AREA, SealAuthority, sealAuthority, sealedFile, forgetSeal } from "./seal.ts";
export type { SealReason, SealViolation, SealListener, SealStatus, SealedFile, SealOptions } from "./seal.ts";
export { ISOLATION_PROGRAM_VARIABLE, Isolation, hideArguments, isolatedCommand, systemProgram } from "./isolation.ts";
export type { IsolationStatus, IsolationOptions, Mechanism as IsolationMechanism } from "./isolation.ts";
export { Executor, OPERATOR_RESULTS_DIRECTORY, SEAL_SENDER } from "./executor.ts";
export type { ExecutorOptions, SubmitOptions, OperatorLimits } from "./executor.ts";
export { CONNECTION_FAILURE_EXIT, authorizeRemoteRead, bindTarget, cascadeTransport, describeTransport, isRemoteTransport, localTarget, remoteSpawn } from "./remote.ts";
export type { ReconnectPolicy, RemoteHost, TargetBinding } from "./remote.ts";
export type { ExecutionTransport, FileStat, TransportFs, TransportKind } from "../../../transport/transport.ts";
export type { SshTargetDescriptor, TargetDescriptor, TargetKind } from "../../../config/targets.ts";
export { HEADER, HEADER_LINES, LICENSE_HEADING, TOOLS_EXPORT, headerProblem, checkHeaders, licenseText, checkLicenses, writeLicenses, discoverTools, namesByProgram, checkAll } from "./checks.ts";
export type { LocatedTool, Discovery } from "./checks.ts";

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
