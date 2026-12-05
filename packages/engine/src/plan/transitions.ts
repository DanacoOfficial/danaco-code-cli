// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/plan/transitions.ts
// Responsibility:   moduł udostępnia bezstanowe reguły trybu planu obejmujące dozwolone przejścia maszyny trybu, walidację i tworzenie identyfikatora dokumentu, kontrolę spójności oraz kolejności kroków wraz z ich zależnościami, wyznaczanie postępu i bieżącego kroku, wiązanie odpowiedzi akceptacji z żądaniem oraz dobór rodzaju przypomnienia.
// Dependencies:     moduł korzysta z konstruktorów wyniku err i ok oraz typu Result modułu shared, a także z funkcji parseExternalMode modułu permissions odpowiedzialnej za rozpoznawanie trybu uprawnień.
// Author:           Danaco Official
// Version:          1.1.0
// License:          see the LICENSE file or https://www.danaco-group.pl

import { err, ok } from "@danaco-code-cli/shared/index.ts";
import type { Result } from "@danaco-code-cli/shared/index.ts";
import { parseExternalMode } from "../permissions/modes.ts";

/**
 * To zbiór dopuszczalnych trybów planu. W trybie planning poza plikiem planu dozwolony jest wyłącznie
 * odczyt; tryb rejected odpowiada odrzuceniu planu i prowadzi z powrotem do planowania.
 */
type PlanMode = "off" | "planning" | "awaiting_approval" | "approved" | "rejected" | "executing";

/** To zbiór dopuszczalnych statusów kroku planu w kolejnych fazach jego realizacji. */
type StepStatus = "pending" | "in_progress" | "done" | "skipped";

/** To pojedynczy krok planu wraz z identyfikatorem, treścią, statusem, wykonawcą i zależnościami. */
interface PlanStep {
  readonly id: string;
  readonly text: string;
  readonly status: StepStatus;
  readonly owner?: string;
  readonly dependsOn: readonly string[];
}

/** To dokument planu obejmujący identyfikator, tytuł, uporządkowaną listę kroków oraz notatki. */
interface PlanDocument {
  readonly slug: string;
  readonly title: string;
  readonly steps: readonly PlanStep[];
  readonly notes: string;
}

/** Mapa dozwolonych przejść maszyny trybu planu: dla każdego trybu wymienia tryby osiągalne wprost. */
const ALLOWED_TRANSITIONS: Readonly<Record<PlanMode, readonly PlanMode[]>> = {
  off: ["planning"],
  planning: ["awaiting_approval", "approved", "off"],
  awaiting_approval: ["approved", "rejected", "planning", "off"],
  approved: ["executing", "planning", "off"],
  rejected: ["planning", "awaiting_approval", "off"],
  executing: ["approved", "planning", "off"],
};

/**
 * Rozstrzyga, czy przejście między podanymi trybami planu jest dozwolone. Przejście do tego samego
 * trybu jest odrzucane, ponieważ nie zmienia stanu maszyny trybu.
 *
 * @param from Tryb wyjściowy przejścia.
 * @param to Tryb docelowy przejścia.
 * @returns Wartość prawda, gdy przejście jest dozwolone, w przeciwnym razie fałsz.
 */
function canTransition(from: PlanMode, to: PlanMode): boolean {
  return from !== to && ALLOWED_TRANSITIONS[from].includes(to);
}

/**
 * Realizuje przejście maszyny trybu planu, zwracając wynik powodzenia z trybem docelowym albo wynik
 * błędu, gdy przejście jest niedozwolone.
 *
 * @param from Tryb wyjściowy przejścia.
 * @param to Tryb docelowy przejścia.
 * @returns Wynik zawierający tryb docelowy przy powodzeniu albo błąd przy przejściu niedozwolonym.
 */
function transition(from: PlanMode, to: PlanMode): Result<PlanMode, Error> {
  return canTransition(from, to) ? ok(to) : err(new Error(`Plan mode cannot move from ${from} to ${to}`));
}

/**
 * Rozstrzyga, czy dokument planu może być edytowany w podanym trybie. Edycja jest dopuszczalna
 * wyłącznie w trybach planning oraz rejected.
 *
 * @param mode Oceniany tryb planu.
 * @returns Wartość prawda, gdy dokument planu jest edytowalny, w przeciwnym razie fałsz.
 */
