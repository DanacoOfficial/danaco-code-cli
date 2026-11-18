// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł przejść i walidacji trybu planu. Odpowiada za czyste funkcje: maszynę trybu
// (off → planning → awaiting_approval → approved/rejected → executing), slug planu z nasiona lub
// losowy, walidację sluga, kolejność kroków z zależnościami, wiązanie odpowiedzi akceptacji oraz
// rytm przypomnień trybu planu.

import { err, ok } from "../shared/index.ts";
import type { Result } from "../shared/index.ts";

// --- Tryby, statusy kroków i dokument planu ---
/**
 * Tryb planu: off (brak planowania), planning (edycja planu, tylko odczyt poza plikiem planu),
 * awaiting_approval (plan zgłoszony operatorowi), approved (zatwierdzony, czeka na wykonanie),
 * rejected (odrzucony z feedbackiem, powrót do planowania), executing (kroki w toku).
 */
type PlanMode = "off" | "planning" | "awaiting_approval" | "approved" | "rejected" | "executing";

/** Status jednego kroku planu. */
type StepStatus = "pending" | "in_progress" | "done" | "skipped";

/** Krok planu: identyfikator, treść, status, opcjonalny wykonawca i zależności od innych kroków. */
interface PlanStep {
  readonly id: string;
  readonly text: string;
  readonly status: StepStatus;
  readonly owner?: string;
  readonly dependsOn: readonly string[];
}

/** Dokument planu: slug, tytuł, kroki w kolejności wykonania i notatki operatora. */
interface PlanDocument {
  readonly slug: string;
  readonly title: string;
  readonly steps: readonly PlanStep[];
  readonly notes: string;
}

// --- Maszyna trybu ---
/** Dozwolone przejścia trybu: z każdego trybu do listy trybów docelowych. */
const ALLOWED_TRANSITIONS: Readonly<Record<PlanMode, readonly PlanMode[]>> = {
  off: ["planning"],
  planning: ["awaiting_approval", "approved", "off"],
  awaiting_approval: ["approved", "rejected", "planning", "off"],
  approved: ["executing", "planning", "off"],
  rejected: ["planning", "awaiting_approval", "off"],
  executing: ["approved", "planning", "off"],
};

/**
 * Sprawdza, czy przejście z trybu do trybu jest dozwolone; przejście do tego samego trybu jest
 * zawsze odrzucane, bo nie zmienia stanu.
 */
function canTransition(from: PlanMode, to: PlanMode): boolean {
  return from !== to && ALLOWED_TRANSITIONS[from].includes(to);
}

/** Zwraca błąd opisujący niedozwolone przejście albo wynik ok z trybem docelowym. */
function transition(from: PlanMode, to: PlanMode): Result<PlanMode, Error> {
  return canTransition(from, to) ? ok(to) : err(new Error(`Plan mode cannot move from ${from} to ${to}`));
}

/** Czy tryb pozwala edytować plan (planowanie albo po odrzuceniu). */
function isEditable(mode: PlanMode): boolean {
  return mode === "planning" || mode === "rejected";
}

/** Czy tryb pozwala wykonywać kroki (po zatwierdzeniu albo w toku). */
function isExecutable(mode: PlanMode): boolean {
  return mode === "approved" || mode === "executing";
}

// --- Slug planu ---
/** Znaki sterujące usuwane z nasiona sluga przed logowaniem i przetwarzaniem. */
const CONTROL_CHARS = /[\u0000-\u0008\u000E-\u001F\u007F-\u009F]/g;

/**
 * Nazwy urządzeń Windows, które nie mogą być slugiem (plik o takiej nazwie jest niezapisywalny).
 */
const WINDOWS_DEVICE_NAMES = /^(con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³])$/;

/** Dozwolona postać sluga: małe litery i cyfry rozdzielone pojedynczymi myślnikami. */
const SLUG_PATTERN = /^[a-z0-9]+(-[a-z0-9]+)*$/;

/** Górna granica długości sluga przyjmowanego z zewnątrz (pierwowzór: 100 znaków). */
const SLUG_ACCEPT_MAX_LENGTH = 100;

/**
 * Sprawdza, czy wartość jest poprawnym slugiem planu: tekst, długość, wzór i brak nazwy urządzenia.
 */
function isValidSlug(value: unknown): value is string {
  return typeof value === "string" && value.length <= SLUG_ACCEPT_MAX_LENGTH && SLUG_PATTERN.test(value) && !WINDOWS_DEVICE_NAMES.test(value);
}

/**
 * Buduje rdzeń sluga z nasiona (pierwsze słowa promptu): usuwa znaki sterujące i znaczniki
 * wklejek, bierze podaną liczbę słów, obniża wielkość liter, zamienia ciągi znaków spoza [a-z0-9]
 * na myślnik, przycina do limitu i usuwa myślniki skrajne. Puste nasiono daje pusty tekst.
 */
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

/**
 * Składa pełny slug: rdzeń z nasiona plus losowy sufiks, albo sam sufiks losowy gdy nasiono jest
 * puste. Funkcja losująca jest wstrzykiwana, aby testy były deterministyczne.
 */
