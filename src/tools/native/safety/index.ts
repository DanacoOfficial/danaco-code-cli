// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł: punkt zbiorczy warstwy bezpieczeństwa narzędzi natywnych.
// Odpowiedzialność: moduł otwiera warstwę bezpieczeństwa pojedynczej sesji, łączącą magazyn operacji
// na plikach z magazynem planów dwukrokowych, oraz ponownie udostępnia publiczne symbole podmodułów
// warstwy jako jeden spójny interfejs importu.
// Zależności: moduł korzysta z definicji narzędzi rdzenia narzędzi natywnych oraz z podmodułów plans,
// store, undo, text, syntax, structure, impact, match, verify, change, completeness, overwrite i commands.

import type { ToolDefinition } from "../core/index.ts";
import { PlanStore } from "./plans.ts";
import { ChangeStore } from "./store.ts";
import type { SafetyHost } from "./store.ts";
import { undo } from "./undo.ts";

/** Typ dotyczy: warstwa bezpieczeństwa jednej sesji: magazyn operacji i magazyn planów dwukrokowych. */
interface Safety {
  changes: ChangeStore;
  plans: PlanStore;
}

/** Otwiera warstwę bezpieczeństwa w katalogu sesji kontekstu wywołania (`$DANACO_SESSION/native/safety`). */
function openSafety(host: SafetyHost): Safety {
  return { changes: new ChangeStore(host), plans: new PlanStore(host) };
}

/** Stała dotyczy: narzędzia programu `safety` dla rejestru zbiorczego. */
const tools: readonly ToolDefinition[] = [undo];

export { tools, undo, openSafety };
export type { Safety };
export { sha256, detectEol, toEol, lineStarts, lineAt, splitLines, keepLines, isBinary, decodeText, indentOf, indentUnit, lineChanges, diffStat, unifiedDiff } from "./text.ts";
export type { Eol, LineChange, DiffStat } from "./text.ts";
export { languageOf, scanRegions, regionAt, maskNonCode, findOccurrences, replaceAware } from "./syntax.ts";
export type { RegionKind, Region, AwareOptions, AwareHit, AwareResult } from "./syntax.ts";
export { JsonSyntaxError, structureFormat, outline, findElement, enclosingElement, elementsInRange, describeElement } from "./structure.ts";
export type { Element, ElementKind, StructureFormat } from "./structure.ts";
export { OUTSIDE_ELEMENTS, WHOLE_STRUCTURE, CONTENT_LOSS, ALARM_MARK, analyzeImpact, unconfirmedItems, buildAlarm, describeItem } from "./impact.ts";
export type { ImpactEffect, ImpactItem, ImpactRequest, ImpactReport, AlarmGroup, AlarmInput } from "./impact.ts";
export { locate, adaptReplacement, adaptBlock, replaceTolerant } from "./match.ts";
export type { MatchMode, TextMatch, ReplaceOptions, ReplaceOutcome } from "./match.ts";
export { contextRunner, checkSyntax, newProblems, describeProblem } from "./verify.ts";
export type { SyntaxProblem, CommandRunner, RunOutcome } from "./verify.ts";
export { SAFETY_AREA, ChangeStore, Transaction, Observation, stateMatches, moveEntry, onRestored } from "./store.ts";
export type { SafetyHost, FileAction, FileChange, OperationRecord, OperationMeta, ListFilter, UndoSelector, UndoStep, UndoConflict, UndoPlan, UndoOutcome, RestoreListener } from "./store.ts";
export { PlanStore, fingerprint } from "./plans.ts";
export type { Plan, PlanInput } from "./plans.ts";
export { applyChanges } from "./change.ts";
export type { FileEdit, ChangeRequest, ChangeOutcome, FileProblem } from "./change.ts";
export { findReferences, candidateFiles, formatReferences } from "./completeness.ts";
export type { Reference, ReferenceCategory, ReferenceRequest, ReferenceReport } from "./completeness.ts";
export { DESTRUCTIVE_COMMAND_PATTERNS, inspectCommand } from "./commands.ts";
export type { CommandDialect, CommandEffect, CommandPattern, CommandHit, CommandInspection, InspectOptions } from "./commands.ts";
export { parseCommandLine } from "../core/index.ts";
export type { CommandLine, CommandUnit, LoopBlock, Word, WordPart, Redirect, Assignment } from "../core/index.ts";
export { analyzeCommand } from "../core/index.ts";
export type { Invocation, Unresolved, CommandAnalysis, AnalysisOptions } from "../core/index.ts";
export { inspectWaiting, waitingOf, denyWaiting, MAX_SECONDS } from "../core/index.ts";
export type { WaitingFinding, WaitingOptions } from "../core/index.ts";
export { UNRESOLVED_PROGRAM, inspectAnalysis } from "./commands.ts";
export { planOverwrites, OVERWRITE_THRESHOLD } from "./overwrite.ts";
export type { OverwriteAction, OverwriteTarget, OverwritePlan, PlanOptions } from "./overwrite.ts";

// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe produktu Danaco Code udostępniane na warunkach licencji własnościowej;
// redystrybucja oraz modyfikacja bez pisemnej zgody podmiotu uprawnionego są zabronione.
// Wsparcie: support@danaco-group.pl.
// Koniec pliku.
