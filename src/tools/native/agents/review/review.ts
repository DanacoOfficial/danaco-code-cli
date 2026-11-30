// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: review (składowa przeglądu programu agents narzędzi natywnych Danaco Code).
// Odpowiedzialność: moduł definiuje narzędzie AgentReview, które zleca niezależną weryfikację
//   zmiany panelowi agentów tylko do odczytu, składa zadania recenzentów, zbiera ich wyniki w jeden
//   werdykt, utrwala przeglądy sesji oraz udostępnia ich ponowny odczyt, scalanie i wykaz.
// Zależności: funkcje systemu plików i ścieżek środowiska wykonawczego, klasa błędu, funkcja
//   definiująca narzędzie poleceń i typy rdzenia narzędzi natywnych oraz funkcje i typy modułów
//   `checklist`, `material`, `services` i `verdict`.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { existsSync, mkdirSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { ToolError, defineCommandTool } from "../../core/index.ts";
import type { JsonSchemaProperty, ToolContext, ToolResult } from "../../core/index.ts";
import { FINDINGS_SCHEMA, ITEMS, ITEM_WEIGHTS, SEVERITIES, reviewerTask } from "./checklist.ts";
import type { ChecklistItem, Severity } from "./checklist.ts";
import { collectMaterial, materialFingerprint } from "./material.ts";
import type { Material } from "./material.ts";
import { agentsService, agentsSetting } from "./services.ts";
import type { AgentsService, PanelRequest } from "./services.ts";
import { buildVerdict, parseReport, rank, verdictText } from "./verdict.ts";
import type { MergedFinding, ReviewerReport, Verdict, VerdictOptions } from "./verdict.ts";

/** Utrwalony przegląd sesji: identyfikator, znacznik czasu, przedmiot, katalog, ścieżka materiału, werdykt i wyniki recenzentów. */
interface StoredReview {
  id: string;
  at: number;
  subject: string;
  directory: string;
  materialPath: string | null;
  treeChanged: boolean;
  verdict: Verdict;
  reports: ReviewerReport[];
}

const AREA = "agents";
const DIRECTORY = "review";
const PANEL_MAX_DEFAULT = 10;
const CHANGED_WARNING = "UWAGA: pliki przedmiotu przeglądu zmieniły się w trakcie pracy panelu; werdykt dotyczy stanu sprzed zmiany.";

const WEIGHT_PROPERTIES: Record<string, JsonSchemaProperty> = Object.fromEntries(
  ITEMS.map((item) => [item, { type: "number", minimum: 0, maximum: 10, description: "Waga punktu " + item + ". Domyślnie " + String(ITEM_WEIGHTS[item]) + "." }]),
);
const VERDICT_PROPERTIES: Record<string, JsonSchemaProperty> = {
  weights: { type: "object", properties: WEIGHT_PROPERTIES, additionalProperties: false, description: "Wagi punktów listy kontrolnej w ocenie łącznej (0–10). Domyślnie correctness 3, security 3, coverage 2, naming 1, documentation 1." },
  block_on: { type: "string", enum: ["critical", "high", "medium"], description: "Najniższa waga ustalenia, która wymusza werdykt REQUEST_CHANGES. Domyślnie high." },
  min_score: { type: "integer", minimum: 0, maximum: 100, description: "Ocena łączna, poniżej której werdyktem jest REQUEST_CHANGES. Domyślnie 0 (bez progu)." },
};
const REVIEW_ID: JsonSchemaProperty = { type: "string", pattern: "^review-[0-9]+$", description: "Identyfikator przeglądu z wyniku albo wykazu (review-N). Domyślnie brak (wymagany)." };

/**
 * Składa opcje wyznaczania werdyktu z parametrów wywołania, stosując wartości domyślne wag i progu.
 *
 * @param input Parametry wywołania zawierające wagi i progi.
 * @returns Opcje wyznaczania werdyktu.
 */
