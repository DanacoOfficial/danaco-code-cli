// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/tools/native/terminal/work/work.ts
// Responsibility:   moduł definiuje narzędzie Work, które obsługuje zadania w tle wszystkich narzędzi zarejestrowanych w rdzeniu i wykonuje polecenia odczytu, sterowania oraz usuwania zadań; każde polecenie wraca od razu.
// Dependencies:     moduł korzysta z rdzenia narzędzi oraz z modułów common, control, inspect, output i purge programu zadań w tle.
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { defineCommandTool } from "../../core/index.ts";
import type { JsonSchemaProperty, ToolDefinition } from "../../core/index.ts";
import { PROPERTIES } from "./common.ts";
import { limitsCommand, pauseCommand, priorityCommand, rerunCommand, resumeCommand, sessionsCommand, stopCommand, timersCommand } from "./control.ts";
import { listCommand, outputCommand, resultCommand, statusCommand } from "./inspect.ts";
import { OUTPUT_MODES } from "./output.ts";
import { purgeCommand } from "./purge.ts";

const OUTPUT_PROPERTIES = {
  output: { type: "string", enum: [...OUTPUT_MODES], description: "Tryb wyjścia: auto, head_tail, head, tail, stderr, errors, summary albo none. Domyślnie auto." },
  output_filter: { type: "string", maxLength: 500, description: "Wyrażenie regularne; wynik zawiera tylko pasujące wiersze. Domyślnie brak." },
  filter_context: { type: "integer", minimum: 0, maximum: 20, description: "Liczba wierszy kontekstu wokół trafień output_filter. Domyślnie 0." },
  dedupe_lines: { type: "boolean", description: "Zwija kolejne identyczne wiersze do postaci wiersz (×N). Domyślnie true." },
  max_output_chars: { type: "integer", minimum: 0, description: "Najwyższa liczba znaków wyniku w kontekście; pełny wynik jest w pliku sesji. Domyślnie 1000." },
} satisfies Record<string, JsonSchemaProperty>;

const PROGRESS: JsonSchemaProperty = { type: "string", maxLength: 200, description: "Wyrażenie regularne z grupą 1 liczbową, przykład: (\\d+)%; ostatnie trafienie w wyjściu daje procent w wierszu stanu. Domyślnie ustawienie Operatora (brak)." };
const { work_id, work_ids, tool, all, cursor } = PROPERTIES;

