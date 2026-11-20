<!-- Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official -->
<!-- (c) 2026 Danaco Official. All rights reserved. Danaco Code 1.1.0 -->

# Workflow (src/tools/workflow, src/workflow)

Orkiestracja wieloagentowa przez narzędzie `Workflow`: jedno wywołanie uruchamia skrypt orkiestracji
na puli slotów, z budżetem całości i journalem, i zwraca uchwyt przebiegu. Subagenci workflow podlegają
tej samej bramce uprawnień; zawężenie narzędzi (`disallowedTools`, `bashCommandClamp`) tylko zawęża.

## Narzędzie `Workflow`
`src/tools/workflow/workflow-tool.ts`.

- `script` — nazwa zarejestrowanego skryptu. Wbudowane (dostępne od razu, bez loadera z dysku):
  - `fanout` — `params.prompts: string[]`; każdy prompt do osobnego agenta przez pulę slotów.
  - `pipeline` — `params.steps: string[]`; wynik kroku poprzedniego dołącza do promptu następnego.
  - `critique` — `params.prompt`, `params.variants` (2–6, domyślnie 3); N niezależnych wersji
    równolegle, potem agent-krytyk wybiera najlepszą (wzorzec `three_subagents_with_critique`).
- `params` — parametry skryptu; `background`; `maxConcurrent`; `budgetTokens`; `budgetUsd`.

Skrypty rejestruje `configureWorkflow({ scripts, runner })` wołane przy przygotowaniu sesji
(`src/engine/engine.ts`): `scripts` to `builtinWorkflowScripts()` (`builtin-scripts.ts`), a `runner`
odwzorowuje żądanie agenta na `AgentSpec` i uruchamia je synchronicznie przez launcher
(`src/tools/workflow/wiring.ts`). Dzięki temu `Workflow` jest osiągalny end-to-end.

## API skryptu (`WorkflowScriptApi`)
`src/tools/workflow/script-runtime.ts` (`ScriptRuntime`) udostępnia skryptowi:

- `agent(prompt, options?)` — jeden agent przez journal, budżet i schemat wyjścia; `options`:
  `model`, `effort`, `budget`, `tools`, `clamp`, `outputSchema`.
- `parallel(items, run)` — fan-out przez pulę slotów (`runFanout`).
- `pipeline(items, run)` — sekwencja z przekazaniem poprzedniego wyniku (`runSequence`).
- `phase(name, run)` i `log(text)` — postęp przekazywany do widoku.
- Wzorce jakości: `judgePanel`, `adversarialVerify`, `completenessCritic`, `agentJudge`
  (`src/workflow/quality.ts`).

## Pula slotów, budżet, journal
- `SlotPool` (`src/workflow/concurrency.ts`) ogranicza równoległość (`DANACO_WORKFLOW_MAX_CONCURRENT`)
  z rozsunięciem startów (`DANACO_WORKFLOW_STAGGER_MS`).
- `BudgetTracker` (`src/workflow/execution.ts`) sumuje koszt, liczbę agentów i tokeny; przekroczenie
  rzuca `WorkflowBudgetExceededError` i zatrzymuje cały przebieg (status `stopped`). Budżet kosztowy
  działa; budżet tokenów zadziała, gdy launcher zacznie raportować usage (patrz `docs/agents.md`).
- Journal na dysku (`src/tools/workflow/journal.ts`, `FileJournal`) zapisuje start i wynik każdego
  `agent()`; `resumeState` wznawia od pierwszego niezapisanego wywołania
  (`DANACO_WORKFLOW_JOURNAL`). Journal pamięciowy (`MemoryJournal`) dla przebiegów bez trwałości.
- Schemat wyjścia (`src/workflow/output-schema.ts`, `validateOutputSchema`, `enforceOutputSchema`) z
  limitem znaków i węzłów (`DANACO_WORKFLOW_OUTPUT_SCHEMA_MAX`); wykrywanie zastoju i ponowienia
  (`runWithRestart`, `DANACO_WORKFLOW_STALL_RESTART_LIMIT`).
- Zawężenie narzędzi (`src/workflow/tool-clamp.ts`, `clampTools`) tylko zawęża listę narzędzi i
  komend bash agenta workflow.

## Planowanie i wybudzenia
`ScheduleWakeup` (`src/tools/schedule/`) przyjmuje `ScheduleRequest` z wyzwalaczem czasu albo zdarzenia
i jest bramkowane uprawnieniem; dziś używa harmonogramu pamięciowego, backend cronowy
(`buildCronSpecForRequest` → `src/tools/cron`) to kolejny krok. Planowanie wieloagentowe i ultraplan
(`src/plan/multi-agent.ts`, `ultraplan.ts`) są zaimplementowane modułowo i czekają na własne narzędzie.

## Rozbudowa ponad parytet
Pula slotów i budżet całości kontrolują koszt i obciążenie; journal daje wznowienie po przerwaniu;
wbudowane skrypty (`fanout`, `pipeline`, `critique`) udostępniają fan-out, pipeline i panel krytyki
jednym wywołaniem narzędzia, bez konieczności ładowania skryptów z dysku.
