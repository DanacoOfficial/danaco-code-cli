// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł: wbudowane polecenia informacyjne wiersza poleceń „/” Danaco Code.
// Odpowiedzialność: moduł udostępnia polecenia przedstawiające stan sesji bez jego zmiany, to jest
// koszt, zajętość okna kontekstu, wersję produktu i protokołu oraz zbiorczy status; każde polecenie
// buduje tekst wyłącznie z migawki stanu przekazanej w kontekście. Moduł udostępnia też funkcję
// tworzącą migawkę raportu zajętości wykorzystywaną przez te polecenia.
// Zależności: moduł korzysta z typu ContextReport modułu rdzenia oraz z typów Command, CommandContext
// i ContextSnapshot modułu typów poleceń.

import type { ContextReport } from "../../core/index.ts";
import type { Command, CommandContext, ContextSnapshot } from "../types.ts";

/**
 * Oblicza udział części w całości i zwraca go w postaci zaokrąglonej wartości procentowej.
 *
 * @param part Wartość cząstkowa.
 * @param whole Wartość całkowita będąca podstawą udziału.
 * @returns Napis z wartością procentową zaokrągloną do liczby całkowitej albo znak myślnika, gdy
 *   całość nie jest dodatnia.
 */
function percent(part: number, whole: number): string {
  if (whole <= 0) return "—";
  return String(Math.round((part / whole) * 100)) + "%";
}

/**
 * Buduje migawkę raportu zajętości okna kontekstu na potrzeby poleceń informacyjnych, niezależną od
 * trybu uruchomienia produktu.
 *
 * @param report Pełny raport zajętości okna kontekstu z rdzenia sesji.
 * @returns Migawka zajętości zawierająca okno i próg automatycznej kompakcji, poziom zajętości oraz
 *   opcjonalny wskaźnik i komunikat.
 */
function contextSnapshot(report: ContextReport): ContextSnapshot {
  return {
    autoCompactWindow: report.autoCompactWindow,
    source: report.source,
    threshold: report.thresholds.compactAt,
    autoCompactEnabled: report.thresholds.enabled,
    level: report.level.level,
    indicator: report.indicator,
    notice: report.notice,
  };
}

/**
 * Buduje wiersze opisujące automatyczną kompakcję i poziom zajętości okna kontekstu na podstawie
 * migawki stanu, dołączając wskaźnik oraz komunikat, gdy host je udostępnia.
 *
 * @param ctx Migawka stanu sesji zawierająca opcjonalny raport zajętości kontekstu.
 * @returns Lista wierszy opisu zajętości; pusta lista, gdy raport zajętości jest niedostępny.
 */
function contextLines(ctx: CommandContext): string[] {
  const report = ctx.context;
  if (report === undefined) return [];
  const compaction = report.autoCompactEnabled
    ? "Autokompakcja: okno " + String(report.autoCompactWindow) + " tokenów (źródło " + report.source + "), próg " + String(report.threshold) + " tokenów."
    : "Autokompakcja wyłączona.";
  const lines = [compaction, "Poziom: " + report.level + "."];
  if (report.indicator !== undefined) lines.push(report.indicator);
  if (report.notice !== undefined) lines.push(report.notice);
  return lines;
}

/** Polecenie przedstawiające koszt bieżącej sesji w dolarach wraz z liczbą wykonanych tur. */
const cost: Command = {
  name: "cost",
  aliases: [],
  description: "Pokazuje koszt bieżącej sesji w dolarach.",
  argumentHint: "",
  kind: "local",
  run: (_args, context) => ({
    text: "Koszt sesji: " + context.costUsd.toFixed(4) + " USD (tury: " + String(context.turns) + ").",
  }),
};

/** Polecenie przedstawiające zajętość okna kontekstu wraz z opisem automatycznej kompakcji. */
const context: Command = {
  name: "context",
  aliases: [],
  description: "Pokazuje zajętość okna kontekstu.",
  argumentHint: "",
  kind: "local",
  run: (_args, ctx) => ({
    text: ["Kontekst: " + String(ctx.contextTokens) + " z " + String(ctx.contextLimit) + " tokenów (" + percent(ctx.contextTokens, ctx.contextLimit) + ").", ...contextLines(ctx)].join("\n"),
  }),
};

/** Polecenie przedstawiające wersję produktu Danaco Code oraz wersję protokołu. */
const version: Command = {
  name: "version",
  aliases: [],
  description: "Pokazuje wersję Danaco Code i protokołu.",
  argumentHint: "",
  kind: "local",
  run: (_args, ctx) => ({ text: "Danaco Code " + (ctx.danacoVersion || "—") + ", protokół " + (ctx.protocolVersion || "—") + "." }),
};

/** Polecenie przedstawiające zbiorczy status sesji: wersję, model, tryb uprawnień, katalog
 * roboczy, identyfikator sesji oraz liczbę narzędzi i serwerów MCP. */
const status: Command = {
  name: "status",
  aliases: [],
  description: "Pokazuje wersję, model, tryb uprawnień, katalog i stan narzędzi.",
  argumentHint: "",
  kind: "local",
  run: (_args, ctx) => {
    const lines = [
      "Danaco Code " + (ctx.danacoVersion || "—"),
      "Model: " + (ctx.model || "—"),
      "Tryb uprawnień: " + (ctx.permissionMode || "—"),
      "Katalog: " + (ctx.cwd || "—"),
      "Sesja: " + (ctx.sessionId || "—"),
      "Narzędzia: " + String(ctx.tools.length),
      "Serwery MCP: " + String(ctx.mcpServers.length),
    ];
    return { text: lines.join("\n") };
  },
};

/**
 * Zwraca zestaw wbudowanych poleceń informacyjnych.
 *
 * @returns Lista definicji poleceń informacyjnych: kosztu, kontekstu, wersji oraz statusu.
 */
function infoCommands(): Command[] {
  return [cost, context, version, status];
}

export { contextSnapshot, infoCommands };

// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe produktu Danaco Code udostępniane na warunkach licencji własnościowej;
// redystrybucja oraz modyfikacja bez pisemnej zgody podmiotu uprawnionego są zabronione.
// Wsparcie: support@danaco-group.pl.
// Koniec pliku.