/** Narzędzie Work: zadania w tle wszystkich narzędzi na rejestrze rdzenia; każde polecenie wraca od razu. */
const work: ToolDefinition = defineCommandTool({
  name: "Work",
  title: "Zadania w tle",
  description:
    "Zarządza zadaniami w tle work-N wszystkich narzędzi: wykaz, stan, wyjście przyrostowe, ponowne doręczenie wyniku, zatrzymanie, ponowienie, usuwanie zakończonych, timery i sterowanie Operatora. Wynik zadania przychodzi samoczynnie; narzędzie nie czeka na zadanie i nie służy do uruchamiania nowych poleceń.",
  sideEffects: "exec",
  control: true,
  defaultCommand: "list",
  limitParameter: "max_output_chars",
  annotations: { openWorldHint: false },
  shared: { verbosity: PROPERTIES.verbosity, format: PROPERTIES.format, fields: PROPERTIES.fields },
  commands: {
    list: {
      description: "wykaz zadań, jeden wiersz na zadanie",
      sideEffects: "read",
      properties: {
        state: { type: "string", enum: ["all", "running", "queued", "finished"], description: "Zawężenie wykazu do stanu: all, running, queued albo finished. Domyślnie all." },
        tool,
        limit: { type: "integer", minimum: 1, maximum: 500, description: "Najwyższa liczba wierszy wykazu. Domyślnie 30." },
        cursor,
      },
      run: listCommand,
    },
    status: {
      description: "stan zadania z postępem i końcem wyjścia",
      sideEffects: "read",
      properties: { work_id, work_ids, progress_regex: PROGRESS },
      run: statusCommand,
    },
    output: {
      description: "nowe wyjście zadania od cursor",
      sideEffects: "read",
      properties: { work_id, cursor, progress_regex: PROGRESS, ...OUTPUT_PROPERTIES },
      run: outputCommand,
    },
    result: {
      description: "ponowne doręczenie zapisanego wyniku z innym limitem, trybem albo filtrem",
      sideEffects: "read",
      properties: { work_id, ...OUTPUT_PROPERTIES },
      run: resultCommand,
    },
    stop: {
      description: "zatrzymanie zadania, wielu zadań, zadań narzędzia albo wszystkich",
      properties: {
        work_id,
        work_ids,
        tool,
        all,
        signal: { type: "string", enum: ["TERM", "INT", "HUP", "KILL"], description: "Sygnał dla grup procesów zadania: TERM, INT, HUP albo KILL. Domyślnie TERM." },
        grace_s: { type: "number", minimum: 0, maximum: 60, description: "Sekundy zwłoki przed wymuszeniem zakończenia. Domyślnie 5 (dla TERM karencja rdzenia)." },
      },
      run: stopCommand,
    },
    rerun: {
      description: "ponowienie wywołania jako nowe zadanie",
      properties: { work_id },
      required: ["work_id"],
      run: rerunCommand,
    },
    purge: {
      description: "usunięcie zakończonych zadań do kosza sesji: podgląd, potem plan_id",
      sideEffects: "write",
      properties: {
        plan_id: { type: "string", pattern: "^plan-[0-9]+$", description: "Identyfikator planu z podglądu; wykonuje usunięcie. Domyślnie brak (podgląd)." },
        work_ids,
        tool,
        older_than_s: { type: "integer", minimum: 0, description: "Najmniejszy wiek zakończonego zadania w sekundach. Domyślnie 0." },
      },
      run: purgeCommand,
    },
    sessions: { description: "sesje terminala: nazwa, PID, zajętość, zadanie, katalog", sideEffects: "read", run: sessionsCommand },
    timers: {
      description: "timery długich zadań; próg i okres zmienia Operator",
      properties: {
        tool,
        threshold_s: { type: "integer", minimum: 1, maximum: 86400, description: "Nowy próg rejestracji timera w sekundach; wymaga zgody Operatora. Domyślnie bez zmiany." },
        interval_s: { type: "integer", minimum: 1, maximum: 86400, description: "Nowy okres zdarzeń stanu w sekundach; wymaga zgody Operatora. Domyślnie bez zmiany." },
      },
      run: timersCommand,
    },
    pause: {
      description: "wstrzymanie startu zadań z kolejki; z work_id albo all także procesów (Operator)",
      properties: { work_id, all },
      run: pauseCommand,
    },
    resume: {
      description: "wznowienie kolejki i wstrzymanych procesów (Operator)",
      properties: { work_id },
      run: resumeCommand,
    },
    limits: {
      description: "limity równoległości i priorytety; zmiana wymaga zgody Operatora",
      properties: {
        parallel: { type: "integer", minimum: 1, maximum: 256, description: "Nowy limit zadań działających równocześnie. Domyślnie bez zmiany." },
        queue_max: { type: "integer", minimum: 0, maximum: 100000, description: "Nowa pojemność kolejki zadań. Domyślnie bez zmiany." },
        tool,
        tool_parallel: { type: "integer", minimum: 1, maximum: 256, description: "Nowy limit równoległości narzędzia wskazanego w tool. Domyślnie bez zmiany." },
        tool_priority: { type: "integer", minimum: -1000, maximum: 1000, description: "Nowy priorytet startu zadań narzędzia wskazanego w tool. Domyślnie bez zmiany." },
      },
      run: limitsCommand,
    },
    priority: {
      description: "priorytet zadania oczekującego w kolejce (Operator)",
      properties: { work_id, priority: { type: "integer", minimum: -1000, maximum: 1000, description: "Priorytet zadania; wyższy startuje wcześniej. Domyślnie brak (wymagany)." } },
      required: ["work_id", "priority"],
      run: priorityCommand,
    },
  },
});

export { work };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
