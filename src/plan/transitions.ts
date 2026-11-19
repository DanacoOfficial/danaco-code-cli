// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Czyste przejścia trybu planu: maszyna trybu, slug, kolejność kroków i wiązanie akceptacji.

import { err, ok } from "../shared/index.ts";
import type { Result } from "../shared/index.ts";
import { parseExternalMode } from "../permissions/modes.ts";

/**
 * W trybie planning poza plikiem planu dozwolony jest tylko odczyt; rejected wraca do planowania.
 */
type PlanMode = "off" | "planning" | "awaiting_approval" | "approved" | "rejected" | "executing";

type StepStatus = "pending" | "in_progress" | "done" | "skipped";

interface PlanStep {
  readonly id: string;
  readonly text: string;
  readonly status: StepStatus;
  readonly owner?: string;
  readonly dependsOn: readonly string[];
}

interface PlanDocument {
  readonly slug: string;
  readonly title: string;
  readonly steps: readonly PlanStep[];
  readonly notes: string;
}

const ALLOWED_TRANSITIONS: Readonly<Record<PlanMode, readonly PlanMode[]>> = {
  off: ["planning"],
  planning: ["awaiting_approval", "approved", "off"],
  awaiting_approval: ["approved", "rejected", "planning", "off"],
  approved: ["executing", "planning", "off"],
  rejected: ["planning", "awaiting_approval", "off"],
  executing: ["approved", "planning", "off"],
};

/** Przejście do tego samego trybu jest odrzucane, bo nie zmienia stanu. */
function canTransition(from: PlanMode, to: PlanMode): boolean {
  return from !== to && ALLOWED_TRANSITIONS[from].includes(to);
}

function transition(from: PlanMode, to: PlanMode): Result<PlanMode, Error> {
  return canTransition(from, to) ? ok(to) : err(new Error(`Plan mode cannot move from ${from} to ${to}`));
}

function isEditable(mode: PlanMode): boolean {
  return mode === "planning" || mode === "rejected";
}

function isExecutable(mode: PlanMode): boolean {
  return mode === "approved" || mode === "executing";
}

const CONTROL_CHARS = /[\u0000-\u0008\u000E-\u001F\u007F-\u009F]/g;

/** Plik o nazwie urządzenia Windows jest niezapisywalny, więc nie może być slugiem. */
const WINDOWS_DEVICE_NAMES = /^(con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³])$/;

const SLUG_PATTERN = /^[a-z0-9]+(-[a-z0-9]+)*$/;

/** Maksymalna długość akceptowanego sluga, zgodna z pierwowzorem: 100 znaków. */
const SLUG_ACCEPT_MAX_LENGTH = 100;

function isValidSlug(value: unknown): value is string {
  return typeof value === "string" && value.length <= SLUG_ACCEPT_MAX_LENGTH && SLUG_PATTERN.test(value) && !WINDOWS_DEVICE_NAMES.test(value);
}

