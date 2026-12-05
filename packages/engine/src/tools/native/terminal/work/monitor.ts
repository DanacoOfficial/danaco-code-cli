// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/tools/native/terminal/work/monitor.ts
// Responsibility:   moduł definiuje narzędzie Monitor, które subskrybuje wyjście zadań w tle i doręcza pasujące wiersze zdarzeniami, bez oczekiwania wywołującego.
// Dependencies:     moduł korzysta z rdzenia narzędzi oraz z modułów common, host, hub, output, records i settings programu zadań w tle.
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { ToolError, cleanOutput, defineCommandTool, isFinished } from "../../core/index.ts";
import type { ToolContext, ToolDefinition, ToolResult, WorkRecord } from "../../core/index.ts";
import { PROPERTIES, optionalHost, present, requireHost, settingsOf } from "./common.ts";
import type { Input } from "./common.ts";
import { WORK_SERVICE } from "./host.ts";
import type { SubscriptionRequest, SubscriptionView } from "./hub.ts";
import { compilePattern, readStream, withoutSessionMeta } from "./output.ts";
import { WORK_ID, isControl, selectWork, shortDuration, visibleWorks, workFiles } from "./records.ts";
import type { StreamName, WorkFiles } from "./records.ts";
import type { WorkSettings } from "./settings.ts";

const STREAMS: readonly StreamName[] = ["stdout", "stderr"];

function numberOr(value: unknown, fallback: number): number {
  return typeof value === "number" ? value : fallback;
}

function buildRequest(input: Input, context: ToolContext, settings: WorkSettings): SubscriptionRequest {
  const flags = input["ignore_case"] === true ? "i" : "";
  return {
    id: context.call.id,
    workId: typeof input["work_id"] === "string" ? input["work_id"] : null,
    pattern: compilePattern(input["pattern"], "pattern", flags),
    patternStop: compilePattern(input["pattern_stop"], "pattern_stop", flags),
    stream: input["stream"] === "stdout" || input["stream"] === "stderr" ? input["stream"] : "all",
    maxLines: Math.min(numberOr(input["max_lines"], settings.monitorLines), settings.monitorLinesMax),
    minIntervalMs: Math.max(numberOr(input["min_interval_s"], settings.monitorIntervalS), settings.monitorIntervalMinS) * 1000,
    silenceMs: numberOr(input["on_silence_s"], 0) * 1000,
    notify: (notice) => context.notify(notice),
  };
}

function observed(request: SubscriptionRequest, context: ToolContext, files: WorkFiles): WorkRecord[] {
  if (request.workId !== null) return [selectWork(context, files, request.workId)];
  return visibleWorks(context, files).filter((record) => record.state === "running" && !isControl(record) && record.id !== context.call.id);
}

/** Ostatnie istniejące wiersze wyjścia obserwowanych zadań, pasujące do wzorca. */
function backlog(request: SubscriptionRequest, records: readonly WorkRecord[], files: WorkFiles, count: number, cap: number): string[] {
  if (count <= 0) return [];
  const lines: string[] = [];
  for (const record of records) {
    const outputs = files.outputs.get(record.id) ?? [];
    for (const stream of STREAMS.filter((name) => request.stream === "all" || request.stream === name)) {
      const prefix = (request.workId === null ? record.id : "") + (stream === "stderr" ? "!" : "");
      const text = cleanOutput(withoutSessionMeta(readStream(outputs, stream, 0, cap, isFinished(record)).text), { repeats: false });
      for (const line of text.split("\n")) {
        if (line === "" || (request.pattern !== null && !request.pattern.test(line))) continue;
        lines.push(prefix === "" ? line : prefix + " " + line);
      }
    }
  }
  return lines.slice(-count);
}

/**
 * Rejestruje subskrypcję wyjścia i kończy wywołanie od razu; nowe wiersze i koniec zadania przychodzą
 * zdarzeniami. Bez usługi wykonawcy polecenie oddaje stan bieżący z jednowierszową notą.
 */
async function subscribeCommand(input: Input, context: ToolContext): Promise<ToolResult> {
  const settings = settingsOf(context);
  const request = buildRequest(input, context, settings);
  const files = workFiles(context);
  const records = observed(request, context, files);
  const host = optionalHost(context);
  const count = Math.min(numberOr(input["backlog"], host === null ? request.maxLines : 0), settings.monitorLinesMax);
  const existing = backlog(request, records, files, count, settings.monitorReadBytes);
  if (host === null) {
    const note = "subskrypcja niedostępna (brak usługi " + WORK_SERVICE + "); stan bieżący:";
    return present(input, [note, ...existing].join("\n"), { subscription: null, lines: existing.length }, "tail");
  }
  const view = host.monitors.subscribe(request);
  context.audit({ event: "monitor_subscribe", target: view.target });
  const head = view.id + " obserwuje " + (request.workId ?? records.map((record) => record.id).join(" ")) + "; zdarzenia najwyżej co " + shortDuration(request.minIntervalMs);
  return present(input, [head, ...existing].join("\n"), { subscription: view.id, target: view.target, log: view.logPath, lines: existing.length });
}

