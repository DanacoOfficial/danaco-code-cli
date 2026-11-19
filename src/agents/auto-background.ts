// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Auto-przejście polecenia pierwszego planu w tło po progu czasu: wylicza efektywny limit jak
// odpowiednik AUTO_BACKGROUND_TIMEOUT_MS i decyduje o tle na podstawie czasu albo klasyfikatora.

import type { AutoBackgroundConfig } from "./shared-types.ts";

const AUTO_BACKGROUND_FLOOR_MS = 1000;

const DEFAULT_AUTO_BACKGROUND_CONFIG: AutoBackgroundConfig = {
  enabled: false,
  timeoutMs: 0,
  classifierModel: "",
};

interface AutoBackgroundInput {
  requestedTimeoutMs: number;
  isMainAgent: boolean;
  canAutoBackground: boolean;
  subagentCapMs?: number;
  config?: AutoBackgroundConfig;
}

type AutoBackgroundReason = "disabled" | "within-timeout" | "timeout-elapsed" | "classifier-yes" | "classifier-no";

interface AutoBackgroundDecision {
  background: boolean;
  reason: AutoBackgroundReason;
  effectiveTimeoutMs: number;
}

interface AutoBackgroundEvaluation extends AutoBackgroundInput {
  elapsedMs: number;
  classifierVote?: boolean;
}

interface AutoBackgroundClassifier {
  classify(sample: string): Promise<boolean>;
}

function configOf(input: AutoBackgroundInput): AutoBackgroundConfig {
  return input.config ?? DEFAULT_AUTO_BACKGROUND_CONFIG;
}

function autoBackgroundCap(input: AutoBackgroundInput): number {
  return input.isMainAgent ? configOf(input).timeoutMs : input.subagentCapMs ?? 0;
}

function autoBackgroundActive(input: AutoBackgroundInput): boolean {
  const cap = autoBackgroundCap(input);
  return input.canAutoBackground && configOf(input).enabled && Number.isFinite(cap) && cap > 0;
}

/** Efektywny czas progu tła: bez aktywnego auto-tła czas żądany, inaczej zawężony do limitu rodzica. */
function resolveAutoBackgroundTimeout(input: AutoBackgroundInput): number {
  if (!autoBackgroundActive(input)) return input.requestedTimeoutMs;
  const cap = Math.max(autoBackgroundCap(input), AUTO_BACKGROUND_FLOOR_MS);
  return Math.min(input.requestedTimeoutMs, cap);
}

/** Głos klasyfikatora „nie" wstrzymuje tło, „tak" je wymusza; bez głosu rozstrzyga upływ limitu. */
function evaluateAutoBackground(input: AutoBackgroundEvaluation): AutoBackgroundDecision {
  const effectiveTimeoutMs = resolveAutoBackgroundTimeout(input);
  if (!autoBackgroundActive(input)) return { background: false, reason: "disabled", effectiveTimeoutMs };
  if (input.classifierVote === false) return { background: false, reason: "classifier-no", effectiveTimeoutMs };
  if (input.classifierVote === true) return { background: true, reason: "classifier-yes", effectiveTimeoutMs };
  if (input.elapsedMs >= effectiveTimeoutMs) return { background: true, reason: "timeout-elapsed", effectiveTimeoutMs };
  return { background: false, reason: "within-timeout", effectiveTimeoutMs };
}

async function classifyForBackground(
  sample: string,
  config: AutoBackgroundConfig = DEFAULT_AUTO_BACKGROUND_CONFIG,
  classifier?: AutoBackgroundClassifier,
): Promise<boolean | undefined> {
  if (config.classifierModel.length === 0 || classifier === undefined) return undefined;
  return classifier.classify(sample);
}

export {
  AUTO_BACKGROUND_FLOOR_MS,
  DEFAULT_AUTO_BACKGROUND_CONFIG,
  autoBackgroundActive,
  autoBackgroundCap,
  classifyForBackground,
  evaluateAutoBackground,
  resolveAutoBackgroundTimeout,
};
export type {
  AutoBackgroundClassifier,
  AutoBackgroundDecision,
  AutoBackgroundEvaluation,
  AutoBackgroundInput,
  AutoBackgroundReason,
};