function verdictOptions(input: Record<string, unknown>): VerdictOptions {
  const given = (input["weights"] ?? {}) as Partial<Record<ChecklistItem, number>>;
  const weights = Object.fromEntries(ITEMS.map((item) => [item, given[item] ?? ITEM_WEIGHTS[item]])) as Record<ChecklistItem, number>;
  return { weights, blockOn: (input["block_on"] as Severity | undefined) ?? "high", minScore: typeof input["min_score"] === "number" ? input["min_score"] : 0 };
}

function reviewsDirectory(context: ToolContext): string {
  return join(context.session.area(AREA), DIRECTORY);
}

/** Rezerwuje kolejny identyfikator `review-N` utworzeniem katalogu; zajęta nazwa przesuwa numer. */
function allocateReview(context: ToolContext): string {
  const directory = reviewsDirectory(context);
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  let number = readdirSync(directory).reduce((highest, name) => Math.max(highest, Number(/^review-(\d+)$/.exec(name)?.[1] ?? 0)), 0);
  for (;;) {
    number += 1;
    try {
      mkdirSync(join(directory, "review-" + String(number)), { mode: 0o700 });
      return "review-" + String(number);
    } catch (failure) {
      if ((failure as NodeJS.ErrnoException).code !== "EEXIST") throw failure;
    }
  }
}

function storeReview(context: ToolContext, review: StoredReview): string {
  return context.session.write([AREA, DIRECTORY, review.id, "report.json"].join("/"), JSON.stringify(review));
}

function loadReview(context: ToolContext, id: string): StoredReview {
  const path = context.session.path(AREA, DIRECTORY, id, "report.json");
  if (!existsSync(path)) throw new ToolError("review_not_found", "Brak przeglądu " + id + ".", "Wykaz przeglądów zwraca polecenie list.");
  return JSON.parse(readFileSync(path, "utf8")) as StoredReview;
}

interface Seat {
  item: ChecklistItem;
  label: string;
}

function panelSeats(input: Record<string, unknown>, context: ToolContext): Seat[] {
  const items = [...new Set((input["checklist"] as ChecklistItem[] | undefined) ?? ITEMS)];
  const size = typeof input["panel_size"] === "number" ? input["panel_size"] : 1;
  const limit = Math.max(1, agentsSetting(context, "REVIEW_MAX_PANEL", PANEL_MAX_DEFAULT));
  if (items.length * size > limit) throw new ToolError("panel_too_large", "Panel liczy " + String(items.length * size) + " recenzentów, limit Operatora " + String(limit) + ".", "Zmniejsz panel_size albo checklist.");
  return items.flatMap((item) => Array.from({ length: size }, (_unused, index) => ({ item, label: size === 1 ? item : item + "/" + String(index + 1) })));
}

function seatBudget(input: Record<string, unknown>, context: ToolContext, seats: number): number {
  const cap = agentsSetting(context, "REVIEW_BUDGET_USD", 0);
  const share = cap > 0 ? cap / seats : 0;
  const asked = typeof input["budget_usd"] === "number" ? input["budget_usd"] : 0;
  if (asked > 0 && share > 0) return Math.min(asked, share);
  return asked > 0 ? asked : share;
}

function seatRequest(input: Record<string, unknown>, context: ToolContext, seat: Seat, task: string, id: string, directory: string, budget: number): PanelRequest {
  const request: PanelRequest = {
    task, description: "przegląd " + id + ": " + seat.label, type: "weryfikator", directory, resultSchema: FINDINGS_SCHEMA, signal: context.signal,
    onProgress: (note) => context.emit(seat.label + ": " + note),
  };
  const model = typeof input["model"] === "string" ? input["model"] : context.env["DANACO_TOOLS_AGENTS_REVIEW_MODEL"];
  if (model !== undefined && model !== "") request.model = model;
  if (typeof input["effort"] === "string") request.effort = input["effort"];
  if (typeof input["max_turns"] === "number" && input["max_turns"] > 0) request.maxTurns = input["max_turns"];
  if (budget > 0) request.budgetUsd = budget;
  return request;
}

