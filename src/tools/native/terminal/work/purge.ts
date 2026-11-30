// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł: usuwanie zakończonych zadań w tle Code CLI.
// Odpowiedzialność: moduł realizuje polecenie narzędzia Work usuwające zakończone zadania w dwóch krokach:
// podglądu z identyfikatorem planu oraz wykonania planu, które przenosi pliki zadań do kosza sesji jedną
// operacją możliwą do cofnięcia.
// Zależności: moduł korzysta z rdzenia narzędzi, z modułu bezpieczeństwa, z modułów common, host i records
// programu zadań w tle oraz z modułów node:fs i node:path.

import { existsSync } from "node:fs";
import { join } from "node:path";
import { RESULTS_DIRECTORY, ToolError, isFinished } from "../../core/index.ts";
import type { ToolContext, ToolResult, WorkRecord } from "../../core/index.ts";
import { ChangeStore, PlanStore } from "../../safety/index.ts";
import { controllable, optionalHost, present, requirePermission, rowOf, workLine } from "./common.ts";
import type { Input } from "./common.ts";
import { inputFile } from "./host.ts";
import { fileSize, visibleWorks, workFiles } from "./records.ts";
import type { WorkFiles } from "./records.ts";

interface PurgePayload {
  ids: string[];
}

const SAMPLE_LINES = 5;

function stateFile(files: WorkFiles, id: string): string {
  return join(files.directory, id + ".json");
}

/** Pliki zadania w katalogu sesji: stan, wyjście procesów, pełny wynik i zapisane wejście. */
function filesOf(context: ToolContext, files: WorkFiles, id: string): string[] {
  const candidates = [
    stateFile(files, id),
    ...(files.outputs.get(id) ?? []).map((file) => file.path),
    context.session.path(RESULTS_DIRECTORY, id + ".txt"),
    context.session.path(...inputFile(id).split("/")),
  ];
  return candidates.filter((path) => existsSync(path));
}

function candidates(input: Input, context: ToolContext, files: WorkFiles): WorkRecord[] {
  const ids = Array.isArray(input["work_ids"]) ? new Set(input["work_ids"] as string[]) : null;
  const olderMs = (typeof input["older_than_s"] === "number" ? input["older_than_s"] : 0) * 1000;
  const now = context.clock.now();
  return visibleWorks(context, files).filter(
    (record) =>
      isFinished(record) &&
      record.id !== context.call.id &&
      controllable(context, record) &&
      (ids === null || ids.has(record.id)) &&
      (input["tool"] === undefined || record.tool === input["tool"]) &&
      now - (record.endedAt ?? now) >= olderMs,
  );
}

function sizeText(bytes: number): string {
  return bytes < 1024 ? bytes + " B" : bytes < 1_048_576 ? (bytes / 1024).toFixed(1) + " KiB" : (bytes / 1_048_576).toFixed(1) + " MiB";
}

function preview(input: Input, context: ToolContext, files: WorkFiles): ToolResult {
  const records = candidates(input, context, files);
  if (records.length === 0) return present(input, "brak zakończonych zadań do usunięcia", { plan_id: null, works: 0 });
  const ids = records.map((record) => record.id);
  const paths = ids.flatMap((id) => filesOf(context, files, id));
  const bytes = paths.reduce((sum, path) => sum + fileSize(path), 0);
  const summary = records.length + " zadań (" + ids[0] + (ids.length > 1 ? "…" + ids.at(-1) : "") + "), " + paths.length + " plików, " + sizeText(bytes);
  const plan = new PlanStore(context).create<PurgePayload>({ tool: "Work", kind: "purge", summary, files: ids.map((id) => stateFile(files, id)), payload: { ids } });
  const host = optionalHost(context);
  const sample = records.slice(0, SAMPLE_LINES).map((record) => "- " + workLine(rowOf(record, files, context, host)));
  const rest = records.length > SAMPLE_LINES ? ["(+" + (records.length - SAMPLE_LINES) + ")"] : [];
  const text = [plan.id + ": do kosza sesji " + summary + "; wykonanie: action=purge plan_id=" + plan.id, ...sample, ...rest].join("\n");
  return present(input, text, { plan_id: plan.id, works: ids, files: paths.length, bytes });
}

/** Wykonuje plan: wszystkie pliki zadań trafiają do kosza sesji jedną operacją możliwą do cofnięcia. */
async function execute(input: Input, context: ToolContext, files: WorkFiles): Promise<ToolResult> {
  const plans = new PlanStore(context);
  const planId = String(input["plan_id"]);
  const ids = plans.peek<PurgePayload>(planId).payload.ids;
  await requirePermission(context, input, "purge " + planId + " (" + ids.length + " zadań)");
  plans.redeem<PurgePayload>(planId, "Work");
  const active = ids.filter((id) => {
    const record = context.work.get(id);
    return record !== undefined && !isFinished(record);
  });
  if (active.length > 0) throw new ToolError("plan_stale", "Zadania planu są czynne: " + active.join(", ") + ".", "Wykonaj podgląd ponownie.");
  const transaction = new ChangeStore(context).begin({ tool: "Work", summary: "purge " + ids.length + " zadań" });
  const paths = ids.flatMap((id) => filesOf(context, files, id));
  for (const path of paths) transaction.remove(path);
  const operation = transaction.commit();
  optionalHost(context)?.forget(ids);
  context.audit({ event: "purge", works: ids.length, files: paths.length, operation: operation?.id ?? null });
  const undo = operation === null ? "" : "; cofnięcie: Undo operacji " + operation.id;
  return present(input, "usunięto do kosza sesji: " + ids.length + " zadań, " + paths.length + " plików" + undo, { works: ids, files: paths.length, operation: operation?.id ?? null });
}

/** Usuwanie zakończonych zadań w dwóch krokach: podgląd z identyfikatorem planu, potem wykonanie planu. */
async function purgeCommand(input: Input, context: ToolContext): Promise<ToolResult> {
  const files = workFiles(context);
  return input["plan_id"] === undefined ? preview(input, context, files) : execute(input, context, files);
}

export { purgeCommand };

// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe produktu Danaco Code udostępniane na warunkach licencji własnościowej;
// redystrybucja oraz modyfikacja bez pisemnej zgody podmiotu uprawnionego są zabronione.
// Wsparcie: support@danaco-group.pl.
// Koniec pliku.
