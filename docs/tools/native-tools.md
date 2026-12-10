<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- https://github.com/DanacoOfficial | support@danaco-group.pl -->
<!-- -->
<!-- Module:           docs/tools/native-tools.md -->
<!-- Responsibility:   Documents native-tools.md. -->
<!-- Dependencies:     none -->
<!-- Author:           Danaco Official -->
<!-- Version:          1.1.0 -->
<!-- License:          see the LICENSE file or https://www.danaco-group.pl -->

<!--
Dokument:         Narzędzia wbudowane Danaco Code CLI
Odpowiedzialność: Dokument opisuje skład narzędzi wbudowanych, model pracy w tle, wykaz startowy, mechanizm przenoszenia kodu, widoki dla Operatora, panel zadań oraz zmienne konfiguracji.
Zależności:       Moduły src/tools/native i src/tools.
Autor:            Danaco Official — Danaco Agent
Wersja:           1.1.0
Licencja:         własnościowa (© Danaco Holding Group Sp. z o.o.)
-->

# Narzędzia wbudowane Danaco Code CLI

Dokument opisuje narzędzia wbudowane w Danaco Code CLI w repozytorium produktu: skład, model pracy w tle, wykaz startowy i ładowanie definicji na żądanie, mechanizm przenoszenia kodu narzędzi, widoki dla Operatora, panel zadań w tle oraz zmienne `DANACO_…`. Ścieżki bez przedrostka odnoszą się do katalogu repozytorium. Liczby pochodzą z pliku `src/tools/native/IMPORT.json` oraz z uruchomień testów i kontroli typów.

## 1. Skład

Kod narzędzi powstaje w katalogu `native` osobnego repozytorium `danaco-code-mcp` (gałąź `main`). Do Code CLI trafia wpięta kopia `src/tools/native`: 989 plików, 16 programów, 130 narzędzi, 19 pluginów. Plików kopii nie zmienia się w Code CLI; zmianę wykonuje się w źródle i przenosi ponownie (punkt 4).

| Program | Liczba narzędzi | Narzędzia |
|---|---|---|
| `safety` | 1 | `Undo` |
| `files` | 8 | `Read`, `SearchFile`, `SearchContent`, `Stat`, `Write`, `Edit`, `NotebookEdit`, `Delete` |
| `terminal` | 4 | `Bash`, `PowerShell`, `Work`, `Monitor` |
| `web` | 2 | `Fetch`, `SearchWeb` |
| `tasks` | 5 | `TaskCreate`, `TaskGet`, `TaskList`, `TaskUpdate`, `TaskDispatch` |
| `session` | 9 | `Report`, `Status`, `SessionCost`, `SessionAudit`, `SessionPolicy`, `SessionAttach`, `SessionWorkspace`, `SessionCheckpoint`, `SessionRewind` |
| `agents` | 11 | `AgentStart`, `AgentResult`, `AgentSend`, `AgentStop`, `AgentList`, `AgentWorkflow`, `AgentWait`, `AgentHandback`, `AgentReview`, `AgentMerge`, `AgentDebug` |
| `programs` | 20 | `SearchPrograms`, `ProgramsCatalog`, `ProgramsDescribe`, `ProgramsRun` oraz 16 narzędzi kategorii `Programs3d` … `ProgramsWeb` |
| `vm` | 43 | `VmCatalog` oraz narzędzia maszyn `VmLinux*`, `VmWindows*`, `VmAndroid*`, `VmDesignStudio*` |
| `cron` | 3 | `CronCreate`, `CronList`, `CronDelete` |
| `lsp` | 4 | `Lsp`, `SearchCode`, `CodeRename`, `CodeProfile` |
| `git` | 9 | `GitStatus`, `GitDiff`, `GitLog`, `GitShow`, `GitBranch`, `GitCommit`, `GitCheckpoint`, `GitStage`, `GitReview` |
| `verify` | 5 | `TestRun`, `TestGate`, `EvidenceRecord`, `EvidenceVerify`, `CodeAnalyze` |
| `prompt-query` | 1 | `PromptQuery` |
| `sub-assist` | 3 | `SubpromAssist`, `SubcorAssist`, `SubverAssist` |
| `media` | 2 | `MediaRead`, `MediaVoice` |

