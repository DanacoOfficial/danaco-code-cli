<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- https://github.com/DanacoOfficial | support@danaco-group.pl -->
<!-- -->
<!-- Module:           docs/workflow.md -->
<!-- Responsibility:   Documents workflow.md. -->
<!-- Dependencies:     none -->
<!-- Author:           Danaco Official -->
<!-- Version:          1.1.0, 2026-12-05 -->
<!-- License:          see the LICENSE file or https://www.danaco-group.pl -->

<!--
Dokument:         Orkiestracja (src/tools/workflow, src/workflow)
Odpowiedzialność: Dokument opisuje orkiestrację przebiegów: drzewo węzłów, pętle, warunki stopu, pule slotów i budżety.
Zależności:       Moduły src/tools/workflow oraz src/workflow.
Autor:            Danaco Official — Danaco Agent
Wersja:           1.1.0
Licencja:         własnościowa (© Danaco Holding Group Sp. z o.o.)
-->

# Orkiestracja (src/tools/workflow, src/workflow)

Sektor realizuje orkiestrację wieloagentową przez narzędzie `Workflow`. Pojedyncze wywołanie uruchamia skrypt orkiestracji na puli slotów, z budżetem całości oraz dziennikiem, i zwraca uchwyt przebiegu. Subagenci orkiestracji podlegają tej samej bramce uprawnień; zawężenie narzędzi (`disallowedTools`, `bashCommandClamp`) wyłącznie zawęża dostępny zbiór.

## Narzędzie `Workflow`

Narzędzie definiuje `src/tools/workflow/workflow-tool.ts`.

- `script` wskazuje nazwę zarejestrowanego skryptu. Dostępne są następujące skrypty wbudowane, gotowe do użycia bez ładowania z dysku:
  - `fanout` przyjmuje `params.prompts: string[]` i kieruje każdy prompt do osobnego agenta przez pulę slotów.
  - `pipeline` przyjmuje `params.steps: string[]`, przy czym wynik kroku poprzedniego dołącza do promptu kroku następnego.
  - `critique` przyjmuje `params.prompt` oraz `params.variants` (od 2 do 6, domyślnie 3). Skrypt tworzy N niezależnych wersji równolegle, po czym agent pełniący rolę krytyka wybiera najlepszą, zgodnie ze wzorcem `three_subagents_with_critique`.
- `params` przekazuje parametry skryptu, a pola `background`, `maxConcurrent`, `budgetTokens` oraz `budgetUsd` sterują trybem i limitami przebiegu.

Skrypty rejestruje funkcja `configureWorkflow({ scripts, runner })` wywoływana podczas przygotowania sesji (`src/engine/engine.ts`). Argument `scripts` przyjmuje wartość `builtinWorkflowScripts()` (`builtin-scripts.ts`), a argument `runner` odwzorowuje żądanie agenta na `AgentSpec` i uruchamia je synchronicznie przez launcher (`src/tools/workflow/wiring.ts`). Dzięki temu narzędzie `Workflow` jest osiągalne w pełnym przebiegu.

## API skryptu (`WorkflowScriptApi`)

Moduł `src/tools/workflow/script-runtime.ts` (`ScriptRuntime`) udostępnia skryptowi następujące operacje:

- `agent(prompt, options?)` uruchamia jednego agenta z obsługą dziennika, budżetu oraz schematu wyjścia; argument `options` obejmuje pola `model`, `effort`, `budget`, `tools`, `clamp` oraz `outputSchema`.
- `parallel(items, run)` realizuje rozgałęzienie przez pulę slotów (`runFanout`).
- `pipeline(items, run)` realizuje sekwencję z przekazaniem poprzedniego wyniku (`runSequence`).
- `phase(name, run)` oraz `log(text)` przekazują postęp do widoku.
- Wzorce kontroli jakości obejmują `judgePanel`, `adversarialVerify`, `completenessCritic` oraz `agentJudge` (`src/workflow/quality.ts`).

## Pula slotów, budżet oraz dziennik

- `SlotPool` (`src/workflow/concurrency.ts`) ogranicza równoległość (`DANACO_CODE_CLI_WORKFLOW_MAX_CONCURRENT`) z rozsunięciem startów (`DANACO_CODE_CLI_WORKFLOW_STAGGER_MS`).
- `BudgetTracker` (`src/workflow/execution.ts`) sumuje koszt, liczbę agentów oraz tokeny. Przekroczenie budżetu zgłasza `WorkflowBudgetExceededError` i zatrzymuje cały przebieg ze statusem `stopped`. Budżet kosztowy jest w pełni aktywny, a budżet tokenów zacznie działać, gdy launcher będzie raportował zużycie, co opisuje `docs/agents.md`.
- Dziennik na dysku (`src/tools/workflow/journal.ts`, `FileJournal`) zapisuje start oraz wynik każdego wywołania `agent()`, a `resumeState` wznawia przebieg od pierwszego niezapisanego wywołania (`DANACO_CODE_CLI_WORKFLOW_JOURNAL`). Dziennik pamięciowy (`MemoryJournal`) obsługuje przebiegi bez trwałości.
- Schemat wyjścia (`src/workflow/output-schema.ts`, `validateOutputSchema`, `enforceOutputSchema`) obowiązuje z limitem znaków oraz węzłów (`DANACO_CODE_CLI_WORKFLOW_OUTPUT_SCHEMA_MAX`), a wykrywanie zastoju i ponowienia zapewnia `runWithRestart` (`DANACO_CODE_CLI_WORKFLOW_STALL_RESTART_LIMIT`).
- Zawężenie narzędzi (`src/workflow/tool-clamp.ts`, `clampTools`) wyłącznie zawęża listę narzędzi oraz poleceń powłoki agenta orkiestracji.

## Planowanie i wybudzenia

Narzędzie `ScheduleWakeup` (`src/tools/schedule/`) przyjmuje `ScheduleRequest` z wyzwalaczem czasu albo zdarzenia i jest bramkowane uprawnieniem. Obecnie korzysta z harmonogramu pamięciowego, a backend cronowy (`buildCronSpecForRequest` prowadzący do `src/tools/cron`) stanowi zakres kolejnego etapu. Planowanie wieloagentowe oraz ultraplan (`src/plan/multi-agent.ts`, `ultraplan.ts`) są zaimplementowane modułowo i oczekują na dedykowane narzędzie.

## Rozbudowa ponad parytet

Pula slotów oraz budżet całości kontrolują koszt i obciążenie, dziennik zapewnia wznowienie po przerwaniu, a skrypty wbudowane (`fanout`, `pipeline`, `critique`) udostępniają rozgałęzienie, potok oraz panel krytyki pojedynczym wywołaniem narzędzia, bez konieczności ładowania skryptów z dysku.

<!--
(c) 2026 Danaco Official [Danaco Holding Group Sp. z o.o.]. Wszelkie prawa zastrzeżone.
Oprogramowanie własnościowe i poufne. Wsparcie: support@danaco-group.pl
Danaco Code 1.1.0 — koniec pliku.
-->

<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- Support: support@danaco-group.pl -->
