// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł: księgowanie zużycia zasobów przez agenta.
// Odpowiedzialność: moduł agreguje zużycie tokenów w rozbiciu na wejście, wyjście, odczyt i zapis
// pamięci podręcznej oraz warstwę rozumowania, a także statystykę wywołań narzędzi, i składa je w
// strukturę rozliczenia zwracaną przez narzędzie Agent.
// Zależności: moduł korzysta z pustego rozliczenia budżetu oraz z typów współdzielonych podsystemu
// agentów opisujących rozliczenie, statystykę narzędzi i rozbicie zużycia.

import { emptySpent } from "../../agents/budget.ts";
import type { Spent } from "../../agents/types.ts";
import type { AgentAccounting, ToolStat, UsageBreakdown } from "../../agents/shared-types.ts";

/**
 * Tworzy pustą strukturę rozbicia zużycia tokenów, w której każda kategoria ma wartość zero.
 *
 * @returns Struktura rozbicia zużycia z zerowymi wartościami wszystkich kategorii.
 */
function emptyUsage(): UsageBreakdown {
  return { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheCreationTokens: 0, thinkingTokens: 0 };
}

/**
 * Sumuje bazowe rozbicie zużycia z przyrostem, dodając wartości odpowiadających sobie kategorii;
 * brakujące pola przyrostu traktowane są jako zero.
 *
 * @param base Bazowe rozbicie zużycia tokenów.
 * @param delta Częściowe rozbicie przyrostu dodawane do wartości bazowych.
 * @returns Nowe rozbicie zużycia będące sumą wartości bazowych i przyrostu.
 */
function addUsage(base: UsageBreakdown, delta: Partial<UsageBreakdown>): UsageBreakdown {
  return {
    inputTokens: base.inputTokens + (delta.inputTokens ?? 0),
    outputTokens: base.outputTokens + (delta.outputTokens ?? 0),
    cacheReadTokens: base.cacheReadTokens + (delta.cacheReadTokens ?? 0),
    cacheCreationTokens: base.cacheCreationTokens + (delta.cacheCreationTokens ?? 0),
    thinkingTokens: base.thinkingTokens + (delta.thinkingTokens ?? 0),
  };
}

/**
 * Oblicza liczbę tokenów podlegających rozliczeniu jako sumę tokenów wejścia, wyjścia oraz odczytu i
 * zapisu pamięci podręcznej; tokeny warstwy rozumowania nie są wliczane.
 *
 * @param usage Rozbicie zużycia tokenów.
 * @returns Liczba tokenów podlegających rozliczeniu.
 */
function billableTokens(usage: UsageBreakdown): number {
  return usage.inputTokens + usage.outputTokens + usage.cacheReadTokens + usage.cacheCreationTokens;
}

/**
 * Dopisuje do statystyki pojedyncze wywołanie narzędzia, scalając wpisy o tej samej nazwie oraz
 * zwiększając licznik wywołań, licznik niepowodzeń i łączny czas trwania.
 *
 * @param stats Dotychczasowa statystyka wywołań narzędzi.
 * @param tool Nazwa narzędzia, którego wywołanie jest dopisywane.
 * @param ok Wartość logiczna powodzenia wywołania; wartość fałszywa zwiększa licznik niepowodzeń.
 * @param durationMs Czas trwania wywołania w milisekundach; wartości ujemne są sprowadzane do zera.
 * @returns Nowa statystyka wywołań narzędzi uwzględniająca dopisane wywołanie.
 */
function recordToolCall(stats: readonly ToolStat[], tool: string, ok: boolean, durationMs: number): ToolStat[] {
  return addStat(stats, { tool, calls: 1, failures: ok ? 0 : 1, durationMs: Math.max(0, durationMs) });
}

/**
 * Scala wpis statystyki z dotychczasową statystyką, sumując liczniki wywołań i niepowodzeń oraz czas
 * trwania dla wpisów o tej samej nazwie narzędzia, albo dodaje nowy wpis.
 *
 * @param stats Dotychczasowa statystyka wywołań narzędzi.
 * @param delta Wpis statystyki dodawany do dotychczasowych wartości.
 * @returns Nowa statystyka wywołań narzędzi po scaleniu wpisu.
 */
function addStat(stats: readonly ToolStat[], delta: ToolStat): ToolStat[] {
  const out = stats.map((stat) => ({ ...stat }));
  const found = out.find((stat) => stat.tool === delta.tool);
  const target = found ?? { tool: delta.tool, calls: 0, failures: 0, durationMs: 0 };
  target.calls += delta.calls;
  target.failures += delta.failures;
  target.durationMs += delta.durationMs;
  if (found === undefined) out.push(target);
  return out;
}

/**
 * Łączy dwie statystyki wywołań narzędzi, sumując wpisy o tej samej nazwie narzędzia.
 *
 * @param left Pierwsza statystyka wywołań narzędzi.
 * @param right Druga statystyka wywołań narzędzi.
 * @returns Nowa statystyka wywołań narzędzi będąca sumą obu wejść.
 */
function mergeToolStats(left: readonly ToolStat[], right: readonly ToolStat[]): ToolStat[] {
  let out = left.map((stat) => ({ ...stat }));
  for (const stat of right) out = addStat(out, stat);
  return out;
}

/**
 * Składa strukturę rozliczenia agenta z zużycia budżetu, rozbicia zużycia tokenów oraz statystyki
 * wywołań narzędzi.
 *
 * @param spent Zużycie budżetu agenta.
 * @param usage Rozbicie zużycia tokenów.
 * @param toolStats Statystyka wywołań narzędzi.
 * @returns Struktura rozliczenia agenta łącząca przekazane składniki.
 */
function buildAccounting(spent: Spent, usage: UsageBreakdown, toolStats: readonly ToolStat[]): AgentAccounting {
  return { spent, usage, toolStats: toolStats.map((stat) => ({ ...stat })) };
}

/**
 * Tworzy puste rozliczenie dla agenta, który nie zużył jeszcze żadnych zasobów.
 *
 * @returns Struktura rozliczenia z zerowym zużyciem budżetu, zerowym rozbiciem zużycia i pustą statystyką narzędzi.
 */
function emptyAccounting(): AgentAccounting {
  return buildAccounting(emptySpent(), emptyUsage(), []);
}

export { addUsage, billableTokens, buildAccounting, emptyAccounting, emptyUsage, mergeToolStats, recordToolCall };

// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe produktu Danaco Code udostępniane na warunkach licencji własnościowej;
// redystrybucja oraz modyfikacja bez pisemnej zgody podmiotu uprawnionego są zabronione.
// Wsparcie: support@danaco-group.pl.
// Koniec pliku.