Rejestr Code CLI (`src/tools/registry.ts`, funkcja `createBuiltinRegistry`) zawiera te narzędzia bez 4 narzędzi wyłącznie Operatora (`SessionRewind`, `SubcorAssist`, `SubpromAssist`, `SubverAssist`; 126 oferowanych modelowi) oraz 14 narzędzi Code CLI (funkcja `remainingToolDefinitions`): `Agent`, `AgentControl`, `SubagentHandback`, `SendMessage`, `TeamCreate`, `TeamTeardown`, `TeamStatus`, `Workflow`, `ScheduleWakeup`, `ToolSearch` (`src/tools/meta`; katalogiem są narzędzia natywne wykazu startowego, funkcja `deferredTools` w `src/tools/native-adapter/catalog.ts`), `ReportFindings` (`src/tools/review`) oraz `ListMcpResources`, `ReadMcpResource` i `ReadMcpResourceDir` (`src/tools/mcp`; sesja podmienia je na warianty z połączeniami serwerów MCP). Narzędzia natywne wchodzą do rejestru przez adapter `src/tools/native-adapter/contract.ts` (funkcja `adaptNativeTool`).

Sesja Code CLI (`createEngine`) dokłada narzędzia z portem hosta i tylko wtedy, gdy host ten port podaje (pole `ask` albo `plan` opcji sesji): `AskUserQuestion` (`src/tools/interaction`) oraz `EnterPlanMode` i `ExitPlanMode` (`src/tools/plan`). Sesja terminala pyta w wierszu poleceń (`terminalAsk`, `planController` w `src/engine/interaction.ts`), usługa wysyła do klienta żądanie `can_use_tool` z nazwą narzędzia, a odpowiedzi `AskUserQuestion` czyta z `updatedInput.answers` (`src/service/interaction.ts`). Tryb wydruku (`-p`) tych narzędzi nie oferuje. `EnterPlanMode` przełącza stan uprawnień sesji na `plan`, a `ExitPlanMode` wymaga zgody Operatora i przywraca tryb sprzed planu; polecenia `allowedPrompts` Operator widzi w pytaniu, nie stają się regułami uprawnień.

Tworzenie i wykaz drzew roboczych należą do natywnego `GitBranch` (polecenia `worktree_add` i `worktree_list`); trwała pamięć modelu to pamięć automatyczna (`src/memory/auto-memory.ts`: zapis narzędziami `Write` i `Edit` z lintem pamięci, polecenie `/memory`, wyciąg po turze), więc rejestr nie ma osobnych narzędzi `EnterWorktree`, `ExitWorktree`, `MemoryList`, `MemoryRead` ani `MemoryWrite`.

Pola wejścia w nazwach pierwowzoru obsługuje `src/tools/native-adapter/prototype-fields.ts`: przekłada je przed przekazaniem wywołania narzędziu natywnemu, dopisuje je do schematu w zdarzeniu `definition` i w wyniku `ToolSearch`, a wynik zadania dostosowuje połączenie sesji (`src/engine/native-link.ts`) po doręczeniu:

| Narzędzie | Pole pierwowzoru | Przekład przed wywołaniem | Wynik po doręczeniu |
|---|---|---|---|
| `SearchWeb` | `blocked_domains` (tablica domen, bez limitu długości) | dopisane do `exclude_sites` do jego limitu 10 domen | wyniki z domen zablokowanych i ich poddomen są usuwane |
| `SearchWeb` | `allowed_domains` z jedną domeną | `site` | zostają wyniki z domeny i jej poddomen |
| `SearchWeb` | `allowed_domains` z kilkoma domenami, iloczyn zapytań i domen do `DANACO_CODE_CLI_TOOLS_WEB_SEARCH_QUERIES_MAX` | `queries`: każde zapytanie osobno dla każdej domeny z operatorem `site:` | jak wyżej |
| `SearchWeb` | `allowed_domains`, iloczyn zapytań i domen ponad limit | zapytania bez operatora, `limit` równy największej liczbie wyników, o ile wywołanie go nie podaje | jak wyżej |
| `Fetch` | `prompt` | pomijane w wywołaniu; wartość wraca w danych potwierdzenia (`data.prompt`) | tekst wyniku to odpowiedź małego modelu katalogu (kod `h1`, zmienna `DANACO_CODE_CLI_MODELS_HAIKU`) na `prompt` dla treści strony do 100 000 znaków; dane mają pola `prompt` i `extracted`, a pełna treść strony zostaje w pliku wyniku |

