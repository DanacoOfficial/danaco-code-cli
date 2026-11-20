<!-- Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official -->
# Odbiór wbudowania narzędzi natywnych w Danaco Code CLI

Dokument podaje stan gałęzi `danacotools-engine` repozytorium `/danaco-nexus/danaco-projects/danaco-code` po końcowym przeniesieniu narzędzi natywnych (20.11.2026). Liczby pochodzą z uruchomień w worktree `/danaco-nexus/danaco-projects/danaco-code-worktrees/engine` (Bun 1.4.2, TypeScript 7.0.2). Ścieżki bez przedrostka odnoszą się do katalogu repozytorium.

## 1. Rewizje

| Pozycja | Wartość |
|---|---|
| Źródło narzędzi | `/danaco-nexus/danaco-projects/danaco-code-mcp-worktrees/integration/native`, gałąź `danacotools-integration`, rewizja `79f6c947e3f8ef733f999ce3ab28b422c168c23d`; kopia przeniesiona z drzewa roboczego z 37 niezatwierdzonymi plikami trwającej naprawy usterek (między innymi `native/vm/*`, `native/git/*`, `native/tasks/*`, `native/cron/*`, `native/core/contract.ts`, `native/safety/plans.ts`); wykaz w `src/tools/native/IMPORT.json` |
| Gałąź | `danacotools-engine`; rewizja odbioru to rewizja zawierająca ten dokument, poprzedzają ją `24e0b99e` (końcowe przeniesienie kopii natywnej) i `ee80c8615b72d7d3ab7f0567c6730429694ea2f2` |
| `main` włączona do gałęzi | `f3c6b0c06af1110dc8609d92e8943db00e6cb009` (rewizja scalająca `93232660`); `git merge --no-ff main` w dniu odbioru zwraca „Już aktualne”, bo `main` nie ma nowszych rewizji |

## 2. Skład rejestru Code CLI

| Grupa | Liczba | Uwagi |
|---|---|---|
| Narzędzia w źródle | 130 | 19 pluginów, 16 programów |
| Narzędzia natywne w rejestrze i wykazie startowym | 126 | 18 pluginów (plugin `sub-assist` nie ma narzędzia oferowanego modelowi) |
| Narzędzia natywne nierejestrowane | 4 | `SessionRewind` (znacznik `operator: true`), `SubpromAssist`, `SubcorAssist`, `SubverAssist` (stała `OPERATOR_WINDOWS` w `src/tools/bridge/tools.ts`, bo `tool.json` podaje `operator: false`); sterowane wyłącznie przez Operatora poleceniami terminala i żądaniami `operator_*` trybu usługi |
| Narzędzia pozostające z równoległej przebudowy | 9 | `Agent`, `AgentControl`, `SubagentHandback`, `SendMessage`, `TeamCreate`, `TeamStatus`, `TeamTeardown`, `Workflow`, `ScheduleWakeup` |
| Rejestr wbudowany razem | 135 | `createBuiltinRegistry` w `src/tools/registry.ts` |
| Dokładane przy starcie sesji | zmienna | skille, pluginy, katalog MCP i narzędzia serwerów `mcp__…`; `WaitForMcpServers` nierejestrowane (stała `WAITING_TOOLS` w `src/engine/engine.ts`): jedynym działaniem jest oczekiwanie |
| Usunięte aliasy dawnych portów | 2 | `ListAgents`, `TaskStop` (decyzja D4) |

Pluginy natywne ładuje mechanizm pluginów Code CLI (`src/plugins/discovery.ts`, pochodzenie `builtin`); manifesty `.danaco-plugin/plugin.json` generuje skrypt przenoszenia.

## 3. Kontrole