function isEditable(mode: PlanMode): boolean {
  return mode === "planning" || mode === "rejected";
}

/**
 * Rozstrzyga, czy kroki planu mogą być wykonywane w podanym trybie. Wykonanie jest dopuszczalne
 * wyłącznie w trybach approved oraz executing.
 *
 * @param mode Oceniany tryb planu.
 * @returns Wartość prawda, gdy kroki planu są wykonywalne, w przeciwnym razie fałsz.
 */
function isExecutable(mode: PlanMode): boolean {
  return mode === "approved" || mode === "executing";
}

/** To zakres znaków sterujących usuwanych z treści źródłowej przed utworzeniem identyfikatora. */
const CONTROL_CHARS = /[\u0000-\u0008\u000E-\u001F\u007F-\u009F]/g;

/** Wzorzec nazw urządzeń systemu Windows; plik o takiej nazwie jest niezapisywalny, więc nie może stanowić identyfikatora. */
const WINDOWS_DEVICE_NAMES = /^(con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³])$/;

/** To wzorzec poprawnego identyfikatora dokumentu planu w notacji z dywizem jako separatorem. */
const SLUG_PATTERN = /^[a-z0-9]+(-[a-z0-9]+)*$/;

/** To maksymalna dopuszczalna długość akceptowanego identyfikatora dokumentu, wyrażona w znakach. */
const SLUG_ACCEPT_MAX_LENGTH = 100;

/**
 * Rozstrzyga, czy podana wartość jest poprawnym identyfikatorem dokumentu planu. Wartość musi być
 * łańcuchem znaków zgodnym ze wzorcem identyfikatora, nieprzekraczającym dopuszczalnej długości oraz
 * niebędącym nazwą urządzenia systemu Windows.
 *
 * @param value Wartość poddawana ocenie.
 * @returns Wartość prawda wraz z zawężeniem typu, gdy wartość jest poprawnym identyfikatorem.
 */
function isValidSlug(value: unknown): value is string {
  return typeof value === "string" && value.length <= SLUG_ACCEPT_MAX_LENGTH && SLUG_PATTERN.test(value) && !WINDOWS_DEVICE_NAMES.test(value);
}

/**
 * Tworzy podstawę identyfikatora dokumentu z treści źródłowej. Znaczniki wklejek pochodzące z
 * promptu, obejmujące tekst, obraz oraz tekst ucięty, są usuwane przed wyborem słów, a wynik jest
 * sprowadzany do małych liter i notacji z dywizem jako separatorem.
 *
 * @param seed Treść źródłowa, z której powstaje podstawa identyfikatora.
 * @param words Maksymalna liczba początkowych słów branych pod uwagę.
 * @param maxLength Maksymalna długość wyniku wyrażona w znakach.
 * @returns Podstawa identyfikatora dokumentu albo łańcuch pusty, gdy treść nie zawiera słów.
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
 * Składa identyfikator dokumentu z opcjonalnej treści źródłowej oraz słowa losowego. Funkcja losująca
 * jest przekazywana jako parametr, dzięki czemu wynik pozostaje deterministyczny w warunkach testowych;
 * brak treści źródłowej skutkuje użyciem samego słowa losowego.
 *
 * @param seed Opcjonalna treść źródłowa identyfikatora.
 * @param random Funkcja zwracająca losowe słowo dołączane do identyfikatora.
 * @param words Maksymalna liczba początkowych słów treści źródłowej branych pod uwagę.
 * @param maxLength Maksymalna długość podstawy identyfikatora wyrażona w znakach.
 * @returns Złożony identyfikator dokumentu planu.
 */
function composeSlug(seed: string | undefined, random: () => string, words: number, maxLength: number): string {
  const base = seed === undefined ? "" : slugFromSeed(seed, words, maxLength);
  return base === "" ? random() : `${base}-${random()}`;
}