Wynik przefiltrowany po domenach ma wiersz `Domain filter (…): kept N of M results.` i numerację od pierwszego numeru strony wyników. Gdy model wyciągu nie odpowie, wynik `Fetch` ma treść strony poprzedzoną wierszem o niezastosowanym `prompt`. Nazwa domeny spoza wzorca, wartość niebędąca tablicą, `site` razem z `allowed_domains` albo lista domen razem z `format` równym `json` lub polem `fields` kończy wywołanie błędem `invalid_argument` przed przekazaniem.

Dawne porty narzędzi (`src/tools/files`, `shell`, `git`, `lsp`, `web`, `cron`, `session`, `vm`, `core`, `tasks`) są usunięte razem z ich dokumentami. W katalogu `src/tools/agents` pozostają pliki dawnego portu agentów, z których korzystają prymitywy `Agent`, `AgentControl` i zespół (magazyn, proces agenta, odczyt wyniku); ich dawne definicje narzędzi (`AgentStart`, `AgentResult`, `AgentSend`, `AgentStop`, `AgentList`) nie są rejestrowane — te nazwy należą do narzędzi natywnych.

## 2. Model pracy: każde wywołanie w tle

1. Wywołanie narzędzia natywnego wraca od razu z potwierdzeniem przyjęcia: identyfikator zadania `work-N`, stan `queued` albo `running`. Wywołanie odrzucone (na przykład błędne argumenty albo pełna kolejka, kod `queue_full`) wraca ze stanem `rejected`, kodem błędu i wskazówką. Tryb pierwszoplanowy nie istnieje.
2. Zadanie wykonuje wykonawca rdzenia (`Executor.submit` w `src/tools/native/core/executor.ts`). Wynik wchodzi do rozmowy sam, jako zdarzenie doręczenia `result`, przed następnym żądaniem do modelu (`src/engine/loop.ts`, funkcja `injectDeliveries`). Model nie odpytuje stanu i nie czeka: kontynuuje inną pracę albo kończy turę.
3. Zadanie dłuższe niż próg timera dostaje zdarzenia `timer` ze stanem, powtarzane co ustalony odstęp, aż do zakończenia.
4. Wynik w kontekście ma domyślnie do 1000 znaków. Pełny wynik leży w pliku `<DANACO_SESSION>/native/results/work-N.txt`. Parametr wywołania `max_chars` zmienia limit jednego wywołania w granicach `DANACO_CODE_CLI_TOOLS_CORE_RESULT_LIMIT_MAX`.
5. Rodzaje zdarzeń doręczeń: `result` (wynik), `timer` (stan zadania długiego), `status` (notatka o postępie), `notice` (powiadomienie narzędzia, na przykład `Monitor`), `operator` (wiadomość Operatora), `definition` (schemat i skill narzędzia).

Instrukcja obsługi narzędzi (zmienna `DANACO_CODE_CLI_ENGINE_TOOL_PROMPT`, wartość domyślna w `packages/engine/src/engine/keys.ts` i `packages/config/src/registry-data.ts`) jest osobną funkcją silnika, niezależną od promptu systemowego (`DANACO_CODE_CLI_ENGINE_SYSTEM_PROMPT`, flagi `--system-prompt` i `--append-system-prompt`). Silnik dokłada ją do każdego żądania za promptem systemowym i opisuje w niej ten model pracy: wywołanie wraca natychmiast z `work-N`, wynik przychodzi sam, nie należy odpytywać ani czekać, wynik ma do 1000 znaków, a pełny leży w pliku w katalogu sesji.