| Kontrola | Stan wyjściowy (`9d4fafa4`) | Stan odbioru |
|---|---|---|
| `bun scripts/tools-import.ts --check` | — | „kopia zgodna z wykazem i ze źródłem (plików 931, narzędzi 130)” w chwili przeniesienia; trwająca naprawa w źródle zmienia drzewo robocze, więc kontrola wykonana później może zgłosić rozjazd |
| `tsc -p tsconfig.json` | kod 0, 0 błędów | kod 0, 0 błędów (1737 plików) |
| `bun test` | 7341 zaliczonych, 2 pominięte, 1 niezaliczony; 7344 testy w 402 plikach | 6729 zaliczonych, 2 pominięte, 1 niezaliczony; 6732 testy w 351 plikach |
| Test niezaliczony | `tests/hooks/work-mode/event-wiring.test.ts` | ten sam test, bez nowych |
| Próba całościowa `tests/e2e/native-session.test.ts` | — | 6 zaliczonych, 0 niezaliczonych (53 asercje) |
| Start programu z gałęzi | — | `bun src/cli.ts --version` wypisuje `Danaco Code 1.1.0`, kod 0; sesja bez uwierzytelnienia kończy się komunikatem o braku klucza API |

Spadek liczby testów wynika z usunięcia testów dawnych portów; testy wpiętej kopii `src/tools/native` nie są uruchamiane w Code CLI (sprawdza je źródło).

## 4. Wykaz startowy wobec pełnych definicji

Pomiar `measureStart` (`src/tools/bridge/catalog.ts`) przy ustawieniach domyślnych:

| Pozycja | Znaki |
|---|---|
| Wykaz startowy w konfiguracji systemowej (126 narzędzi, 18 pluginów) | 47 130 |
| Definicje w polu `tools` (odesłanie i schemat bez pól) | 14 296 |
| Start razem | 61 426 |
| Wariant porównawczy: opisy krótkie w polu `tools` | 58 573 |
| Pełne definicje (opis i schemat) | 336 287 |
| Skille narzędzi | 1 096 569 |
| Pełne definicje razem ze skillami | 1 432 856 |
| Stosunek startu do pełnych definicji | 0,0429 |

## 5. Wymagania Operatora

| Wymaganie | Stan | Dowód albo przyczyna |
|---|---|---|
| 1. Każde narzędzie w tle | spełnione z zastrzeżeniem | narzędzie natywne wraca `work-N` (`Executor.submit`), każde inne narzędzie rejestru (MCP, skille, pluginy, `Agent`, `Workflow`, zespół) wraca `host-N` i wykonuje się w `src/engine/host-work.ts`; parametry `Agent.run_in_background` i `Workflow.background` ukryte i stałe; `WaitForMcpServers` nierejestrowane; próba całościowa, testy 2 i 3. Zastrzeżenie: prace `host-N` nie mają wpisu w rejestrze prac rdzenia (brak w `WorkList`, `WorkStop` ich nie zatrzymuje, brak audytu i metryk); kończy je zamknięcie sesji (`HostWorks.close`) |
| 2. Wynik w kontekście automatycznie, wybudzenie po turze, timer ponad 60 s | spełnione z zastrzeżeniem | `DeliveryInbox` (`src/engine/deliveries.ts`), `TurnDriver` (`src/engine/turns.ts`), `Engine.wake`; próba całościowa, testy 1, 3 i 5 (wybudzenie wynikiem po turze, timer długiego zadania, praca utracona przy wznowieniu). Zastrzeżenie: śledzenie `sub-N` kończy się przy pierwszym stanie innym niż roboczy, więc agent wznowiony później przez `SendMessage` nie daje nowego zdarzenia |
| 3. Wynik do 1000 znaków, pełny w katalogu sesji | spełnione z zastrzeżeniem | `<katalog sesji>/native/results/work-N.txt` i `<katalog sesji>/host-results/host-N.txt`; próba całościowa, test 4. Zastrzeżenie: magazyn agentów przebudowy leży poza katalogiem sesji (`BASE_DIR_TEMPLATE` w `src/tools/agents/config.ts`) |
| 4. Wykaz startowy z opisami krótkimi, schemat i skill przy pierwszym uruchomieniu, wykonanie od razu | spełnione z zastrzeżeniem | punkt 4; zdarzenie `definition` raz na sesję; próba całościowa, test 1. Zastrzeżenie: zestaw narzędzi i wykaz ustala otwarcie sesji, `reloadPlugins` ich nie zmienia (stały przedrostek pamięci podręcznej) |
| 5. Narzędzia Operatora, atestacja kanału, pieczęć, izolacja terminala, zdarzenia `escalation` i `assistant` | spełnione z zastrzeżeniem | jeden mechanizm atestacji (`src/operator/signals.ts`, rewizja `ffeef576`); polecenia Operatora przez `OperatorSession.call` (`src/operator/session.ts`); pieczęć (`native/core/seal.ts`) i izolacja terminala (`native/index.ts`, `executor.isolation`) działają w `createNative` wywoływanym przez `src/tools/bridge/session.ts`; `escalation` i zdarzenia zadań Operatora poza kontekstem agenta (`in_context: false`, rewizja `e317388f`); `assistant` przez `executor.assistantMessage` z nagłówkiem koordynatora (rewizja `960eec39`); próba całościowa, test 1 (odrzucenie narzędzi Operatora bez roli). Zastrzeżenie: brak osobnego testu Code CLI pieczęci i izolacji; klient `apps/desktop` nie obsługuje okien Operatora (punkt 10) |
| 6. Zabezpieczenia narzędzi zmieniających i usuwających treść | spełnione | kopia bez zmian treści (`--check`), ocena przed przyjęciem i prośba zadania w tle (`docs/tools/native-permissions.md`), alarm przed zapisem poza celem w próbie całościowej, test 1 |