/** Przebieg jednego recenzenta; awaria agenta nie przerywa panelu, lecz obniża kompletność werdyktu. */
async function runSeat(agents: AgentsService, seat: Seat, request: PanelRequest): Promise<ReviewerReport> {
  try {
    const outcome = await agents.run(request);
    const reviewer = "#" + String(outcome.number);
    if (outcome.state !== "done") return parseReport({ item: seat.item, reviewer, result: null, failure: "agent zakończył pracę stanem " + outcome.state, costUsd: outcome.costUsd });
    return parseReport({ item: seat.item, reviewer, result: outcome.result, text: outcome.text, costUsd: outcome.costUsd });
  } catch (failure) {
    return parseReport({ item: seat.item, reviewer: seat.label, result: null, failure: failure instanceof Error ? failure.message : String(failure) });
  }
}

async function runPanel(input: Record<string, unknown>, context: ToolContext, material: Material, materialPath: string, id: string): Promise<ReviewerReport[]> {
  const agents = agentsService(context);
  const seats = panelSeats(input, context);
  const budget = seatBudget(input, context, seats.length);
  const focus = typeof input["focus"] === "string" ? input["focus"] : "";
  let finished = 0;
  context.emit(id + ": recenzenci 0/" + String(seats.length));
  return Promise.all(seats.map(async (seat) => {
    const task = reviewerTask({ item: seat.item, directory: material.directory, materialPath, subject: material.subject, files: material.files, focus, maskedSecrets: material.maskedSecrets });
    const report = await runSeat(agents, seat, seatRequest(input, context, seat, task, id, material.directory, budget));
    finished += 1;
    context.emit(id + ": recenzenci " + String(finished) + "/" + String(seats.length));
    return report;
  }));
}

function resultOf(review: StoredReview, reportPath: string, findings: readonly MergedFinding[] = review.verdict.findings): ToolResult {
  const lines = verdictText(review.id, review.verdict, findings).split("\n");
  if (review.treeChanged) lines.splice(1, 0, CHANGED_WARNING);
  const data = { id: review.id, decision: review.verdict.decision, score: review.verdict.score, counts: review.verdict.counts, findings, reportPath, materialPath: review.materialPath };
  return { text: lines.join("\n"), data };
}

/**
 * Realizuje polecenie uruchomienia panelu przeglądu: zbiera materiał, uruchamia recenzentów,
 * wykrywa zmianę plików w trakcie pracy panelu, składa werdykt i utrwala przegląd.
 *
 * @param input Parametry wywołania wskazujące przedmiot przeglądu i skład panelu.
 * @param context Kontekst wywołania narzędzia.
 * @returns Wynik z werdyktem panelu i danymi strukturalnymi przeglądu.
 * @throws ToolError, gdy usługa programu agents jest niedostępna, panel przekracza limit albo brak zmian do przeglądu.
 */
async function runStart(input: Record<string, unknown>, context: ToolContext): Promise<ToolResult> {
  agentsService(context);
  panelSeats(input, context);
  const material = await collectMaterial(input, context);
  const id = allocateReview(context);
  const materialPath = context.session.write([AREA, DIRECTORY, id, "material.diff"].join("/"), material.text);
  const before = await materialFingerprint(context, material);
  const reports = await runPanel(input, context, material, materialPath, id);
  const treeChanged = context.signal.aborted ? false : (await materialFingerprint(context, material)) !== before;
  const review: StoredReview = { id, at: context.clock.now(), subject: material.subject, directory: material.directory, materialPath, treeChanged, verdict: buildVerdict(reports, verdictOptions(input)), reports };
  const reportPath = storeReview(context, review);
  context.audit({ event: "review", review: id, decision: review.verdict.decision, score: review.verdict.score, reviewers: reports.length });
  return resultOf(review, reportPath);
}

/**
 * Realizuje polecenie scalenia gotowych raportów recenzentów w jeden werdykt i utrwala przegląd.
 *
 * @param input Parametry wywołania zawierające raporty recenzentów.
 * @param context Kontekst wywołania narzędzia.
 * @returns Wynik z werdyktem scalonym z podanych raportów.
 */