function viewLine(view: SubscriptionView): string {
  const pattern = view.pattern === "" ? "" : " /" + view.pattern + "/";
  return view.id + " obserwuje " + view.target + pattern + ": zdarzeń " + view.events + ", wierszy " + view.lines + ", " + shortDuration(view.ageMs);
}

async function listCommand(input: Input, context: ToolContext): Promise<ToolResult> {
  const views = optionalHost(context)?.monitors.list() ?? [];
  return present(input, views.length === 0 ? "brak subskrypcji" : views.map(viewLine).join("\n"), views);
}

async function cancelCommand(input: Input, context: ToolContext): Promise<ToolResult> {
  const hub = requireHost(context, "Anulowanie subskrypcji").monitors;
  if (input["all"] === true) {
    const count = hub.cancelAll();
    return present(input, "anulowano subskrypcji: " + count, { cancelled: count });
  }
  const id = input["subscription_id"];
  if (typeof id !== "string") throw new ToolError("invalid_argument", "cancel wymaga subscription_id albo all=true.");
  if (!hub.cancel(id)) throw new ToolError("not_found", "Brak subskrypcji " + id + ".", "Wykaz: action=list.");
  return present(input, "anulowano " + id, { cancelled: 1 });
}

/** Narzędzie Monitor: subskrypcja wyjścia zadań w tle doręczana zdarzeniami, bez oczekiwania. */
const monitor: ToolDefinition = defineCommandTool({
  name: "Monitor",
  title: "Obserwacja wyjścia zadań",
  description:
    "Subskrybuje wyjście zadań w tle (jednego albo wszystkich działających) z filtrem wierszy. Wywołanie wraca od razu; nowe wiersze przychodzą zdarzeniami z ograniczeniem częstości i rozmiaru, a subskrypcja kończy się sama z końcem zadania albo po trafieniu pattern_stop. Narzędzie nie uruchamia poleceń i nie zatrzymuje zadań.",
  sideEffects: "read",
  control: true,
  defaultCommand: "subscribe",
  annotations: { readOnlyHint: true, openWorldHint: false },
  shared: { format: PROPERTIES.format, fields: PROPERTIES.fields },
  commands: {
    subscribe: {
      description: "rejestracja subskrypcji wyjścia",
      properties: {
        work_id: { type: "string", pattern: WORK_ID, description: "Obserwowane zadanie w formacie work-N. Domyślnie wszystkie działające zadania w tle sesji." },
        pattern: { type: "string", maxLength: 500, description: "Wyrażenie regularne filtrujące wiersze; zdarzenia końca zadań przychodzą zawsze. Domyślnie wszystkie wiersze." },
        pattern_stop: { type: "string", maxLength: 500, description: "Wyrażenie regularne; pierwsze trafienie jest doręczane od razu i kończy subskrypcję. Domyślnie brak." },
        ignore_case: { type: "boolean", description: "Dopasowanie wzorców bez rozróżniania wielkości liter. Domyślnie false." },
        stream: { type: "string", enum: ["all", "stdout", "stderr"], description: "Obserwowany strumień: all, stdout albo stderr. Domyślnie all." },
        max_lines: { type: "integer", minimum: 1, maximum: 500, description: "Najwyższa liczba wierszy jednego zdarzenia (ostatnie); nadmiar zwinięty do licznika. Domyślnie 50." },
        min_interval_s: { type: "integer", minimum: 0, maximum: 3600, description: "Najmniejszy odstęp między zdarzeniami z wierszami w sekundach. Domyślnie 30." },
        on_silence_s: { type: "integer", minimum: 1, maximum: 86400, description: "Zdarzenie po tylu sekundach bez nowego wyjścia (wykrycie zawieszenia). Domyślnie brak." },
        backlog: { type: "integer", minimum: 0, maximum: 500, description: "Liczba ostatnich istniejących wierszy dołączonych do potwierdzenia rejestracji. Domyślnie 0." },
      },
      run: subscribeCommand,
    },
    list: { description: "wykaz aktywnych subskrypcji", run: listCommand },
    cancel: {
      description: "anulowanie subskrypcji",
      properties: {
        subscription_id: { type: "string", pattern: WORK_ID, description: "Identyfikator subskrypcji (work-N wywołania, które ją zarejestrowało). Domyślnie brak." },
        all: { type: "boolean", description: "Anuluje wszystkie aktywne subskrypcje. Domyślnie false." },
      },
      run: cancelCommand,
    },
  },
});

export { monitor };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