## 3. Wykaz startowy i ładowanie na żądanie

| Element | Zachowanie | Miejsce w kodzie |
|---|---|---|
| Wykaz startowy | każde narzędzie natywne ma w polu `tools` żądania opis krótki do 500 znaków i schemat otwarty (`type: object`, `additionalProperties: true`) | `src/tools/native-adapter/contract.ts` (`adaptNativeTool`, `openSchema`), stała `SHORT_LIMIT` w `src/tools/native/core/catalog.ts` |
| Źródło opisu krótkiego, schematu i skilla | `src/tools/native/plugins/<plugin>/tools/<Narzędzie>/tool.json`, `schema.json`, `SKILL.md` | katalog `src/tools/native/plugins` |
| Definicja na żądanie | przy pierwszym wywołaniu narzędzia w sesji rdzeń doręcza zdarzenie `definition` z pełnym schematem i skillem; wywołanie z poprawnymi argumentami wykonuje się od razu | `src/tools/native/core/definitions.ts` |
| Ponowne doręczenie definicji | powody zdarzenia: `first_call`, `invalid_arguments`, `explicit` (parametr `definition` wywołania), `compaction` | pole `reason` zdarzenia `definition` |
| Plik definicji | `<DANACO_SESSION>/native/catalog/…`; ścieżkę podaje pole `definitionPath` zdarzenia | `src/tools/native/core/definitions.ts` |
| Pluginy natywne w mechanizmie pluginów Code CLI | manifesty `src/tools/native/plugins/<plugin>/.danaco-plugin/plugin.json`; `loadPlugins` ładuje 19 pluginów, każdy z jednym katalogiem skilla na narzędzie | `tests/tools/native-adapter/contract.test.ts` |

## 4. Mechanizm przenoszenia

| Polecenie | Działanie | Kod wyjścia |
|---|---|---|
| `bun scripts/tools-import.ts` | kopiuje źródło do `src/tools/native`, usuwa pliki nieobecne w źródle, generuje manifesty pluginów w formacie Code CLI, uzupełnia `dependencies` w `package.json`, zapisuje `src/tools/native/IMPORT.json` | 0 po przeniesieniu |
| `bun scripts/tools-import.ts --check` | porównuje kopię z wykazem `IMPORT.json` i ze źródłem | 0: kopia zgodna; 1: kopia zmieniona poza przeniesieniem; 2: kopia nienaruszona, lecz starsza od źródła |
| `bun scripts/tools-import.ts --check --no-source` | kontrola kopii bez dostępu do źródła | 0 albo 1 |

Katalog źródła wskazuje opcja `--source <ścieżka>` albo zmienna `DANACO_TOOLS_IMPORT_SOURCE`; wartość domyślna wskazuje katalog `native` repozytorium `danaco-code-mcp`. Poza kopią pozostają katalogi `node_modules`, `tests`, `bench`, `docs`, `coverage`, `core/scripts`, `media/assets/store` oraz pliki `*.test.ts`, `README.md`, `plugin.source.json`, `.gitignore`, `package.json`, `bun.lock`, `bunfig.toml`, `tsconfig.json`. Plik `IMPORT.json` zapisuje stan źródła (ścieżka, rewizja, gałąź), liczniki, zależności wykonawcze, pluginy z narzędziami i skróty SHA-256 plików kopii.

## 5. Widoki dla Operatora

Model widoku buduje `src/view/native-view.ts` z pól zdarzenia doręczenia i z pola `data` wyniku. Każdy widok to węzeł `panel` kontraktu `ViewModel` w wersji 1: `id` równe identyfikatorowi zadania (`work-N`), `title`, `severity`, treść w `props.body`, węzły szczegółowe w `children`, metadane `meta.source = "native"`. Widok własny narzędzia (`ToolResult.view` o kształcie `ViewModel`) przechodzi bez zmian (rodzaj `own`).

