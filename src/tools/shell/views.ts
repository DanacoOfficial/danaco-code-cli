// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Modele widoku wyników Bash, Jobs, Monitor i PowerShell oraz wynik narzędzia z widoku, danych i tekstu.

import { keyValue, log, panel, progress, table, viewModel } from "../../view/index.ts";
import type { KeyValueEntry, Severity, TableCell, ViewModel, ViewNode } from "../../view/index.ts";
import type { ToolResult } from "../tool.ts";

function toolResult(view: ViewModel, text: string, data: unknown, isError = false): ToolResult {
  return isError ? { view, text, data, isError: true } : { view, text, data };
}

/** Wiersze tekstu bez pustych; `limit` ostatnich. */
function tailLines(text: string, limit: number): string[] {
  const lines = text.split("\n").filter((line) => line.trim() !== "");
  return lines.slice(-limit);
}

interface CommandViewInput {
  title: string;
  headline: string;
  severity: Severity;
  entries: KeyValueEntry[];
  lines: string[];
  running?: boolean;
}

/** Widok wyniku polecenia: panel z listą par i logiem wyjścia; dla zadania w toku także pasek postępu. */
function commandView(input: CommandViewInput): ViewModel {
  const children: ViewNode[] = [];
  if (input.running === true) children.push(progress(0, undefined, input.headline));
  if (input.entries.length > 0) children.push(keyValue(input.entries));
  if (input.lines.length > 0) children.push(log(input.lines, input.running === true));
  const root: ViewNode = { ...panel(input.title, input.headline), severity: input.severity, children };
  return viewModel(root);
}

/** Waga widoku według stanu zadania. */
function severityFor(state: string): Severity {
  if (state === "done") return "success";
  if (state === "running") return "info";
  if (state === "stopped") return "warning";
  return "error";
}

interface JobRow {
  state: string;
  jobId: string;
  exitCode: string;
  age: string;
  label: string;
}

/** Tabela zadań w tle. */
function jobsTableView(title: string, rows: JobRow[]): ViewModel {
  const columns = [
    { key: "state", label: "State" },
    { key: "jobId", label: "Job" },
    { key: "exitCode", label: "Exit", align: "right" as const },
    { key: "age", label: "Age", align: "right" as const },
    { key: "label", label: "Label" },
  ];
  const cells: TableCell[][] = rows.map((row) => [row.state, row.jobId, row.exitCode, row.age, row.label]);
  return viewModel({ ...panel(title), children: [table(columns, cells)] });
}

/** Widok pojedynczego zadania. */
function jobView(title: string, headline: string, state: string, entries: KeyValueEntry[], lines: string[]): ViewModel {
  return commandView({ title, headline, severity: severityFor(state), entries, lines, running: state === "running" });
}

/** Widok Monitor: panel z logiem zdarzeń i wierszy (śledzony, gdy są zadania w toku). */
function monitorView(headline: string, lines: string[], running: boolean): ViewModel {
  return viewModel({ ...panel("Monitor", headline), severity: "info", children: [log(lines, running)] });
}

/** Widok prostego potwierdzenia (stop, purge, JOB): panel z jednym wierszem. */
function noticeView(title: string, headline: string, severity: Severity = "info"): ViewModel {
  return viewModel({ ...panel(title, headline), severity });
}

export { toolResult, tailLines, commandView, severityFor, jobsTableView, jobView, monitorView, noticeView };
export type { CommandViewInput, JobRow };