## 6. Rozstrzygnięcie kolizji

| Rozstrzygnięcie | Zakres |
|---|---|
| Zastąpione kopią natywną | dawne porty `src/tools/{files,shell,git,lsp,web,cron,session,vm,core}` (bez `src/tools/core/settings.ts`), `src/tools/tasks`, definicje `AgentStart`, `AgentResult`, `AgentSend`, `AgentStop`, `AgentList` i ich złożenia; dokumenty `docs/tools/{core,cron,files,git,lsp,session,shell,vm,web,agents,tasks}.md` |
| Zachowane bez przepisania | moduły równoległej przebudowy: uprawnienia, MCP, pluginy, skille, subagenci, zespół, workflow, harmonogram wybudzeń, widoki; zaplecze `src/tools/agents/{common,config,store,runner,start,result,stop,describe,views}.ts` |
| Połączone | `src/tools/registry.ts` (rejestr natywny i pozostający), `src/engine/engine.ts` (wykaz startowy, wykonanie w tle, doręczenia), `src/skills/loader.ts` (katalog z własnym `SKILL.md`), `src/plugins/discovery.ts` (pochodzenie `builtin`), `src/view/native-view.ts`, `src/service/{operator,tool-events,runner}.ts`, `src/operator`, `AgentList` i `AgentResult` z agentami `sub-N` |
| Usunięte z przebudowy jako drugi mechanizm | `src/permissions/operator-role.ts` (druga atestacja kanału) |

Zmiany funkcjonalne z `main` w dawnych portach nieobecne w wersji natywnej (zakres `9d4fafa4..f3c6b0c0` oraz `7a7d3e50..9d4fafa4`) są w punkcie 9, pozycje 1–6 i 20–23.

## 7. Narzędzia i prymitywy niespełniające wymagania pracy w tle

| Pozycja | Zachowanie |
|---|---|
| prace `host-N` | wykonują się w tle, ale poza rejestrem prac rdzenia: `WorkList`, `WorkStop`, audyt i metryki ich nie obejmują |
| `Agent` w tle | czeka do 2 s na konto modelu (`START_WAIT_S` w `src/tools/agents/start.ts`) wewnątrz pracy `host-N` |
| tryb wydruku i koniec wejścia trybu usługi | czekają na zadania agenta w tle bez limitu czasu (decyzja D8) |

## 8. Połączenia