| Rodzaj widoku | Warunek | Waga | Węzły i akcje |
|---|---|---|---|
| `receipt` | potwierdzenie przyjęcia | `info` | pary: zadanie, narzędzie, polecenie, stan; akcja `stop` (narzędzie `Work`, `action=stop`, `id`) |
| `rejected` | wywołanie odrzucone | `error` | pary: kod, komunikat, wskazówka, plik definicji |
| `status` | zdarzenie `status` | `info` | węzeł `progress`: udział z notatki (`40%`) albo czas pracy w sekundach; akcja `stop` |
| `timer` | zdarzenie `timer` | `notice` | pary: czas pracy, odstęp do następnego stanu; węzeł `progress`; akcja `stop` |
| `result` | wynik bez cech szczególnych | `success`, `error` (błąd), `warning` (stan `stopped`, `lost`) | pary: stan, czas, kod wyjścia, sygnał, liczba znaków, plik pełnego wyniku |
| `alarm` | `data.status = "blocked"` albo `data.blocked = true` | `error`, tytuł „ALARM przed zapisem” | pary: zapis wstrzymany, plan, pozycje niepotwierdzone, operacja; bez akcji |
| `rollback` | `data.status = "rolled_back"` | `warning`, tytuł „Samoczynne wycofanie” | pary: zapis wycofany samoczynnie, operacja |
| `plan` | `data.plan_id` albo `data.plan` (napis), wynik bez błędu | `notice`, tytuł „Plan plan-N (krok 1 z 2)” | pary: plan, pliki, zamiany, wiersze dodane i usunięte, operacje, konflikty; akcja `apply` z `plan_id` (dla narzędzia z poleceniami także `action=apply`) |
| `diff` | treść z różnicą zunifikowaną (`@@`) albo próbka `-N`/`+N` wyniku zapisu | jak `result` | węzeł `diff` na plik: ścieżka i fragmenty z wierszami `add`, `del`, `ctx` |
| `tasks` | narzędzie `Task*`, `data.items` z polami `id` i `status` | jak `result` | liczniki statusów i tabela: zadanie, status, priorytet, temat, przypisanie, postęp; kolejność od `in_progress` do `cancelled` |
| `vm` | `data.pool` i `data.vm_session` | jak `result` | pary: pula, sesja maszyny, stan maszyny, slot, wznowienie, etag |
| `notice` | zdarzenie `notice` | `notice` | pary: temat, plik pełnej treści, liczba pominiętych znaków |
| `operator` | zdarzenie `operator` | `notice` | pary: nadawca, plik pełnej treści |
| `definition` | zdarzenie `definition` | `info` | pary: narzędzie, plugin, powód, skill, plik definicji; bez treści schematu |

Kolejność rozstrzygania wyniku: `alarm`, `rollback`, `plan`, `tasks`, `vm`, `diff`, `result`. Węzły `diff` dołączają także do widoków `alarm` i `plan`, gdy treść zawiera różnicę. Widoki agentów w tle (`src/view/agents-view.ts`) używają tych samych wag stanu: błąd `error`, zatrzymanie `warning`, praca `info`, zakończenie `success`.

### Protokół usługi

| Wiersz | Pola | Stan |
|---|---|---|
| `system` / `tool_view` | `tool_use_id`, `view`, `uuid`, `session_id` | działa: `src/service/runner.ts` wysyła każdy widok z `emit(view)`, także widok zdarzenia doręczenia, w czasie trwającej tury |
| `system` / `tool_delivery` | `work_id`, `tool`, `command`, `event`, `view_kind`, `state`, `is_error`, `result_path`, `in_context`, `at`, `view`, `uuid`, `session_id` | typ `ToolDeliveryRow` w `src/service/protocol.ts` i funkcja `toolDeliveryRow` w `src/service/tool-events.ts`; `src/service/runner.ts` wysyła wiersz dla każdego zdarzenia kontekstu agenta w chwili doręczenia (`Engine.onDelivery`), także między turami; zdarzenia zadań Operatora i okien asystentów (`in_context: false`) nie mają jeszcze źródła w `Engine` |

Pole `in_context` ma wartość `false` dla zdarzeń zadań Operatora i okien asystentów, które nie wchodzą do kontekstu agenta.

## 6. Panel zadań w tle