async function runCombine(input: Record<string, unknown>, context: ToolContext): Promise<ToolResult> {
  const given = input["reports"] as { item: ChecklistItem; reviewer?: string; result: unknown }[];
  const reports = given.map((entry, index) => parseReport({ item: entry.item, reviewer: entry.reviewer ?? "raport " + String(index + 1), result: entry.result }));
  const id = allocateReview(context);
  const review: StoredReview = { id, at: context.clock.now(), subject: "scalenie " + String(reports.length) + " raportów", directory: context.cwd, materialPath: null, treeChanged: false, verdict: buildVerdict(reports, verdictOptions(input)), reports };
  return resultOf(review, storeReview(context, review));
}

function filteredFindings(input: Record<string, unknown>, findings: readonly MergedFinding[]): MergedFinding[] {
  const floor = typeof input["min_severity"] === "string" ? rank(input["min_severity"] as Severity) : SEVERITIES.length;
  const item = input["item"] as ChecklistItem | undefined;
  const file = typeof input["file"] === "string" ? input["file"] : "";
  return findings.filter((finding) => rank(finding.severity) <= floor && (item === undefined || finding.items.includes(item)) && (file === "" || finding.file.includes(file)));
}

/**
 * Realizuje polecenie ponownego odczytu werdyktu z filtrem ustaleń i opcjonalnymi dowodami.
 *
 * @param input Parametry wywołania z identyfikatorem przeglądu i filtrami ustaleń.
 * @param context Kontekst wywołania narzędzia.
 * @returns Wynik z werdyktem i przefiltrowanymi ustaleniami.
 * @throws ToolError, gdy przegląd o podanym identyfikatorze nie istnieje.
 */
async function runShow(input: Record<string, unknown>, context: ToolContext): Promise<ToolResult> {
  const review = loadReview(context, String(input["review_id"]));
  const findings = filteredFindings(input, review.verdict.findings);
  const result = resultOf(review, context.session.path(AREA, DIRECTORY, review.id, "report.json"), findings);
  if (input["detail"] !== true) return result;
  const details = findings.filter((finding) => finding.detail !== "").map((finding, index) => String(index + 1) + ". " + finding.detail);
  return { ...result, text: [result.text, ...details].join("\n") };
}

async function runList(_input: Record<string, unknown>, context: ToolContext): Promise<ToolResult> {
  const directory = reviewsDirectory(context);
  const ids = existsSync(directory) ? readdirSync(directory).filter((name) => existsSync(join(directory, name, "report.json"))) : [];
  const reviews = ids.map((id) => loadReview(context, id)).sort((left, right) => left.at - right.at);
  if (reviews.length === 0) return { text: "Brak przeglądów w tej sesji.", data: { reviews: [] } };
  const lines = reviews.map((review) => review.id + " " + review.verdict.decision + " " + String(review.verdict.score) + "/100 ustaleń " + String(review.verdict.findings.length) + " — " + review.subject);
  return { text: lines.join("\n"), data: { reviews: reviews.map((review) => ({ id: review.id, decision: review.verdict.decision, score: review.verdict.score })) } };
}

const CHECKLIST_ITEM: JsonSchemaProperty = { type: "string", enum: [...ITEMS] };

/**
 * Definicja narzędzia AgentReview, które zleca niezależną weryfikację zmiany panelowi agentów tylko do odczytu, z osobnym recenzentem na każdy punkt listy kontrolnej.
 */