| Połączenie | Stan |
|---|---|
| `createNative` na sesję, `native.submit`, kanał doręczeń, `native.shutdown`, `turnSignal`, `promptRelease.turnEnded`, `conversation` | wykonane (`src/tools/bridge/session.ts`, `src/tools/bindings/loop.ts`, `src/engine/conversation.ts`) |
| wykaz startowy, definicje na żądanie, pluginy wbudowane | wykonane (`src/tools/bridge/catalog.ts`) |
| `permission`, `permissionPreview`, `secrets` | wykonane (`src/tools/bindings/permissions.ts`) |
| `native.operator`, asystenci boczni, `attach_source`, `attach_window`, `media_model`, `media_voice_agent`, `media_voice_client` | wykonane (`src/operator/session.ts`, `src/tools/bindings/operator.ts`); `media_voice_client` tylko przy kliencie z głosem |
| `agents`, `usage` | wykonane (`src/tools/bindings/agents.ts`); program `agents` uruchamia proces Code CLI własną drogą (`context.spawn`), bo źródło nie ma interfejsu wykonania tury (punkt 9, pozycja 7) |
| `ScheduleWakeup` z wykonawcą wybudzeń | wykonane (`nativeWakeupResolver`) |
| `hooks` (`SessionPolicy`) | niewykonane: handlery `src/hooks` nie mają trybu podglądu bez skutków |
| `vm_client` | niewykonane: Code CLI nie ma modułu maszyn po usunięciu dawnego portu; rdzeń używa polecenia `danaco-vm` |
| `agent_debug_model` (`AgentDebug`) | niewykonane: wymaga klienta modelu `src/sdk` w połączeniu agentów |
| `AgentWorkflow` przez `src/workflow` | niewykonane: brak punktu wpięcia w źródle (punkt 9, pozycja 9) |
| zdarzenia narzędzi na szynie `src/core/event-bus.ts` i w dzienniku `src/core/journal.ts` | niewykonane: Code CLI nie tworzy szyny w sesji |
| zmienne `DANACO_TOOLS_*` i `DANACO_ENGINE_DELIVERY_*` w `src/config/registry-data.ts` | niewykonane: wpis wymaga pól, których manifest pluginu nie niesie; test rejestru wiąże liczbę 643 zmiennych |
| reguły uprawnień z przedrostkiem `mcp__Danaco__` | niewykonane: alias obejmuje tylko `Jobs=Work` |

## 9. Zmiany do wykonania w źródle `native/`

1. `native/core/contract.ts`, `checkObject` (wiersz 490): `Object.hasOwn(schema.properties, name)` zamiast `name in schema.properties`.
2. `native/web/html.ts`, `decodeEntities` (wiersz 93): `Object.hasOwn(ENTITIES, body)` przed odczytem.
3. `native/web/render.ts`, `markedCharset` (wiersz 99): `utf-16le` dla `FF FE`, `utf-16be` dla `FE FF`.
4. `native/git/runner.ts` 250, `native/lsp/workbench.ts` 256 i 398, `native/verify/analysis.ts` 60, `native/agents/review/merge.ts` 35: `relative === ".." || relative.startsWith(".." + sep)`.
5. `native/files/media.ts` 247: `Object.hasOwn(value, step)`.
6. `native/session/common.ts` 64 i `native/tasks/render.ts` 40: odrzucenie daty, której człony po rozbiorze różnią się od wpisanych.
7. `native/agents/turn.ts`, `runTurn`: opcjonalny interfejs wykonania tury zamiast `context.spawn`.
8. `native/agents/settings.ts`: osobne nazwy zmiennych albo wspólny protokół wejścia wobec grupy `TOOLS_AGENTS` Code CLI.
9. `native/agents/orchestration/ports.ts` i `runner.ts`: punkt wpięcia wykonawcy węzłów `AgentWorkflow`.
10. `native/agents/orchestration/ports.ts`, `native/tasks/dispatch/ports.ts`: `AgentSnapshot.number` jako `number | string`.
11. `native/session/operator/usage.ts`: pole budżetu sesji w `UsageSource`; `native/agents/turn.ts`, `TurnTracker`: zużycie tokenów z pola `usage`.
12. `native/core/executor.ts`: ocena dopuszczenia przed `tool.run` w zadaniu w tle ze stanem „czeka na zgodę Operatora”; `PermissionRequest` z polami `work` i `command`.
13. `native/index.ts`: eksport `guardedEnv` albo wykazu obszarów stanu Operatora.
14. `native/files/write/common.ts`, `requireWrite`: polecenie i pierwotny `file_path` w prośbie; ujednolicenie próśb o zgodę dla poleceń o skutku innym niż `read` (`TaskCreate`, `AgentHandback submit`, `Report add`, `SessionCheckpoint`).
15. `native/sub-assist`: znacznik `operator: true` dla `SubpromAssist`, `SubcorAssist`, `SubverAssist` (po zmianie usunąć `OPERATOR_WINDOWS`); `native/prompt-query/tool.ts`: znacznik `operator: true` dla poleceń innych niż `count`.
16. `native/core/catalog.ts`, `ToolCatalog.catalog()`: pominięcie narzędzi Operatora; aktualizacja pomiaru w `native/core/README.md` i `native/docs/acceptance.md`; aktualizacja zdania o braku wbudowania w Code CLI.
17. `native/plugins/<plugin>/plugin.json`: pole `skills` jako napis albo generowanie `.danaco-plugin/plugin.json` w źródle.
18. `native/sub-assist/shared/loop.ts` 103: katalog plików sterujących jako opcja `loadInstructions`; `native/core`: znacznik zadań asystentów w `WorkRecord`; `native/media/ports.ts`: rodzaj `audio` w `ModelRequest.kind` do uzgodnienia.
19. `native/core/executor.ts`: powiadomienie o zakończeniu zadania wyciszonego zamiast odpytywania `works()`; `native/core`: pole `progress` w `StatusEvent`; `native/tasks`: podział na kolumny w `data` widoku tablicy; jednolity kształt alarmu i planu (`status`, `plan_id`).
20. `native/web/html.ts` 107, 249, 250: `Object.hasOwn(attrs, name)` i `Object.hasOwn(this.doc.meta, …)` (zmiana `main` w `src/tools/web/html.ts`).
21. `native/web/select.ts` 92: `Object.hasOwn(value, key)` (zmiana `main` w `src/tools/web/select.ts`).
22. Do sprawdzenia w źródle (zmiany `main` w dawnych portach o innej budowie): zamykanie deskryptora w `finally` i jednokrotne rozliczenie wyjścia procesu (`src/tools/cron/actions.ts`), kotwiczenie wzorca glob bez ukośnika (`src/tools/files/glob.ts`), nieujemna całkowita liczba wierszy `STDERR_KEEP_LINES` (`src/tools/lsp/client.ts`), `Object.hasOwn(LANGUAGES, …)` (`src/tools/lsp/operation.ts`), sprawdzenie par przesunięć kursora `Monitor` (`src/tools/shell/monitor.ts`).
23. Rejestracja prac `host-N` w rejestrze prac rdzenia: interfejs wykonawcy przyjmujący pracę zewnętrzną (wpis w `WorkList`, `WorkStop`, audyt, metryki).

