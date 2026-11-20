// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Polecenia informacyjne pokazują stan sesji bez jej zmiany: koszt, zajętość kontekstu, wersję
// oraz zbiorczy status. Każde zwraca gotowy tekst zbudowany z migawki stanu przekazanej w kontekście.

import type { ContextReport } from "../../core/index.ts";
import type { Command, CommandContext, ContextSnapshot } from "../types.ts";

function percent(part: number, whole: number): string {
  if (whole <= 0) return "—";
  return String(Math.round((part / whole) * 100)) + "%";
}

/** Migawka raportu zajętości sesji dla kontekstu poleceń w terminalu i w trybie usługi. */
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

/** Okno i próg autokompakcji, poziom zajętości oraz wskaźnik pierwowzoru, gdy host je podaje. */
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

const version: Command = {
  name: "version",
  aliases: [],
  description: "Pokazuje wersję Danaco Code i protokołu.",
  argumentHint: "",
  kind: "local",
  run: (_args, ctx) => ({ text: "Danaco Code " + (ctx.danacoVersion || "—") + ", protokół " + (ctx.protocolVersion || "—") + "." }),
};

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

function infoCommands(): Command[] {
  return [cost, context, version, status];
}

export { contextSnapshot, infoCommands };