/** Znaczniki wklejek z promptu (tekst, obraz, ucięty tekst) są usuwane przed wzięciem słów. */
function slugFromSeed(seed: string, words: number, maxLength: number): string {
  return seed
    .replace(CONTROL_CHARS, " ")
    .replace(/\[(?:Pasted text #\d+(?: \+\d+ lines)?|Image #\d+|\.\.\.Truncated text #\d+ \+\d+ lines\.\.\.)\]/g, " ")
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, Math.max(0, words))
    .join(" ")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .slice(0, Math.max(0, maxLength))
    .replace(/^-+|-+$/g, "");
}

/** Funkcja losująca jest wstrzykiwana, aby testy były deterministyczne. */
function composeSlug(seed: string | undefined, random: () => string, words: number, maxLength: number): string {
  const base = seed === undefined ? "" : slugFromSeed(seed, words, maxLength);
  return base === "" ? random() : `${base}-${random()}`;
}

/** Po wyczerpaniu prób zwraca ostatnią propozycję z flagą kolizji. */
function pickSlug(seed: string | undefined, taken: ReadonlySet<string>, random: () => string, options: { words: number; maxLength: number; retries: number; suffix: string }): { slug: string; collided: boolean } {
  let slug = composeSlug(seed, random, options.words, options.maxLength);
  for (let attempt = 0; attempt < Math.max(1, options.retries); attempt++) {
    if (!taken.has(slug + options.suffix)) return { slug, collided: false };
    slug = composeSlug(seed, random, options.words, options.maxLength);
  }
  return { slug, collided: true };
}

function stepViolations(steps: readonly PlanStep[]): readonly string[] {
  const list: string[] = [];
  const ids = new Set<string>();
  for (const step of steps) {
    if (step.id === "") list.push("step id must not be empty");
    if (ids.has(step.id)) list.push(`duplicate step id ${step.id}`);
    ids.add(step.id);
  }
  for (const step of steps) for (const dependency of step.dependsOn) if (!ids.has(dependency)) list.push(`step ${step.id} depends on unknown step ${dependency}`);
  const visiting = new Set<string>();
  const done = new Set<string>();
  const byId = new Map(steps.map((step) => [step.id, step]));
  const visit = (id: string, path: string[]): void => {
    if (done.has(id)) return;
    if (visiting.has(id)) {
      list.push(`dependency cycle: ${[...path, id].join(" -> ")}`);
      return;
    }
    visiting.add(id);
    for (const dependency of byId.get(id)?.dependsOn ?? []) if (byId.has(dependency)) visit(dependency, [...path, id]);
    visiting.delete(id);
    done.add(id);
  };
  for (const step of steps) visit(step.id, []);
  return list;
}

function respectsDependencies(steps: readonly PlanStep[]): boolean {
  const seen = new Set<string>();
  for (const step of steps) {
    for (const dependency of step.dependsOn) if (!seen.has(dependency)) return false;
    seen.add(step.id);
  }
  return true;
}

function reorderSteps(steps: readonly PlanStep[], order: readonly string[]): Result<readonly PlanStep[], Error> {
  if (order.length !== steps.length || new Set(order).size !== order.length) return err(new Error("reorder must list every step exactly once"));
  const byId = new Map(steps.map((step) => [step.id, step]));
  const next: PlanStep[] = [];
  for (const id of order) {
    const step = byId.get(id);
    if (!step) return err(new Error(`reorder names an unknown step ${id}`));
    next.push(step);
  }
  if (!respectsDependencies(next)) return err(new Error("reorder would place a step before one of its dependencies"));
  return ok(next);
}

/** Zależność skipped też spełnia warunek rozpoczęcia kroku. */
function dependenciesSatisfied(step: PlanStep, steps: readonly PlanStep[]): boolean {
  const byId = new Map(steps.map((candidate) => [candidate.id, candidate]));
  return step.dependsOn.every((id) => {
    const dependency = byId.get(id);
    return dependency !== undefined && (dependency.status === "done" || dependency.status === "skipped");
  });
}

function currentStep(steps: readonly PlanStep[]): PlanStep | undefined {
  return steps.find((step) => step.status === "in_progress") ?? steps.find((step) => step.status === "pending");
}

function progressOf(steps: readonly PlanStep[]): number {
  if (steps.length === 0) return 0;
  return steps.filter((step) => step.status === "done" || step.status === "skipped").length / steps.length;
}

interface ApprovalRequest {
  readonly requestId: string;
  readonly from: string;
  readonly planFilePath: string;
  readonly planDigest: string;
  readonly at: number;
  readonly answered: boolean;
}

interface ApprovalResponse {
  readonly requestId: string;
  readonly approved: boolean;
  readonly feedback?: string;
  readonly permissionMode?: string;
  readonly planDigest?: string;
  readonly at: number;
}

type ApprovalBinding = "unbound" | "already_answered" | "mismatch" | "plan_digest_mismatch" | "bound";

/** Kolejność sprawdzeń jak w pierwowzorze; digest jest wymagany tylko dla zatwierdzenia. */
function bindApproval(pending: ApprovalRequest | undefined, response: ApprovalResponse, requireDigest: boolean): ApprovalBinding {
  if (!pending) return "unbound";
  if (pending.answered) return "already_answered";
  if (pending.requestId !== response.requestId) return "mismatch";
  const digestMatches = response.planDigest !== undefined && response.planDigest === pending.planDigest;
  return requireDigest && response.approved && !digestMatches ? "plan_digest_mismatch" : "bound";
}

/** Tryb uprawnień przywracany po wyjściu z planu: poprawny tryb zewnętrzny inny niż plan, inaczej wartość zapasowa. */
function planReturnMode(candidate: string | undefined, fallback: string): string {
  const mode = candidate === undefined ? undefined : parseExternalMode(candidate);
  return mode === undefined || mode === "plan" ? fallback : mode;
}

type ReminderKind = "full" | "sparse";

/** Pierwsze przypomnienie jest zawsze pełne, kolejne pełne co fullReminderEvery. */
function reminderFor(input: { turnsSinceLast: number; attachmentsSoFar: number; forceFull: boolean }, config: { fullReminderEvery: number; turnsBetweenReminders: number }): ReminderKind | undefined {
  if (input.attachmentsSoFar > 0 && input.turnsSinceLast < config.turnsBetweenReminders) return undefined;
  const nextIndex = input.attachmentsSoFar + 1;
  const full = input.forceFull || config.fullReminderEvery <= 1 || nextIndex % config.fullReminderEvery === 1;
  return full ? "full" : "sparse";
}

export {
  ALLOWED_TRANSITIONS,
  SLUG_PATTERN,
  SLUG_ACCEPT_MAX_LENGTH,
  canTransition,
  transition,
  isEditable,
  isExecutable,
  isValidSlug,
  slugFromSeed,
  composeSlug,
  pickSlug,
  stepViolations,
  respectsDependencies,
  reorderSteps,
  dependenciesSatisfied,
  currentStep,
  progressOf,
  bindApproval,
  planReturnMode,
  reminderFor,
};
export type { PlanMode, StepStatus, PlanStep, PlanDocument, ApprovalRequest, ApprovalResponse, ApprovalBinding, ReminderKind };