## 10. Prace dla klienta okienkowego `apps/desktop`

Klient nie obsługuje dziś żadnego z poniższych elementów protokołu usługi (`src/service/operator.ts`, `src/service/protocol.ts`):

- trzy okna asystentów zasilane wierszami `operator_event` kanału `assistant` (pola `window`, `seq`), przyciski i przełączniki trybów żądaniem `operator_assistant`;
- panel kolejki, punktów kontrolnych, przestrzeni roboczej i ponownego wykonania tury żądaniem `operator_tool`;
- upuszczanie, wklejanie i przesyłanie plików żądaniami `operator_attach` i `operator_upload_chunk` z postępem z kanału `attach`;
- mikrofon i odtwarzanie przez `operator_voice_frame` i kanał `voice`;
- odczyt `operator_contract` przy starcie;
- wyniki wywołań i eskalacje z wierszy `tool_delivery`, w tym z `in_context: false` (zdarzenia tylko dla Operatora).

## 11. Ponowne przeniesienie po przebudowie narzędzi

1. Zatwierdzić zmiany w źródle `native/` na gałęzi `danacotools-integration`.
2. W worktree gałęzi: `source /etc/profile.d/51-danaco-cache.sh`, potem `bun scripts/tools-import.ts` (opcja `--source <katalog native>` albo zmienna `DANACO_TOOLS_IMPORT_SOURCE`). Skrypt przyjmuje nową rewizję źródła także po przepisaniu historii.
3. `bun scripts/tools-import.ts --check` — wynik „kopia zgodna z wykazem i ze źródłem”.
4. Przy zmianie zależności w `IMPORT.json`: `bun install --frozen-lockfile` po aktualizacji `bun.lock`.
5. `tsc -p tsconfig.json`, `bun test`, `bun test tests/e2e/native-session.test.ts`.
6. Nowe narzędzie Operatora bez znacznika `operator` dopisać do `OPERATOR_WINDOWS`; zmiana liczby narzędzi zmienia oczekiwania `tests/tools/registry.test.ts` przez `IMPORT.json`.
7. Rewizja `chore(tools): przenieś narzędzia natywne z rewizji źródła <rewizja>`.

