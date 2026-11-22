// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: render (składowa orkiestracji programu agents narzędzi natywnych Danaco Code).
// Odpowiedzialność: moduł składa tekstową prezentację przebiegu orkiestracji: zestawienie przebiegu
//   z licznikami i wynikiem korzenia, pojedynczego węzła, wiersza wykazu oraz planu wykonania bez
//   uruchamiania agentów.
// Zależności: funkcja formatowania czasu rdzenia narzędzi natywnych oraz funkcje i typy modułów
//   `ports`, `runner` i `tree`.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { formatDuration } from "../../core/index.ts";
import { usd } from "./ports.ts";
import type { NodeRecord, WorkflowRecord } from "./runner.ts";
import { membersOf } from "./tree.ts";
import type { NodeSpec, ParsedTree } from "./tree.ts";

function agentCounts(record: WorkflowRecord): string {
  const agents = record.nodes.filter((node) => node.kind === "agent");
  return agents.filter((node) => node.state === "done").length + "/" + agents.length + " agentów";
}

function money(record: WorkflowRecord): string {
  return record.budget_usd > 0 ? record.spent_usd.toFixed(2) + "/" + usd(record.budget_usd) : usd(record.spent_usd);
}

function nodeLine(node: NodeRecord): string {
  const parts = ["  ".repeat(node.depth) + node.id, node.kind, node.state];
  if (node.agent !== null) parts.push("#" + node.agent);
  if (node.cost_usd > 0) parts.push(usd(node.cost_usd));
  return parts.join(" ") + (node.reason === "" ? "" : " — " + node.reason);
}

/**
 * Składa zestawienie przebiegu orkiestracji z nagłówkiem i licznikami, wykazem niepowodzeń,
 * wierszami węzłów oraz wynikiem korzenia, umieszczając najważniejsze wiersze na początku.
 *
 * @param record Rekord przebiegu orkiestracji.
 * @param interrupted Wartość prawda, gdy przebieg został przerwany.
 * @returns Tekstowe zestawienie przebiegu.
 */
function renderWorkflow(record: WorkflowRecord, interrupted: boolean): string {
  const state = interrupted ? "interrupted" : record.state;
  const lines = [record.id + " " + state + ": " + agentCounts(record) + ", " + money(record) + ", " + formatDuration(record.updated_at - record.started_at)];
  const failed = record.nodes.filter((node) => node.kind !== "pipeline" && node.kind !== "fanout" && (node.state === "failed" || node.state === "stopped"));
  if (failed.length > 0) lines.push("nieudane: " + failed.map((node) => node.id + " (" + (node.reason || node.state) + ")").join(", "));
  const skipped = record.nodes.filter((node) => node.state === "skipped").length;
  if (skipped > 0) lines.push("pominięte: " + skipped);
  if (interrupted) lines.push("przebieg przerwany; polecenie resume kontynuuje od węzłów niezakończonych");
  lines.push(...record.nodes.map(nodeLine));
  const result = record.nodes[0]?.result ?? "";
  if (result !== "" && record.state !== "running") lines.push("wynik:", result);
  return lines.join("\n");
}

/**
 * Składa wiersz wykazu przepływów: identyfikator, stan, liczby agentów, koszt i nazwę; przepływ przerwany oznaczany jest słowem interrupted.
 *
 * @param record Rekord przepływu.
 * @param interrupted Znacznik przepływu przerwanego.
 * @returns Wiersz wykazu.
 */
function listLine(record: WorkflowRecord, interrupted: boolean): string {
  const name = record.name === "" ? "" : " " + JSON.stringify(record.name);
  return record.id + " " + (interrupted ? "interrupted" : record.state) + " " + agentCounts(record) + " " + money(record) + name;
}

/**
 * Składa opis węzła przepływu: wiersz węzła, liczbę tur i ścieżkę pełnego wyniku.
 *
 * @param record Rekord przepływu.
 * @param node Rekord węzła.
 * @returns Opis węzła.
 */
function renderNode(record: WorkflowRecord, node: NodeRecord): string {
  const lines = [record.id + "/" + nodeLine({ ...node, depth: 0 })];
  if (node.turns > 0) lines.push("tury: " + node.turns);
  if (node.result_path !== "") lines.push("pełny wynik: " + node.result_path);
  if (node.result !== "") lines.push(node.result);
  return lines.join("\n");
}

function planDetail(spec: NodeSpec): string {
  if (spec.kind === "fanout") return " (min. " + spec.minSuccess + "/" + spec.children.length + (spec.maxParallel > 0 ? ", równolegle do " + spec.maxParallel : "") + ")";
  if (spec.kind === "panel") return " (kworum " + spec.quorum + "/" + spec.judges.length + ")";
  if (spec.kind === "pipeline") return " (" + spec.steps.length + " kroki)";
  const { type, budget_usd: budget, write_scope: scope } = spec.request;
  return (type === undefined ? "" : " " + type) + (budget === undefined ? "" : " " + usd(budget)) + (scope === undefined ? "" : " zakres " + scope.join(", "));
}

function planLines(spec: NodeSpec, depth: number): string[] {
  return ["  ".repeat(depth) + spec.id + " " + spec.kind + planDetail(spec), ...membersOf(spec).flatMap((member) => planLines(member, depth + 1))];
}

/**
 * Składa plan wykonania bez uruchamiania agentów, obejmujący liczniki, limity i drzewo węzłów.
 *
 * @param parsed Rozpoznane drzewo węzłów orkiestracji.
 * @param root Węzeł korzenia drzewa.
 * @param maxParallel Najwyższa liczba równolegle uruchamianych agentów.
 * @param budget Budżet przebiegu; wartość zero oznacza brak limitu.
 * @returns Tekstowy plan wykonania.
 */
function renderPlan(parsed: ParsedTree, root: NodeSpec, maxParallel: number, budget: number): string {
  const open = parsed.agents.filter((agent) => agent.request.budget_usd === undefined).length;
  const own = parsed.agents.reduce((sum, agent) => sum + (agent.request.budget_usd ?? 0), 0);
  const share = budget > 0 && open > 0 ? " (" + usd(Math.max(budget - own, 0) / open) + " na agenta bez własnego budżetu)" : "";
  const head = "plan: " + parsed.agents.length + " agentów w " + parsed.nodes.length + " węzłach, równolegle do " + maxParallel + ", budżet " + (budget > 0 ? usd(budget) + share : "bez limitu");
  return [head, ...planLines(root, 0)].join("\n");
}

export { renderWorkflow, renderNode, renderPlan, listLine };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