Panel buduje `src/view/work-panel.ts` z rejestru zadań rdzenia (`Executor.works()`) i z limitów (`Executor.settings`). Sterowanie wywołuje kod Code CLI na polecenie wpisane przez Operatora; model nie ma dostępu do tych funkcji.

| Polecenie Operatora | Działanie w rdzeniu | Odpowiedź |
|---|---|---|
| `/tasks` | brak; odczyt `works()` | limity i wykaz `work-N`: stan, czas, priorytet, narzędzie, notatka |
| `/tasks stop work-N [powód]` | `Executor.stop(id, powód)` | „Zatrzymywanie zadania work-N.”, „Zadanie work-N jest już zakończone (stan).” albo komunikat o braku zadania work-N. |
| `/tasks parallel N` | `Executor.configure({ parallel: N })`, N od 1 | „Limit równoległości: N.” |
| `/tasks parallel <Narzędzie> N` | `configure({ parallelPerTool })` z kluczem nazwy narzędzia wielkimi literami | „Limit równoległości narzędzia <Narzędzie>: N.” |
| `/tasks priority work-N P` | `Executor.prioritize(id, P)`, P od -1000 do 1000; tylko zadanie w kolejce | „Priorytet zadania work-N: P.” albo odmowa dla zadania, które nie czeka |
| `/tasks priority <Narzędzie> P` | `configure({ priorities })` | „Priorytet narzędzia <Narzędzie>: P.” |
| `/tasks queue N` | `configure({ queueMax: N })`, N od 1 | „Limit kolejki: N.” |

Polecenie `/tasks` (`src/commands/builtin/extra.ts`) bez argumentów zwraca efekt `{ kind: "openView", view: "tasks" }`, a z argumentami efekt `{ kind: "workPanel", action }`; błędne argumenty kończą się wierszem „Użycie: /tasks …” bez efektu. Funkcja `runWorkPanel(executor, action, now)` wykonuje akcję i zwraca tekst oraz model widoku (węzeł `panel` o identyfikatorze `native-works`: pary limitów i karty zadań z akcją `stop` dla zadań w toku). Wykonanie obu efektów przez host sesji terminalowej (`src/launcher/slash.ts`, funkcja `applyEffect`) i przez tryb usługi nie jest jeszcze podłączone: host odpowiada komunikatem o nieobsługiwanym efekcie.

## 7. Zmienne

