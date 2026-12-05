// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/tools/native/cron/list.ts
// Responsibility:   moduł definiuje narzędzie zwracające wykaz zadań harmonogramu sesji oraz szczegóły pojedynczego zadania wraz z historią jego ostatnich uruchomień.
// Dependencies:     moduł korzysta z funkcji definiującej narzędzie oraz typów rdzenia narzędzi, a także z modułów render, scheduler i store programu harmonogramu.
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { defineTool } from "../core/index.ts";
import type { ToolContext, ToolResult } from "../core/index.ts";
import { SHARED, detailLine, historyLine, present, taskData, taskLine, verbosityOf } from "./render.ts";
import { schedulerFor } from "./scheduler.ts";
import { ID_PATTERN, statusOf } from "./store.ts";

const HISTORY_SHOWN = 5;

/** Zwraca szczegóły jednego zadania wraz z jego ostatnimi uruchomieniami oraz ewentualną przyczyną odmowy terminu. */
function taskDetails(input: Record<string, unknown>, context: ToolContext): ToolResult {
  const scheduler = schedulerFor(context);
  const now = context.clock.now();
  const definition = scheduler.store.load(String(input["id"]));
  const runtime = scheduler.store.runtime(definition.id);
  const recent = runtime.history.slice(-HISTORY_SHOWN).reverse();
  const refused = context.deferred.get(definition.id)?.lastError ?? null;
  const lines = [taskLine(definition, runtime, now), detailLine(definition, now), ...(refused === null ? [] : ["  ostatni termin nieprzyjęty: " + refused]), ...recent.map((entry) => historyLine(entry, now))];
  return present(input, [{ ...taskData(definition, runtime, now), refused, history: recent }], [lines.join("\n")]);
}

/** Zwraca wykaz zadań sesji, opcjonalnie zawężony do wskazanego stanu, albo szczegóły zadania wskazanego identyfikatorem. */
async function listTasks(input: Record<string, unknown>, context: ToolContext): Promise<ToolResult> {
  if (typeof input["id"] === "string") return taskDetails(input, context);
  const scheduler = schedulerFor(context);
  const now = context.clock.now();
  const wanted = typeof input["state"] === "string" ? input["state"] : "all";
  const rows: Record<string, unknown>[] = [];
  const lines: string[] = [];
  for (const { definition, runtime } of scheduler.tasks) {
    if (wanted !== "all" && statusOf(definition, runtime, now) !== wanted) continue;
    rows.push(taskData(definition, runtime, now));
    lines.push(taskLine(definition, runtime, now, verbosityOf(input)));
  }
  if (rows.length === 0 && input["format"] !== "json") return { text: "brak zadań", data: [] };
  return present(input, rows, [...lines, ...scheduler.unarmed.map((problem) => "UWAGA: termin nieustawiony — " + problem)]);
}

/**
 * Definicja narzędzia CronList, które wyświetla zadania harmonogramu sesji wraz z ich stanem,
 * terminem następnego uruchomienia i ostrzeżeniami o terminach, których nie udało się ustawić.
 * Narzędzie jest tylko do odczytu i nie zmienia stanu harmonogramu.
 */
const cronList = defineTool({
  name: "CronList",
  description:
    "Zwraca wykaz zadań harmonogramu sesji, po jednym wierszu: identyfikator, stan, harmonogram, następny termin, kod wyjścia ostatniego uruchomienia i licznik. " +
    "Parametr id zwraca szczegóły jednego zadania z ostatnimi 5 uruchomieniami (czas, wynik, plik wyjścia). " +
    "NIE należy używać do śledzenia uruchomień: ich wyniki są doręczane samoczynnie. Tworzy CronCreate, usuwa i wstrzymuje CronDelete.",
  sideEffects: "read",
  control: true,
  annotations: { readOnlyHint: true },
  inputSchema: {
    type: "object",
    properties: {
      state: { type: "string", enum: ["all", "active", "paused", "completed", "expired"], description: "Filtr stanu: all, active, paused, completed, expired. Domyślnie all." },
      id: { type: "string", pattern: ID_PATTERN, description: "Identyfikator zadania (cron-N), którego szczegóły i historia mają zostać zwrócone. Domyślnie brak (wykaz wszystkich)." },
      ...SHARED,
    },
    additionalProperties: false,
  },
  run: listTasks,
});

export { cronList };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