/**
 * Dobiera identyfikator dokumentu niekolidujący ze zbiorem zajętych nazw plików, ponawiając próbę do
 * wyczerpania dozwolonej liczby prób. Po wyczerpaniu prób zwraca ostatnią propozycję wraz z oznaczeniem
 * wystąpienia kolizji.
 *
 * @param seed Opcjonalna treść źródłowa identyfikatora.
 * @param taken Zbiór nazw plików już zajętych, z uwzględnieniem rozszerzenia.
 * @param random Funkcja zwracająca losowe słowo dołączane do identyfikatora.
 * @param options Parametry doboru: liczba słów, maksymalna długość, liczba prób oraz rozszerzenie pliku.
 * @returns Obiekt zawierający dobrany identyfikator oraz informację o wystąpieniu kolizji.
 */
function pickSlug(seed: string | undefined, taken: ReadonlySet<string>, random: () => string, options: { words: number; maxLength: number; retries: number; suffix: string }): { slug: string; collided: boolean } {
  let slug = composeSlug(seed, random, options.words, options.maxLength);
  for (let attempt = 0; attempt < Math.max(1, options.retries); attempt++) {
    if (!taken.has(slug + options.suffix)) return { slug, collided: false };
    slug = composeSlug(seed, random, options.words, options.maxLength);
  }
  return { slug, collided: true };
}

/**
 * Zbiera naruszenia spójności listy kroków: puste identyfikatory, identyfikatory powtórzone, odwołania
 * do nieznanych kroków w zależnościach oraz cykle zależności wykrywane przeszukiwaniem w głąb.
 *
 * @param steps Lista kroków planu poddawana kontroli.
 * @returns Lista komunikatów opisujących wykryte naruszenia; lista pusta oznacza spójność.
 */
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

/**
 * Rozstrzyga, czy kolejność kroków respektuje ich zależności, to jest czy każdy krok występuje po
 * wszystkich krokach, od których zależy.
 *
 * @param steps Lista kroków planu w ocenianej kolejności.
 * @returns Wartość prawda, gdy kolejność respektuje zależności, w przeciwnym razie fałsz.
 */
function respectsDependencies(steps: readonly PlanStep[]): boolean {
  const seen = new Set<string>();
  for (const step of steps) {
    for (const dependency of step.dependsOn) if (!seen.has(dependency)) return false;
    seen.add(step.id);
  }
  return true;
}

/**
 * Zmienia kolejność kroków planu zgodnie z podaną sekwencją identyfikatorów. Sekwencja musi wymieniać
 * każdy krok dokładnie raz, a wynikowa kolejność musi respektować zależności kroków.
 *
 * @param steps Lista kroków planu w kolejności bieżącej.
 * @param order Sekwencja identyfikatorów kroków wyznaczająca kolejność docelową.
 * @returns Wynik zawierający kroki w nowej kolejności albo błąd, gdy sekwencja jest niepoprawna lub naruszałaby zależności.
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
 * Rozstrzyga, czy zależności kroku są spełnione na tyle, by umożliwić jego rozpoczęcie. Zależność o
 * statusie done oraz zależność o statusie skipped jednakowo spełniają ten warunek.
 *
 * @param step Krok, którego zależności podlegają ocenie.
 * @param steps Pełna lista kroków planu stanowiąca kontekst zależności.
 * @returns Wartość prawda, gdy wszystkie zależności są spełnione, w przeciwnym razie fałsz.
 */
function dependenciesSatisfied(step: PlanStep, steps: readonly PlanStep[]): boolean {
  const byId = new Map(steps.map((candidate) => [candidate.id, candidate]));
  return step.dependsOn.every((id) => {
    const dependency = byId.get(id);
    return dependency !== undefined && (dependency.status === "done" || dependency.status === "skipped");
  });
}

/**
 * Wyznacza krok bieżący planu, przyjmując pierwszy krok o statusie in_progress, a w razie jego braku
 * pierwszy krok o statusie pending.
 *
 * @param steps Lista kroków planu.
 * @returns Krok bieżący albo wartość undefined, gdy żaden krok nie oczekuje ani nie jest w toku.
 */
function currentStep(steps: readonly PlanStep[]): PlanStep | undefined {
  return steps.find((step) => step.status === "in_progress") ?? steps.find((step) => step.status === "pending");
}

/**
 * Wyznacza postęp planu jako udział kroków zakończonych lub pominiętych w ogólnej liczbie kroków.
 * Pusta lista kroków daje postęp równy zeru.
 *
 * @param steps Lista kroków planu.
 * @returns Udział kroków zakończonych lub pominiętych wyrażony liczbą z przedziału od zera do jedności.
 */