| Zmienna | Wartość domyślna | Znaczenie |
|---|---|---|
| `DANACO_SESSION` | katalog sesji Code CLI (ustawia `src/tools/native-adapter/session.ts`) | katalog sesji; wszystkie pliki narzędzi leżą w `<DANACO_SESSION>/native` |
| `DANACO_TOOLS_IMPORT_SOURCE` | katalog `native` repozytorium `danaco-code-mcp` | katalog źródła dla `scripts/tools-import.ts` |
| `DANACO_CODE_CLI_ENGINE_SYSTEM_PROMPT` | opis roli Danaco Agent | prompt systemowy silnika; zastępuje go `--system-prompt`, a `--append-system-prompt` dopisuje tekst na końcu |
| `DANACO_CODE_CLI_ENGINE_TOOL_PROMPT` | tekst z punktu 2 | instrukcja obsługi narzędzi, dokładana zawsze za promptem systemowym |
| `DANACO_CODE_CLI_TOOLS_CORE_RESULT_LIMIT` | 1000 | limit znaków wyniku w kontekście |
| `DANACO_CODE_CLI_TOOLS_CORE_RESULT_LIMIT_MAX` | 200000 | górna granica limitu jednego wywołania (`max_chars`) |
| `DANACO_CODE_CLI_TOOLS_CORE_WORK_PARALLEL` | 8 | liczba zadań działających jednocześnie |
| `DANACO_TOOLS_CORE_WORK_PARALLEL_<NARZĘDZIE>` | brak | limit równoległości jednego narzędzia |
| `DANACO_TOOLS_CORE_WORK_PRIORITY_<NARZĘDZIE>` | 0 | priorytet zadań narzędzia w kolejce, od -1000 |
| `DANACO_CODE_CLI_TOOLS_CORE_WORK_QUEUE_MAX` | 256 | długość kolejki zadań oczekujących |
| `DANACO_CODE_CLI_TOOLS_CORE_WORK_POOL_LIMIT`, `DANACO_TOOLS_CORE_WORK_POOL_LIMIT_<PULA>` | 16 | limit równoległości puli |
| `DANACO_TOOLS_CORE_WORK_POOL_TOOL_<NARZĘDZIE>` | brak | przydział narzędzia do puli |
| `DANACO_CODE_CLI_TOOLS_CORE_WORK_TIMER_THRESHOLD_MS` | 60000 | czas pracy, po którym zadanie dostaje timer |
| `DANACO_CODE_CLI_TOOLS_CORE_WORK_TIMER_INTERVAL_MS` | 60000 | odstęp zdarzeń `timer` |
| `DANACO_CODE_CLI_TOOLS_CORE_WORK_STOP_GRACE_MS` | 2000 | karencja przed wymuszeniem zatrzymania |
| `DANACO_CODE_CLI_TOOLS_CORE_WORK_LOST_FOREIGN` | `mark` | zadania utracone innej rozmowy: `mark` (oznaczenie) albo `skip` (pominięcie) |
| `DANACO_TOOLS_CORE_MASK_RESULTS` | `true` | maskowanie sekretów w wynikach |
| `DANACO_CODE_CLI_TOOLS_CORE_MASK_MIN_VALUE`, `DANACO_CODE_CLI_TOOLS_CORE_MASK_MIN_RESULT_VALUE` | 8, 16 | najmniejsza długość wartości maskowanej |
| `DANACO_CODE_CLI_TOOLS_CORE_PATH_HASH_LEN` | 12 | długość skrótu ścieżki w nazwach plików sesji |
| `DANACO_CODE_CLI_TOOLS_CORE_SERVICE_MAX` | 16 | liczba procesów usługowych |
| `DANACO_CODE_CLI_TOOLS_CORE_DEFERRED_MAX`, `DANACO_CODE_CLI_TOOLS_CORE_DEFERRED_MIN_INTERVAL_MS` | 64, 1000 | liczba zadań odroczonych i najmniejszy odstęp ich wznowień |
| `DANACO_CODE_CLI_TOOLS_CORE_DEFINITION_DELIVERY` | `true` | doręczanie definicji narzędzia przy pierwszym wywołaniu |
| `DANACO_CODE_CLI_TOOLS_CORE_DEFINITION_LIMIT`, `DANACO_CODE_CLI_TOOLS_CORE_DEFINITION_SKILL_LIMIT` | 24000, 3000 | limity znaków zdarzenia `definition` i części skilla |
| `DANACO_CODE_CLI_TOOLS_CORE_REMOTE_RECONNECT_ATTEMPTS` | 3 | liczba ponownych prób nawiązania połączenia z celem zdalnym; 0 wyłącza ponawianie |
| `DANACO_CODE_CLI_TOOLS_CORE_REMOTE_RECONNECT_DELAY_MS`, `DANACO_CODE_CLI_TOOLS_CORE_REMOTE_RECONNECT_MAX_DELAY_MS` | 500, 8000 | odstęp przed pierwszą ponowną próbą (podwajany) i jego górna granica |

Zmienne `DANACO_TOOLS_CORE_*` czyta `src/tools/native/core/settings.ts` (funkcja `readSettings`). Limity `parallel`, `parallelPerTool`, `priorities` i `queueMax` Operator zmienia w trakcie sesji panelem z punktu 6; zmiana obowiązuje do końca sesji. Zmienne poszczególnych programów opisują pola `variables` manifestów `src/tools/native/plugins/<plugin>/plugin.json`.

### Cel wykonania narzędzi

Wykonawca przyjmuje opcję `target`: transport `ExecutionTransport` z `src/transport` albo funkcję zwracającą transport bieżącego celu sesji, odczytywaną przy każdym wywołaniu (przełączenie celu obejmuje kolejne wywołania). Bez opcji narzędzia pracują na hoście lokalnym, jak dotąd. Kontekst narzędzia niesie `transport`, a przy celu zdalnym `cwd` jest katalogiem roboczym na celu (z konfiguracji celu albo katalog domowy konta).