const agentReview = defineCommandTool({
  name: "AgentReview",
  description:
    "Zleca niezależną weryfikację zmiany panelowi agentów tylko do odczytu: osobny recenzent na każdy punkt listy kontrolnej (poprawność, bezpieczeństwo, pokrycie, nazewnictwo, dokumentacja), bez wglądu w oceny pozostałych. Przedmiotem jest drzewo robocze, rewizja, zmiany przygotowane, pliki albo worktree agenta. Ustalenia są łączone, ważone i sprowadzane do jednego werdyktu z oceną 0–100. Werdykt jest doręczany samoczynnie po zakończeniu panelu.",
  sideEffects: "exec",
  defaultCommand: "start",
  commands: {
    start: {
      description: "uruchamia panel i zwraca werdykt",
      pool: "agent",
      properties: {
        revision: { type: "string", minLength: 1, maxLength: 200, description: "Rewizja albo zakres a..b do przeglądu. Domyślnie brak (drzewo robocze względem HEAD)." },
        staged: { type: "boolean", description: "Przegląd zmian przygotowanych do rewizji. Domyślnie false." },
        files: { type: "array", minItems: 1, maxItems: 200, items: { type: "string", minLength: 1 }, description: "Pliki do przeglądu w całości. Domyślnie brak." },
        number: { type: "integer", minimum: 1, description: "Numer agenta w tle, którego worktree podlega przeglądowi. Domyślnie brak." },
        directory: { type: "string", minLength: 1, description: "Katalog repozytorium. Domyślnie katalog roboczy sesji." },
        checklist: { type: "array", minItems: 1, maxItems: 5, items: CHECKLIST_ITEM, description: "Punkty listy kontrolnej: correctness, security, coverage, naming, documentation. Domyślnie wszystkie." },
        panel_size: { type: "integer", minimum: 1, maximum: 3, description: "Liczba niezależnych recenzentów na punkt listy; zgodne ustalenia podnoszą wagę. Domyślnie 1." },
        focus: { type: "string", maxLength: 2000, description: "Dodatkowe wskazania dla recenzentów. Domyślnie brak." },
        model: { type: "string", minLength: 1, description: "Model recenzentów. Domyślnie wartość DANACO_TOOLS_AGENTS_REVIEW_MODEL albo model konta." },
        effort: { type: "string", enum: ["low", "medium", "high", "xhigh", "max"], description: "Wysiłek modelu recenzentów. Domyślnie wartość konta." },
        max_turns: { type: "integer", minimum: 0, description: "Limit tur jednego recenzenta. Domyślnie 0 (bez limitu)." },
        budget_usd: { type: "number", minimum: 0, description: "Budżet jednego recenzenta w USD, nie większy niż udział w limicie Operatora. Domyślnie 0 (udział w limicie Operatora)." },
        ...VERDICT_PROPERTIES,
      },
      run: runStart,
    },
    combine: {
      description: "scala gotowe raporty recenzentów w werdykt",
      sideEffects: "write",
      properties: {
        reports: {
          type: "array", minItems: 1, maxItems: 30,
          items: {
            type: "object",
            properties: {
              item: { ...CHECKLIST_ITEM, description: "Punkt listy kontrolnej raportu." },
              reviewer: { type: "string", maxLength: 80, description: "Oznaczenie recenzenta." },
              result: { type: "object", description: "Raport: verdict, summary, findings." },
            },
            required: ["item", "result"],
            additionalProperties: false,
          },
          description: "Raporty recenzentów w schemacie ustaleń (verdict, summary, findings). Domyślnie brak (wymagany).",
        },
        ...VERDICT_PROPERTIES,
      },
      required: ["reports"],
      run: runCombine,
    },
    show: {
      description: "ponowny odczyt werdyktu z filtrem ustaleń",
      sideEffects: "read",
      control: true,
      properties: {
        review_id: REVIEW_ID,
        min_severity: { type: "string", enum: [...SEVERITIES], description: "Najniższa waga pokazywanych ustaleń. Domyślnie info (wszystkie)." },
        item: { ...CHECKLIST_ITEM, description: "Ustalenia jednego punktu listy kontrolnej. Domyślnie wszystkie punkty." },
        file: { type: "string", minLength: 1, description: "Fragment ścieżki pliku ustaleń. Domyślnie wszystkie pliki." },
        detail: { type: "boolean", description: "Dołącza dowody ustaleń. Domyślnie false." },
      },
      required: ["review_id"],
      run: runShow,
    },
    list: { description: "wykaz przeglądów sesji", sideEffects: "read", control: true, run: runList },
  },
});

export { agentReview };
export type { StoredReview };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