function progressOf(steps: readonly PlanStep[]): number {
  if (steps.length === 0) return 0;
  return steps.filter((step) => step.status === "done" || step.status === "skipped").length / steps.length;
}

/** To żądanie akceptacji planu kierowane do operatora, wiążące wersję dokumentu z jego skrótem. */
interface ApprovalRequest {
  readonly requestId: string;
  readonly from: string;
  readonly planFilePath: string;
  readonly planDigest: string;
  readonly at: number;
  readonly answered: boolean;
}

/** To odpowiedź operatora na żądanie akceptacji planu wraz z ewentualnym uzasadnieniem i trybem uprawnień. */
interface ApprovalResponse {
  readonly requestId: string;
  readonly approved: boolean;
  readonly feedback?: string;
  readonly permissionMode?: string;
  readonly planDigest?: string;
  readonly at: number;
}

/** To wynik wiązania odpowiedzi z żądaniem akceptacji, opisujący stwierdzony stan powiązania. */
type ApprovalBinding = "unbound" | "already_answered" | "mismatch" | "plan_digest_mismatch" | "bound";

/**
 * Wiąże odpowiedź akceptacji z oczekującym żądaniem, kontrolując kolejno obecność żądania, brak
 * wcześniejszej odpowiedzi, zgodność identyfikatora żądania oraz, wyłącznie dla zatwierdzenia, zgodność
 * skrótu dokumentu. Zgodność skrótu jest wymagana tylko wtedy, gdy odpowiedź zatwierdza plan.
 *
 * @param pending Oczekujące żądanie akceptacji albo wartość undefined, gdy żadne nie oczekuje.
 * @param response Odpowiedź operatora podlegająca powiązaniu.
 * @param requireDigest Wartość prawda, gdy zatwierdzenie wymaga zgodności skrótu dokumentu.
 * @returns Stan powiązania odpowiedzi z żądaniem.
 */
function bindApproval(pending: ApprovalRequest | undefined, response: ApprovalResponse, requireDigest: boolean): ApprovalBinding {
  if (!pending) return "unbound";
  if (pending.answered) return "already_answered";
  if (pending.requestId !== response.requestId) return "mismatch";
  const digestMatches = response.planDigest !== undefined && response.planDigest === pending.planDigest;
  return requireDigest && response.approved && !digestMatches ? "plan_digest_mismatch" : "bound";
}

/**
 * Wyznacza tryb uprawnień przywracany po wyjściu z planu. Wynikiem jest poprawny tryb zewnętrzny inny
 * niż tryb planu, a w razie jego braku albo wskazania samego trybu planu zwracana jest wartość zapasowa.
 *
 * @param candidate Proponowany tryb uprawnień albo wartość undefined.
 * @param fallback Tryb zapasowy stosowany, gdy propozycja jest niepoprawna lub wskazuje tryb planu.
 * @returns Tryb uprawnień przywracany po wyjściu z planu.
 */
function planReturnMode(candidate: string | undefined, fallback: string): string {
  const mode = candidate === undefined ? undefined : parseExternalMode(candidate);
  return mode === undefined || mode === "plan" ? fallback : mode;
}

/** To rodzaj przypomnienia o trybie planu: pełne albo skrócone. */
type ReminderKind = "full" | "sparse";

/**
 * Dobiera rodzaj przypomnienia o trybie planu dla kolejnej tury albo stwierdza, że przypomnienie nie
 * jest należne. Pierwsze przypomnienie jest zawsze pełne, a kolejne pełne co wartość fullReminderEvery;
 * przypomnienie jest pomijane, gdy od ostatniego nie upłynęła wymagana liczba tur.
 *
 * @param input Dane wejściowe: liczba tur od ostatniego przypomnienia, liczba dotychczasowych przypomnień oraz wymuszenie przypomnienia pełnego.
 * @param config Progi konfiguracji: częstotliwość przypomnień pełnych oraz minimalny odstęp w turach.
 * @returns Rodzaj przypomnienia albo wartość undefined, gdy przypomnienie nie jest należne.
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
  planReturnMode,
  reminderFor,
};
export type { PlanMode, StepStatus, PlanStep, PlanDocument, ApprovalRequest, ApprovalResponse, ApprovalBinding, ReminderKind };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