function composeSlug(seed: string | undefined, random: () => string, words: number, maxLength: number): string {
  const base = seed === undefined ? "" : slugFromSeed(seed, words, maxLength);
  return base === "" ? random() : `${base}-${random()}`;
}

/**
 * Wybiera slug wolny od kolizji: próbuje do podanego limitu razy, aż nazwa pliku nie występuje
 * wśród zajętych; po wyczerpaniu prób zwraca ostatnią propozycję z flagą kolizji.
 */
function pickSlug(seed: string | undefined, taken: ReadonlySet<string>, random: () => string, options: { words: number; maxLength: number; retries: number; suffix: string }): { slug: string; collided: boolean } {
  let slug = composeSlug(seed, random, options.words, options.maxLength);
  for (let attempt = 0; attempt < Math.max(1, options.retries); attempt++) {
    if (!taken.has(slug + options.suffix)) return { slug, collided: false };
    slug = composeSlug(seed, random, options.words, options.maxLength);
  }
  return { slug, collided: true };
}

// --- Kroki: walidacja, kolejność i zależności ---
/** Zwraca listę naruszeń zależności kroków: nieznane identyfikatory, cykle, duplikaty id. */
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

/** Czy kolejność kroków respektuje zależności: każda zależność występuje przed krokiem. */
function respectsDependencies(steps: readonly PlanStep[]): boolean {
  const seen = new Set<string>();
  for (const step of steps) {
    for (const dependency of step.dependsOn) if (!seen.has(dependency)) return false;
    seen.add(step.id);
  }
  return true;
}

/**
 * Zmienia kolejność kroków według listy identyfikatorów; lista musi zawierać każdy krok dokładnie
 * raz.
 */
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

/**
 * Czy krok może przejść do statusu in_progress lub done: wszystkie zależności są done albo skipped.
 */
function dependenciesSatisfied(step: PlanStep, steps: readonly PlanStep[]): boolean {
  const byId = new Map(steps.map((candidate) => [candidate.id, candidate]));
  return step.dependsOn.every((id) => {
    const dependency = byId.get(id);
    return dependency !== undefined && (dependency.status === "done" || dependency.status === "skipped");
  });
}

/** Pierwszy krok w kolejności, który jest w toku, a gdy takiego nie ma — pierwszy oczekujący. */
function currentStep(steps: readonly PlanStep[]): PlanStep | undefined {
  return steps.find((step) => step.status === "in_progress") ?? steps.find((step) => step.status === "pending");
}

/** Postęp planu: liczba kroków wykonanych lub pominiętych względem wszystkich, w zakresie 0–1. */
function progressOf(steps: readonly PlanStep[]): number {
  if (steps.length === 0) return 0;
  return steps.filter((step) => step.status === "done" || step.status === "skipped").length / steps.length;
}

// --- Akceptacja: wiązanie odpowiedzi z żądaniem ---
/** Żądanie akceptacji planu zgłoszone operatorowi albo liderowi zespołu. */
interface ApprovalRequest {
  readonly requestId: string;
  readonly from: string;
  readonly planFilePath: string;
  readonly planDigest: string;
  readonly at: number;
  readonly answered: boolean;
}

/** Odpowiedź na żądanie akceptacji: identyfikator, decyzja, feedback i opcjonalny digest planu. */
interface ApprovalResponse {
  readonly requestId: string;
  readonly approved: boolean;
  readonly feedback?: string;
  readonly permissionMode?: string;
  readonly planDigest?: string;
  readonly at: number;
}

/** Wynik wiązania odpowiedzi z oczekującym żądaniem, zgodny z pierwowzorem. */
type ApprovalBinding = "unbound" | "already_answered" | "mismatch" | "plan_digest_mismatch" | "bound";

/**
 * Wiąże odpowiedź z oczekującym żądaniem: brak żądania → unbound; żądanie już odpowiedziane →
 * already_answered; inny identyfikator → mismatch; zatwierdzenie z digestem innym niż w żądaniu
 * (gdy wymagana zgodność) → plan_digest_mismatch; inaczej bound.
 */
function bindApproval(pending: ApprovalRequest | undefined, response: ApprovalResponse, requireDigest: boolean): ApprovalBinding {
  if (!pending) return "unbound";
  if (pending.answered) return "already_answered";
  if (pending.requestId !== response.requestId) return "mismatch";
  const digestMatches = response.planDigest !== undefined && response.planDigest === pending.planDigest;
  return requireDigest && response.approved && !digestMatches ? "plan_digest_mismatch" : "bound";
}

// --- Rytm przypomnień trybu planu ---
/** Rodzaj przypomnienia trybu planu doklejanego do tury: pełne albo skrócone. */
type ReminderKind = "full" | "sparse";

/**
 * Decyduje o przypomnieniu trybu planu: brak, gdy od ostatniego minęło mniej tur niż próg; pełne co
 * N przypomnień (pierwsze zawsze pełne) albo gdy wymuszone; inaczej skrócone.
 */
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
  reminderFor,
};
export type { PlanMode, StepStatus, PlanStep, PlanDocument, ApprovalRequest, ApprovalResponse, ApprovalBinding, ReminderKind };