## 12. Stan wobec katalogu `/danaco-nexus/danaco-projects/danaco-code`

`git -C /danaco-nexus/danaco-projects/danaco-code status --short` i `git diff --stat` w dniu odbioru: brak niezatwierdzonych zmian; `main` wskazuje `f3c6b0c0`, w całości zawartą w `danacotools-engine`.

Zalecana kolejność scalenia:

1. Zatwierdzić i przenieść bieżącą naprawę źródła (punkt 11), aby `--check` był zgodny w rewizji scalanej.
2. Przy nowych rewizjach `main`: `git merge --no-ff main` na `danacotools-engine`; pliki dawnych portów pozostają usunięte, a zmianę funkcjonalną dopisać do punktu 9.
3. Scalić `danacotools-engine` do `main` rewizją `--no-ff` z wierszami `Signed-off-by` i `Co-Authored-By` w jednym akapicie stopki, po zielonych kontrolach z punktu 3.
4. Gałęzie `danacotools-engine-<id>` i `danacotools-engine-integration` są w historii gałęzi i mogą zostać usunięte po scaleniu.

## 13. Decyzje Operatora

- D1. Jedna rodzina sterowania agentami: `AgentControl` obok `AgentStop` i `AgentResult` (rozłączne magazyny do czasu pozycji 7 i 10 punktu 9).
- D2. `Workflow` i `AgentWorkflow`: oba widoczne dla modelu.
- D3. `ScheduleWakeup` i `CronCreate` z terminem jednorazowym: oba widoczne.
- D4. Przywrócenie `ListAgents` i `TaskStop` jako aliasów nad narzędziami natywnymi.
- D5. Pominięcie narzędzi wyłącznie Operatora w rejestrze na podstawie stałej `OPERATOR_WINDOWS` (do potwierdzenia; `PromptQuery`, `MediaVoice`, `SessionAttach`, `SessionWorkspace` pozostają widoczne z poleceniami dla agenta).
- D6. Zależności programu `media`: zgoda na skrypty poinstalacyjne `sherpa-onnx-node` i `node-av-lgpl` (`trustedDependencies`).
- D7. Zdarzenia `timer` i `status` zaczynają turę agenta bezczynnego (żądanie do modelu co okres timera) albo wchodzą dopiero z następną turą.
- D8. Limit czasu oczekiwania trybu wydruku i trybu usługi na zadania w tle albo wykaz narzędzi nieprzedłużających sesji.
- D9. Wpis zmiennych `DANACO_ENGINE_DELIVERY_*` i `DANACO_TOOLS_*` do rejestru zmiennych serwera (zmiana liczby 643).
- D10. Wydawanie kolejki `PromptQuery` przy trwających zadaniach w tle (dziś wstrzymane do ich końca).
- D11. Prośba z `outside_scope=true`: odmowa bez pytania (stan obecny) albo pytanie twarde do Operatora.
- D12. Polecenie `/rewind`: przepięcie na `SessionRewind` albo usunięcie.
- D13. Tryb usługi: polecenie `/…` w wierszu `user` bez pól `isSynthetic` i `origin` traktowane jako wejście Operatora.
- D14. Blok dźwięku w typach żądania bramy Code CLI albo odczyt dźwięku wyłącznie przez transkrypcję.
- D15. Magazyn agentów przebudowy w katalogu sesji zamiast `BASE_DIR_TEMPLATE`.
- D16. Pluginy wbudowane niezależne od wyłącznika grupy `PLUGINS`; plugin użytkownika o nazwie pluginu wbudowanego trafia dziś do błędów jako powtórzona nazwa.
- D17. Przepisanie historii dla rewizji scalających bez stopki `Signed-off-by` (wskazanie gałęzi i zgoda); rewizja `17db75b8` ma `Signed-off-by` poza blokiem stopek.