- **Procesy:** `context.spawn` kieruje proces przez transport. Środowisko procesu pochodzi wyłącznie z żądania (zmienne hosta lokalnego nie trafiają na cel), a wyjście trafia do plików sesji jak przy procesie lokalnym. Zatrzymanie zadania i limit czasu kończą proces klienta SSH.
- **Ponawianie połączenia:** gdy łącze nie zostało nawiązane (odmowa połączenia, brak trasy, przekroczony czas, nierozpoznana nazwa), próba jest ponawiana z narastającym odstępem. Odmowa uwierzytelnienia i niezgodny klucz hosta kończą próby od razu. Polecenie, które zdążyło ruszyć, nie jest ponawiane po utracie łącza, bo mogło wywołać skutki uboczne; wynik opisuje utratę łącza.
- **Kaskada:** `cascadeTransport` składa łańcuch ogniw SSH; kolejne ogniwo jest osiągane z hosta poprzedniego, a ostatnie jest celem. Klucze i znane hosty ogniw kolejnych muszą istnieć na hoście poprzedzającym.
- **Ścieżki:** strażnica rozwiązuje ścieżki względem celu leksykalnie (składnia POSIX, `~` to katalog domowy celu).
- **Powłoka:** Bash wykonuje się na celu kodem prowadzącym bez migawki zmiennych; między poleceniami przenoszony jest katalog roboczy (stan sesji jest osobny dla każdego celu). Limity pamięci i czasu procesora ustawia kod prowadzący po stronie celu. Izolacja stanu Operatora i obserwacja zmian plików dotyczą wyłącznie hosta lokalnego; PowerShell na celu SSH nie jest obsługiwany.
- **Pliki:** Read, Stat, SearchFile (jedno wywołanie `find`) i SearchContent (ripgrep na celu) działają na celu; Write i Edit zapisują przez transport z kontrolą składni przed zapisem i operacją o identyfikatorze `zdalna-N` (bez cofania przez Undo). Read nie obsługuje obrazów i PDF, Write nie obsługuje `content_from`, a plany zmian, NotebookEdit i Delete odrzucają cel zdalny: kosz sesji obejmuje tylko host lokalny.
- **Uprawnienia:** `src/permissions/remote.ts` klasyfikuje działania narzędzi z listy `DANACO_CODE_CLI_PERMISSION_REMOTE_TOOLS` na celu zdalnym jako sieciowe z hostem celu (`DANACO_CODE_CLI_PERMISSION_REMOTE_AS_NETWORK`), a kontekst klasyfikatora przyjmuje pole `target`, które dopisuje opis celu do zapytania.

## 8. Kontrole

| Kontrola | Plik | Liczba testów |
|---|---|---|
| Model widoku dla każdego rodzaju zdarzenia i wyniku | `tests/view/native-view.test.ts` | 21 |
| Panel zadań w tle: wykaz, limity, priorytety, zatrzymanie, praca na wykonawcy rdzenia | `tests/view/work-panel.test.ts` | 9 |
| Wiersz `tool_delivery` dla każdego rodzaju zdarzenia | `tests/service/tool-events.test.ts` | 3 |
| Polecenie `/tasks` | `tests/commands/tasks-panel.test.ts` | 3 |
| Adapter kontraktu: widok potwierdzenia i zdarzenia | `tests/tools/native-adapter/contract.test.ts` | 5 |

Polecenia kontroli: `bun x tsc -p tsconfig.json` oraz `bun test tests/view tests/service/tool-events.test.ts tests/commands tests/tools/native-adapter`.

<!--
(c) 2026 Danaco Official [Danaco Holding Group Sp. z o.o.]. Wszelkie prawa zastrzeżone.
Oprogramowanie własnościowe i poufne. Wsparcie: support@danaco-group.pl
Danaco Code 1.1.0 — koniec pliku.
-->

<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- Support: support@danaco-group.pl -->
