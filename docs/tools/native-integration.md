<!-- Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official -->
# Wbudowanie narzędzi natywnych w Danaco Code CLI

Dokument opisuje stan gałęzi `danacotools-engine` repozytorium `/danaco-nexus/danaco-projects/danaco-code` po etapie podstawy: rozstrzygnięcie kolizji z równoległą przebudową Code CLI, mechanizm przenoszenia narzędzi, skład rejestru oraz podział pracy sześciu agentów etapu „Połączenia”. Wszystkie ścieżki bez przedrostka repozytorium odnoszą się do katalogu `/danaco-nexus/danaco-projects/danaco-code` (w worktree agenta: do katalogu worktree). Liczby pochodzą z uruchomień wykonanych 19.11.2026 w worktree `/danaco-nexus/danaco-projects/danaco-code-worktrees/engine` (Bun 1.4.2, TypeScript 7.0.2).

Źródłem narzędzi jest katalog `/danaco-nexus/danaco-projects/danaco-code-mcp-worktrees/integration/native` (gałąź `danacotools-integration`). Do Code CLI trafia wpięta kopia `/danaco-nexus/danaco-projects/danaco-code/src/tools/native`, przenoszona poleceniem `bun scripts/tools-import.ts`. Plików kopii nie zmienia się w Code CLI; zmianę wykonuje się w źródle i przenosi ponownie.

## Stan wyjściowy i końcowy

| Pomiar | Stan wyjściowy (rewizja `9d4fafa4`) | Stan po etapie podstawy |
|---|---|---|
| `tsc -p tsconfig.json` | kod 0, 0 błędów | kod 0, 0 błędów |
| `bun test` | 7341 zaliczonych, 2 pominięte, 1 niezaliczony; 7344 testy w 402 plikach | 6612 zaliczonych, 2 pominięte, 1 niezaliczony; 6615 testów w 338 plikach |
| Test niezaliczony | `tests/hooks/work-mode/event-wiring.test.ts` („the assembled hook handler reproduces the original output and state for every step of the session scenario”) | ten sam test, bez zmian |

Różnica liczby testów wynika z usunięcia 85 plików testów dawnych portów i dodania 4 plików testów etapu podstawy (25 testów).

# Część pierwsza. Inwentarz i rozstrzygnięcie kolizji

## 1. Klasyfikacja katalogów i plików

Klasy: **dawny port** (zastąpiony kopią `native/`, usunięty), **moduł przebudowy** (dodany przez równoległą przebudowę w zakresie `7a7d3e50..9d4fafa4`, pozostaje bez zmian), **zaplecze** (plik dawnego portu, z którego korzysta moduł przebudowy albo jego test; pozostaje bez zmian do czasu przepięcia przez agenta `agents`, a jego narzędzia nie są rejestrowane).

### 1.1. Katalogi jednorodne

| Ścieżka | Klasa | Rozstrzygnięcie |
|---|---|---|
| `src/tools/files` (31 plików), `tests/tools/files` (11) | dawny port | usunięte; zastępuje program `files` i warstwa `safety` |
| `src/tools/shell` (22), `tests/tools/shell` (11) | dawny port | usunięte; zastępuje program `terminal` |
| `src/tools/git` (14), `tests/tools/git` (8) | dawny port | usunięte; zastępuje program `git` |
| `src/tools/lsp` (16), `tests/tools/lsp` (7) | dawny port | usunięte; zastępuje program `lsp` |
| `src/tools/web` (21), `tests/tools/web` (15) | dawny port | usunięte; zastępuje program `web` |
| `src/tools/cron` (14), `tests/tools/cron` (6) | dawny port | usunięte; zastępuje program `cron` |
| `src/tools/session` (17), `tests/tools/session` (8) | dawny port | usunięte; zastępuje program `session` |
| `src/tools/vm` (17), `tests/tools/vm` (9) | dawny port | usunięte; zastępuje program `vm` |
| `src/tools/core` (12), `tests/tools/core` (11) | dawny port | usunięte 11 plików kodu i 10 plików testów; pozostaje `src/tools/core/settings.ts` z testem (zaplecze: importuje go moduł przebudowy `src/programs/limits.ts`, pola `OUTPUT_TOKENS` i `CHARS_PER_TOKEN`) |
| `src/tools/schedule` (2), `tests/tools/schedule` (1) | moduł przebudowy | pozostaje |
| `src/tools/workflow` (5), `tests/tools/workflow` (4) | moduł przebudowy | pozostaje |
| `docs/tools/{core,cron,files,git,lsp,session,shell,vm,web}.md` | dokument dawnego portu | usunięte (9 plików) |

Razem usunięto 163 pliki kodu, 85 plików testów i 9 dokumentów.

### 1.2. Pliki najwyższego poziomu

| Plik | Klasa | Rozstrzygnięcie |
|---|---|---|
| `src/tools/tool.ts` | kontrakt Code CLI (zmieniony przez przebudowę: `Object.hasOwn`, `unregister`) | bez zmian; narzędzia natywne wchodzą przez adapter |
| `src/tools/permission-adapter.ts` | moduł przebudowy sektora uprawnień | bez zmian; funkcja zgody z kontekstu wywołania trafia do `createNative` |
| `src/tools/registry.ts` | skład rejestru | zmieniony: narzędzia natywne przez adapter oraz pozostające narzędzia Code CLI |
| `src/tools/index.ts` | eksport | bez zmian |
| `tests/tools/registry.test.ts` | test składu | przepisany (punkt 7 zadania) |
| `tests/tools/tool.test.ts`, `tests/tools/permission-adapter.test.ts` | testy kontraktu i adaptera zgody | bez zmian |

### 1.3. Katalog mieszany `src/tools/agents`

| Plik | Klasa | Uzasadnienie |
|---|---|---|
| `accounting.ts`, `agent-tool.ts`, `control.ts`, `fork.ts`, `handback.ts`, `launcher.ts`, `limits.ts`, `send-message.ts`, `sync-run.ts`, `team-tools.ts` | moduł przebudowy | dodane rewizją `1e27adf1`; narzędzia `Agent`, `AgentControl`, `SubagentHandback`, `SendMessage`, `TeamCreate`, `TeamTeardown`, `TeamStatus` |
| `common.ts`, `config.ts`, `store.ts` | zaplecze | importowane przez `agent-tool.ts`, `control.ts`, `handback.ts`, `launcher.ts`, `send-message.ts`, `team-tools.ts` |
| `runner.ts` | zaplecze | `control.ts` importuje `launchRunner`, `stopAgent`, `terminateRunner` |
| `start.ts`, `result.ts`, `stop.ts` | zaplecze | `launcher.ts` importuje `launch`, `normalizeScope`, `runResult`, `stopRecord`; `src/tools/bindings/agents/listing.ts` importuje `runResultTool` i `followToEnd`; przebudowa dodała eksport `launch` |
| `describe.ts`, `views.ts` | zaplecze | importowane przez `result.ts`, `start.ts`, `stop.ts` |
| `index.ts` | moduł przebudowy | wyłącznie `extraAgentsTools` i eksporty typów |

Definicje dawnej rodziny (`AgentStart`, `AgentResult`, `AgentSend`, `AgentStop`, `AgentList`), ich złożenia (`AGENTS_TOOLS`, `agentsTools`, `agentsToolsFromEnv`, `registerAgents`) oraz pliki `list.ts` i `send.ts` są usunięte: te nazwy należą do narzędzi natywnych. Funkcje wykonania `runStart`, `runStop` i `runResultTool` zostają jako zaplecze; `runStart` i `runStop` wywołują już tylko testy `tests/tools/agents/tools.test.ts` i `environment.test.ts`. Testy: moduły przebudowy — `agent-tool`, `fork`, `handback`, `launcher`, `limits`, `send-message`, `sync-run`, `team-tools`; zaplecze — `describe`, `environment`, `store`, `tools`, `helpers.ts`.

### 1.4. Katalog mieszany `src/tools/tasks`

| Plik | Klasa | Uzasadnienie |
|---|---|---|
| `agent-link.ts`, `schedule-link.ts`, `stop.ts` | moduł przebudowy | dodane rewizją `1e27adf1`; `stop.ts` definiuje `TaskStop` |
| `board.ts`, `common.ts`, `cursors.ts`, `filters.ts`, `graph.ts`, `mirror.ts`, `mutations.ts`, `render.ts`, `settings.ts`, `store.ts`, `validation.ts`, `view-model.ts` | zaplecze | domknięcie importów `stop.ts` i `agent-link.ts` |
| `create.ts`, `get.ts`, `list.ts`, `update.ts`, `index.ts` | dawny port, pozostawiony | test przebudowy `tests/tools/tasks/stop.test.ts` tworzy zadania narzędziem `TaskCreate` przez `tests/tools/tasks/support.ts` i `registerTasks` |

Definicje `TaskCreate`, `TaskGet`, `TaskList`, `TaskUpdate` dawnego portu nie są rejestrowane. Wszystkie testy katalogu pozostają.

### 1.5. Skutek dla porządku

W `src/tools/agents` i `src/tools/tasks` pozostaje kod dawnych portów, którego nie da się usunąć bez przepisania modułów przebudowy i ich testów. Usuwa go agent `agents` po przepięciu uruchamiania agentów i zadań na narzędzia natywne (część druga, punkt 6).

## 2. Zmiany funkcjonalne wniesione przez przebudowę do dawnych portów

Porównanie `git diff 7a7d3e50..9d4fafa4 -- src/tools` po odrzuceniu komentarzy wykazało zmiany kodu w 40 plikach. Pozostałe różnice to komentarze, nazwy stałych i układ. Kolumna „Wersja natywna” podaje wynik sprawdzenia w źródle.

| Dawny port | Zmiana przebudowy | Wersja natywna |
|---|---|---|
| `tool.ts` | pole nieznane rozpoznawane przez `Object.hasOwn` zamiast `in` | **brak**: `native/core/contract.ts`, wiersz 476, używa `in`; sprawdzone uruchomieniem: `validateInput` przepuszcza pola `constructor` i `toString` (zmiana w źródle nr 1) |
| `web/html.ts` | encja HTML odczytywana przez `Object.hasOwn` | **brak**: `native/web/html.ts`, wiersz 93; sprawdzone uruchomieniem: `decodeEntities("&constructor;")` zwraca tekst funkcji (nr 2) |
| `web/render.ts` | znacznik BOM rozróżnia `utf-16le` i `utf-16be` | **brak**: `native/web/render.ts`, wiersz 99, zwraca `utf-16` dla obu znaczników (nr 3) |
| `shell/guard.ts` | ścieżka poza katalogiem rozpoznawana jako `..` albo `..` z separatorem, a nie każdym przedrostkiem `..` | **brak w czterech miejscach**: `native/git/runner.ts` 250, `native/lsp/workbench.ts` 256 i 398, `native/verify/analysis.ts` 60, `native/agents/review/merge.ts` 35 używają `startsWith("..")`; `native/core/session.ts` 70 ma postać poprawną (nr 4) |
| `files/json-ops.ts` | krok ścieżki JSON sprawdzany przez `Object.hasOwn` | **brak**: `native/files/media.ts`, wiersz 247, używa `step in value` (nr 5) |
| `session/taskfiles.ts` | data przyjmowana tylko wtedy, gdy po rozbiorze daje te same człony | **brak**: `native/session/common.ts` 64 i `native/tasks/render.ts` 40 używają `Date.parse`; sprawdzone uruchomieniem: `2026-02-31T00:00:00Z` jest przyjmowane jako 3 marca (nr 6) |
| `files/stat.ts` | mapa `known` czytana przez `Object.hasOwn` | jest: `native/files/common.ts`, funkcja `textOf`, przyjmuje wyłącznie niepusty napis |
| `files/ops.ts`, `files/write.ts` | znak BOM rozpoznawany kodem `0xfeff` | jest: `native/files/write/common.ts`, stała `BYTE_ORDER_MARK` |
| `shell/session.ts` | brak wyjątku przy zamkniętym wejściu procesu (`stdin.on("error")`) | jest: `native/core/service.ts`, wiersz 121 |
| `tasks/render.ts`, `tasks/validation.ts`, `tasks/store.ts`, `tasks/common.ts` | opis zmiany pól listowych, typ `parent_id`, blok `finally` | pliki pozostają jako zaplecze; program natywny `tasks` ma własny `changeText(key, pair)` i schemat `parent_id` z wzorcem |
| `agents/start.ts`, `agents/index.ts` | eksport `launch`, funkcja `extraAgentsTools` | pliki pozostają |
| `files/edit-plan.ts`, `files/edit-diagnose.ts`, `files/glob.ts`, `files/state.ts`, `files/write-io.ts`, `core/cache.ts`, `core/preview.ts`, `cron/locks.ts`, `shell/files.ts`, `shell/monitor.ts`, `shell/runner.ts`, `shell/manager.ts`, `shell/jobs.ts`, `shell/session.ts` (rozbiór wiersza `done`) | granice liczników, sprzątanie plików tymczasowych, zamykanie deskryptorów w `finally`, łańcuch blokad | nie dotyczy: wersja natywna ma inną budowę (plany zmian `native/files/write`, kolejki `FILE_QUEUES`, wykonawca i `native/core/process.ts`); odpowiednika jeden do jednego nie ma, a wady nie stwierdzono w kontroli wyrywkowej |
| `files/guard.ts`, `core/environment.ts`, `core/mask.ts`, `web/url.ts`, `web/protocol.ts`, `files/media.ts`, `vm/operations.ts` i pozostałe | przeniesienie wzorców sekretów do rdzenia, zmiany nazw stałych, porządki | bez skutku funkcjonalnego |
| `registry.ts`, `permission-adapter.ts` | bramka przed uruchomieniem narzędzi odczytu i MCP (`needsGateBeforeRun`), dane decyzji dla hosta, funkcje zgody sesji i podagenta | zachowane w Code CLI; obowiązują także narzędzia natywne (punkt 5) |

### Zmiany do wykonania w źródle `native/`

1. `native/core/contract.ts`, funkcja `checkObject`: `Object.hasOwn(schema.properties, name)` zamiast `name in schema.properties`.
2. `native/web/html.ts`, funkcja `decodeEntities`: odczyt `ENTITIES[body]` poprzedzony `Object.hasOwn(ENTITIES, body)`.
3. `native/web/render.ts`, funkcja `markedCharset`: `utf-16le` dla `FF FE`, `utf-16be` dla `FE FF`.
4. `native/git/runner.ts` 250, `native/lsp/workbench.ts` 256 i 398, `native/verify/analysis.ts` 60, `native/agents/review/merge.ts` 35: warunek `relative === ".." || relative.startsWith(".." + sep)`.
5. `native/files/media.ts` 247: `Object.hasOwn(value, step)` zamiast `step in value`.
6. `native/session/common.ts` 64 i `native/tasks/render.ts` 40: odrzucenie daty, której człony po `Date.parse` różnią się od wpisanych.
7. `native/core/README.md` i `native/README.md`: zdanie „Narzędzia nie są jeszcze wbudowane w Danaco Code CLI” oraz ścieżka kontraktu wymagają aktualizacji po wbudowaniu.

## 3. Nakładanie się funkcji i skład rejestru

Rejestr Code CLI po etapie integracji: **135 narzędzi** = 126 natywnych oferowanych modelowi (130 przeniesionych bez 4 narzędzi wyłącznie Operatora) + 9 pozostających narzędzi przebudowy. Aliasy dawnych portów `ListAgents` i `TaskStop` zostały usunięte razem z portem zadań `src/tools/tasks`. Do tego dochodzą narzędzia dokładane przez Code CLI przy starcie sesji (`Skill`, `ListSkills`, `SearchSkills`, `SuggestSkills`, `ProposeSkills`, `ListPlugins`, `SearchPlugins`, `SuggestPluginInstall`, `InstallPlugin`, `PublishPlugin`, `SearchMcpRegistry`, `ListConnectors`, `SuggestConnectors`, `RefreshMcpTools`, `ListMcpResources`, `ReadMcpResource`, `ReadMcpResourceDir` i narzędzia serwerów MCP `mcp__…`), które nie mają odpowiednika natywnego. `WaitForMcpServers` nie jest rejestrowane (stała `WAITING_TOOLS` w `src/engine/engine.ts`): jego jedynym działaniem jest oczekiwanie, wykluczone przez wymaganie 1. Wykaz nierejestrowanych narzędzi natywnych: stała `NATIVE_WITHHELD` w `src/tools/bridge/tools.ts`.

| Prymityw albo narzędzie Code CLI | Narzędzie natywne o zbliżonej funkcji | Rozstrzygnięcie | Połączenie (agent `agents`, o ile nie wskazano inaczej) |
|---|---|---|---|
| `Agent` (podagent: tryb synchroniczny i w tle, fork, izolacja) | `AgentStart` (agent w tle jako osobny proces, role, zakres zapisu, budżet) | oba widoczne: `Agent` jest prymitywem pętli, `AgentStart` dodaje zakres zapisu, raport tury i rozliczenie | program `agents` ma uruchamiać proces przez moduł `src/agents` (interfejs `agents` w `services`), a nie własną drogą zewnętrzną; dzieci `Agent` uruchomione w tle mają trafiać do magazynu natywnego |
| `AgentControl` (czasowniki `logs`, `attach`, `stop`, `kill`, `respawn`, `rm` na wielu celach) | `AgentStop`, `AgentResult` | oba widoczne: `AgentControl` steruje dziećmi `Agent`, narzędzia natywne agentami `AgentStart` | po wspólnym magazynie jedna para; do decyzji Operatora (D1) |
| `ListAgents` (alias dawnego `AgentList`, usunięty) | `AgentList` | widoczne `AgentList` | wynik `AgentList` obejmuje dzieci `Agent` i członków zespołu (`sub-N`), a `AgentResult` z numerem `sub-N` czyta magazyn Code CLI (`src/tools/bindings/agents/listing.ts`) |
| `SubagentHandback` (zwrot pracy dziecka `Agent`) | `AgentHandback` (wynik JSON sprawdzany schematem) | oba widoczne; funkcje różne | — |
| `SendMessage` (wiadomości w każdym kierunku, rozgłoszenie, adres sesji), `TeamCreate`, `TeamTeardown`, `TeamStatus` | `AgentSend` (wiadomość do agenta w tle, wznowienie, przerwanie kroku) | oba widoczne; zespół jest prymitywem, `AgentSend` dodaje wznowienie z kontekstem | `AgentSend` do członka zespołu przez skrzynkę `src/agents/inbox.ts` |
| `Workflow` (skrypty `fanout`, `pipeline`, `critique`; pula slotów, budżet, dziennik) | `AgentWorkflow` (wachlarz, potok, panel sędziów z kworum; plan, wznowienie, zatrzymanie) | oba widoczne; `AgentWorkflow` dodaje panel sędziów, plan bez uruchamiania i jedno rozliczenie | węzły `AgentWorkflow` wykonywane przez `src/workflow`; do decyzji Operatora (D2) |
| `ScheduleWakeup` (wybudzenie sesji po czasie albo zdarzeniu) | `CronCreate`, `CronList`, `CronDelete` (zadania terminowe sesji, polecenia i przypomnienia) | oba widoczne; wybudzenie jest prymitywem pętli, `Cron*` dodaje polecenia powłoki i wyrażenia cron | przypomnienie jednorazowe pokrywa się; do decyzji Operatora (D3) |
| `TaskStop` (dawny port zadań, usunięty) | `TaskUpdate` (status, pola, usuwanie w dwóch krokach) | status `cancelled` ustawia `TaskUpdate` | — |
| brak | `TaskCreate`, `TaskGet`, `TaskList`, `TaskDispatch` | natywne widoczne | `TaskDispatch` korzysta z interfejsu `agents` |
| `Skill`, `ListSkills`, `SearchSkills`, `SuggestSkills`, `ProposeSkills` | wykaz startowy i definicje na żądanie rdzenia (`executor.catalog`, `load`, `describe`), bez własnego narzędzia modelu | katalog skilli Code CLI pozostaje; skill narzędzia natywnego dociąga zdarzenie `definition`, a nie narzędzie `Skill` | agent `catalog`: skille narzędzi natywnych nie wchodzą do opisu narzędzia `Skill` |
| `ListPlugins`, `SearchPlugins`, `SuggestPluginInstall`, `InstallPlugin`, `PublishPlugin` | brak | pozostają; pluginy natywne są w nich widoczne po podłączeniu kontenera (punkt 4) | agent `catalog` |
| narzędzia MCP (`SearchMcpRegistry` … `ReadMcpResourceDir`) | `SearchPrograms`, `ProgramsCatalog`, `ProgramsDescribe`, `ProgramsRun`, `Programs*` (katalog programów serwera) | oba widoczne; funkcje różne | — |
| tryb planu (`src/plan`, bez narzędzia modelu) | brak | prymityw pozostaje | — |
| brak | `Work`, `Monitor` | natywne widoczne; odczyt stanu zadań `work-N` bez oczekiwania | — |

Kolizji nazw nie ma: test `tests/tools/registry.test.ts` sprawdza równość zbioru nazw rejestru z wykazem `IMPORT.json` powiększonym o 9 nazw pozostających. Nazwy bliskie znaczeniowo, które pozostają razem: `SubagentHandback` i `AgentHandback`, `SendMessage` i `AgentSend`, `Workflow` i `AgentWorkflow`.

### Do decyzji Operatora

- D1. Jedna rodzina sterowania agentami: po wspólnym magazynie `AgentControl` powiela `AgentStop` i odczyt dziennika z `AgentResult`.
- D2. `Workflow` i `AgentWorkflow`: dwa narzędzia orkiestracji wielu agentów; zasada 3 pozostawia prymityw, a narzędzie natywne ma funkcje dodatkowe.
- D3. `ScheduleWakeup` i `CronCreate` z terminem jednorazowym.
- D4. `ListAgents` i `TaskStop` usunięte razem z dawnymi portami; przywrócenie jako aliasów nad narzędziami natywnymi wymaga decyzji Operatora.
- D5. Narzędzia dla Operatora (`PromptQuery`, `SubpromAssist`, `SubcorAssist`, `SubverAssist`, `SessionRewind`, `MediaVoice`, `SessionAttach`) są w rejestrze i w wykazie modelu; wywołanie modelu kończy się `ERR operator_required` (test). Do decyzji: czy model ma je widzieć w wykazie.
- D6. Instalacja zależności programu `media`: `bun install` zablokował 2 skrypty poinstalacyjne; biblioteki natywne `sherpa-onnx-node` i `node-av-lgpl` wymagają wpisu `trustedDependencies` albo ręcznego przygotowania.

### Narzędzia Code CLI działające pierwszoplanowo albo pozwalające czekać (wymagania 1–2)

Każde pozostające narzędzie Code CLI wykonuje się w turze: pętla czeka na `run`. Operacje krótkie nie wstrzymują modelu zauważalnie; poniższe wstrzymują go do końca pracy i wymagają decyzji albo przebudowy po stronie równoległej orkiestracji (zgłoszenie, bez zmian w kodzie):

| Narzędzie | Zachowanie |
|---|---|
| `Agent` w trybie synchronicznym (`run_in_background: false`; domyślnie tło, zmienna `SYNC_DEFAULT`) | `runSynchronous` czeka na koniec dziecka |
| `Workflow` | `runWorkflow` czeka na `execute` także przy `background: true` |
| `WaitForMcpServers` | czeka na ustalenie połączeń MCP |
| `Skill`, narzędzia MCP `mcp__…` | wynik w turze; narzędzia MCP mogą trwać dowolnie długo |

## 4. Mechanizm pluginów i skilli Code CLI

| Element | Stan w Code CLI |
|---|---|
| Manifest | `src/plugins/manifest.ts`: plik `.danaco-plugin/plugin.json`, potem `.claude-plugin/plugin.json`, na końcu `plugin.json` w katalogu pluginu; pola `name` (wymagane), `version`, `description`, `displayName`, `author`, `keywords`, `mcpServers` oraz ścieżki `commands`, `agents`, `hooks`, `skills` jako napisy |
| Wykrywanie | `src/plugins/discovery.ts`: katalogi pluginów (`DANACO_PLUGINS_DIRS`, pochodzenie `dir`, zawsze włączone) i kontenery (`DANACO_PLUGINS_CACHE_DIR`, `DANACO_PLUGINS_MARKETPLACES`, pochodzenie `container`, włączane listą `DANACO_PLUGINS_ENABLED`) |
| Ładowanie | `src/plugins/loader.ts`: `loadPlugins`, `createPluginHost`; składniki `skillDirs`, `hookSpecs`, `commandFiles`, `agentFiles`, `mcpServers`; plugin wadliwy trafia do `failures` |
| Skille | `src/skills/discovery.ts` i `loader.ts`: katalog projektu, użytkownika, `DANACO_SKILLS_DIRS`, katalogi z pluginów; `SKILL.md` z nagłówkiem; narzędzie `Skill` wymienia w opisie wszystkie skille widoczne dla modelu |
| Nadawanie | `src/skills/granting.ts`: `allowed-tools` przeliczane na zezwolenia; nadanie przez bramkę nie jest wpięte (stan `partial` w `docs/skills.md`) |

Załadowanie pluginów natywnych (zasada 4): manifest źródłowy `native/plugins/<plugin>/plugin.json` ma pole `skills` jako tablicę i mechanizm Code CLI go odrzuca, dlatego skrypt przenoszenia generuje dla każdego z 19 pluginów plik `src/tools/native/plugins/<plugin>/.danaco-plugin/plugin.json` (`name`, `version`, `description`, `displayName`, `author`, `keywords` z nazwami narzędzi, `skills: "tools"`). Katalog `src/tools/native/plugins` jest kontenerem (stała `NATIVE_PLUGINS_DIRECTORY` w `src/tools/bridge/tools.ts`). Test `tests/tools/bridge/contract.test.ts` potwierdza: `loadPlugins` ładuje 19 pluginów bez błędów, każdy z jednym katalogiem skilla na narzędzie (razem 130), a bez listy włączonych nie ładuje żadnego.

Kontener jest podłączony przez agenta `catalog` w mechanizmie wykrywania (`src/plugins/discovery.ts`: `buildSources` dodaje `builtinDirs`, pochodzenie `builtin` jest włączone bez listy `DANACO_PLUGINS_ENABLED`), bez zmiany w `src/engine/engine.ts`. Rozstrzygnięcia obu zastrzeżeń etapu podstawy:

1. Skill narzędzia natywnego niesie pole `tool` (z `metadata.tool` nagłówka) i nie wchodzi do opisu narzędzia `Skill`; treść dociąga zdarzenie `definition` rdzenia, a skill pozostaje wywoływalny po nazwie i widoczny w `ListSkills` jednym wierszem.
2. Usterka przebudowy jest usunięta w `src/skills/loader.ts`: katalog z własnym plikiem `SKILL.md` jest ładowany jako jeden skill, więc katalogi `components.skillDirs` pluginów działają bez zmiany w `src/engine/engine.ts`.

Wykaz startowy, sposób wywołania narzędzia przed załadowaniem schematu, koszt rozwiązania, pomiar i wywołanie w `src/engine/engine.ts` są opisane w `/danaco-nexus/danaco-projects/danaco-code/docs/tools/native-catalog.md`. Narzędzia sterowane wyłącznie przez Operatora (`SessionRewind`, `SubpromAssist`, `SubcorAssist`, `SubverAssist`) nie są rejestrowane w rejestrze Code CLI, więc rejestr ma 135 narzędzi (126 natywnych i 9 pozostających).

## 5. Sektor uprawnień: punkt wpięcia

| Miejsce | Działanie |
|---|---|
| `src/tools/registry.ts`, `runBuiltinTool` | narzędzie o skutku `read` oraz narzędzie MCP przechodzi przez `context.permission` przed `run` (`needsGateBeforeRun`); dotyczy także narzędzi natywnych, bo adapter zachowuje `sideEffects` |
| `src/tools/bridge/session.ts`, `openSession` | `createNative({ permission })` dostaje funkcję zgody z kontekstu pierwszego wywołania w sesji; kształty `PermissionRequest` i `PermissionDecision` rdzenia natywnego i Code CLI są zgodne polami |
| `src/tools/bindings/permissions.ts` | opcje `permission`, `permissionPreview`, `secrets` zgłasza agent `permissions`; opcja `permission` z połączenia zastępuje funkcję z kontekstu |
| `src/tools/permission-adapter.ts` | `permissionFromRuntime` (tryb i reguły sesji), `permissionForSubagent` (pytanie przekazywane sesji nadrzędnej), `mapRequest` (pole `command` wejścia jako polecenie, `target` jako treść) |

Do wykonania przez agenta `permissions`: odmowa prośbom z `outside_scope=true`, zgoda uruchomień terminowych, podgląd decyzji bez pytania Operatora (`permissionPreview` z `evaluate` bramki), strażnica sekretów, ustalenie, czy bramka przed uruchomieniem nie dubluje prośby zgłaszanej przez samo narzędzie odczytu.

# Część druga. Mapa połączeń

## 6. Jak Code CLI definiuje, rejestruje, udostępnia i wykonuje narzędzia

| Krok | Moduł | Stan po etapie podstawy |
|---|---|---|
| Definicja | `src/tools/tool.ts`: `ToolDefinition` (`name`, `description`, `inputSchema`, `sideEffects`, `run(input, context)`), `ToolResult` (`view`, `data`, `text`, `isError`), `ToolContext` (`config`, `env`, `clock`, `signal`, `cwd`, `session`, `emit(view)`, `permission`) | bez zmian |
| Adapter kontraktu | `src/tools/bridge/contract.ts`: `adaptNativeTool` (definicja natywna → definicja Code CLI z opisem krótkim i schematem otwartym), `receiptResult` (potwierdzenie `work-N` → `ToolResult` z widokiem), `toDelivered` (zdarzenie doręczenia → tekst dla kontekstu i `ViewModel`; widok własny narzędzia przechodzi bez zmian, gdy ma kształt `ViewModel`) | nowy |
| Sesja narzędzi | `src/tools/bridge/session.ts`: `NativeSessions.for(context)` tworzy `createNative` przy pierwszym wywołaniu, z `DANACO_SESSION` równym katalogowi sesji Code CLI i `origin` równym identyfikatorowi sesji; kanał doręczeń wysyła widok przez `emit(view)` i odkłada zdarzenie do kolejki `drain()`; zdarzenia zadań Operatora i okien asystentów nie wchodzą do kolejki agenta | nowy |
| Rejestr | `src/tools/registry.ts`: `createBuiltinRegistry(env, sessions)` = `nativeToolDefinitions` + `remainingToolDefinitions`; `src/tools/bridge/tools.ts` trzyma wykazy nierejestrowanych | zmieniony |
| Dokładanie przy starcie | `src/engine/engine.ts`: skille (`skillTool`, `catalogTools`), pluginy (`pluginModelTools`), MCP (`connectPrograms`, `registryTools`), tryb usługi (`src/service/sdk-mcp-tools.ts`) | bez zmian |
| Udostępnienie modelowi | `src/engine/engine.ts`: `withStartCatalog` dokłada wykaz startowy do konfiguracji systemowej, `catalogWire(wireTools(registry), toolCatalog)` buduje pole `tools` | narzędzie natywne ma w polu `tools` odesłanie „Wykaz narzędzi wbudowanych, plugin …” i schemat `{"type":"object"}`, opis krótki jest w wykazie startowym; pierwsze żądanie sesji z ustawieniami domyślnymi ma 149 definicji (126 natywnych i 23 pozostałe), 29 315 znaków JSON; `wireTools` usuwa parametry trybu pierwszoplanowego `Agent.run_in_background` i `Workflow.background` |
| Wykonanie | `src/engine/loop.ts`, `runTools` → `execute` → `toolExecutor` | narzędzie natywne wraca od razu z `work-N` (`Executor.submit`); każde inne narzędzie rejestru (MCP, skille, pluginy, `Agent`, `Workflow`, zespół) wraca od razu z `host-N` i wykonuje się w tle w `src/engine/host-work.ts`, a wynik (do `DANACO_TOOLS_CORE_RESULT_LIMIT`, domyślnie 1000 znaków, pełny w `<katalog sesji>/host-results/host-N.txt`), timer i stan przychodzą zdarzeniami `result`, `timer` i `status` przez `NativeLink.deliver`; koniec agenta narzędzia `Agent` przychodzi zdarzeniem `result` o identyfikatorze `sub-N` |
| Wynik w rozmowie | `src/engine/loop.ts`, `injectDeliveries`: przed każdym żądaniem do modelu treści zdarzeń z `LoopOptions.deliveries()` dołączają do ostatniej wiadomości użytkownika; `src/engine/engine.ts` podaje `nativeSessions.get(session.dir)?.drain()` | wykonane przez agenta `loop`: zdarzenia łączy `DeliveryInbox` (`src/engine/deliveries.ts`), a tury ze zdarzeń prowadzi `TurnDriver` (`src/engine/turns.ts`); opis w `/danaco-nexus/danaco-projects/danaco-code/docs/tools/native-loop.md` |
| Uprawnienia | `src/permissions/gate.ts` (`evaluate`), `context.ts`, `src/tools/permission-adapter.ts` | punkt 5 |
| Hooki | `src/hooks/engine-hooks.ts`: `wrapExecute` (zdarzenia `PreToolUse`, `PostToolUse`), `prompt`, `run("Stop")`, `variables()` z `DANACO_SESSION` | hooki widzą wywołanie i potwierdzenie `work-N` albo `host-N`; wynik z tła widzą `PostToolUse` i `PostToolUseFailure` przez `hooks.delivered` przy doręczeniu |
| Widok | `src/view` (`ViewModel`, `viewModel`, `markdown`), `emit(view)` z `EngineOptions` | zdarzenia doręczeń mają widok ze źródłem `native` |

Ścieżka sprawdzona testem `tests/tools/bridge/end-to-end.test.ts`: pętla `runLoop` wywołuje `Stat`, dostaje `work-1`, zdarzenie `definition` (pierwsze wywołanie w sesji) i zdarzenie `result` wchodzą do historii rozmowy przed następnym żądaniem, pełny wynik leży w `<katalog sesji>/native/results/work-1.txt`.

## 7. Podział ścieżek etapu „Połączenia”

Każdy agent rejestruje swoje połączenia w jednym pliku `src/tools/bindings/<agent>.ts`, eksportując stałą `<agent>Binding: NativeBinding` z funkcjami `services(context)` (interfejsy dla `context.service` narzędzi) i `options(context)` (opcje `createNative`: `permission`, `permissionPreview`, `secrets`, `turnSignal`, `definitions`, `plugins`). Składa je `composeBindings` w `src/tools/bindings/index.ts`; powtórzenie interfejsu albo opcji w dwóch połączeniach jest błędem złożenia, więc scalenia nie kolidują, a konflikt funkcji wychodzi w teście.

| Agent | Plik połączeń | Ścieżki wyłączne | Zakres |
|---|---|---|---|
| `loop` | `src/tools/bindings/loop.ts` | `src/engine/loop.ts`, `src/engine/engine.ts` (wykonanie, doręczenia, zamknięcie), `src/launcher/boot.ts`, `src/service/runner.ts` (tury), `tests/engine`, `tests/tools/bridge/end-to-end.test.ts` | wybudzenie pętli zdarzeniem doręczenia po zakończonej turze, zdarzenia `timer` i `status`, limit 1000 znaków, `turnSignal`, `conversation`, `native.promptRelease.turnEnded`, `executor.compacted` po kompaktacji, `nativeSessions.shutdown` |
| `catalog` | `src/tools/bindings/catalog.ts` | `src/tools/bridge/tools.ts` (prezentacja wykazu), `src/core/prompt-assembly.ts`, `src/plugins`, `src/skills`, `src/programs` w zakresie pluginów natywnych, `scripts/tools-import.ts` (manifesty), `tests/plugins`, `tests/skills` | wykaz startowy z `executor.catalog()` w konfiguracji systemowej, definicje na żądanie, kontener pluginów natywnych, skille poza opisem `Skill`, zasoby i podgląd `ProgramsRun` |
| `permissions` | `src/tools/bindings/permissions.ts` | `src/tools/permission-adapter.ts`, `src/permissions`, `tests/permissions`, `tests/tools/permission-adapter.test.ts` | punkt 5; `DANACO_TOOLS_FILES_WRITE_SCOPE`, `DANACO_WRITE_SCOPE` |
| `operator` | `src/tools/bindings/operator.ts` | `src/commands`, `src/launcher/slash.ts`, `src/service` w zakresie okien i poleceń Operatora, `src/cli.ts` (wejście Operatora) | `native.operator` wyłącznie z atestowanego kanału, `native.assistants`, `sub_assist_*`, `attach_source`, `attach_window`, `media_voice_client`, `media_voice_agent`, `media_model`, przełączniki trybów, `SessionRewind` |
| `agents` | `src/tools/bindings/agents.ts` | `src/agents`, `src/workflow`, `src/plan`, `src/tools/agents`, `src/tools/tasks`, `src/tools/schedule`, `src/tools/workflow`, odpowiadające katalogi `tests` | tabela z punktu 3; usunięcie zaplecza dawnych portów; `agent_debug_model`; program agenta w tle (flagi, `DANACO_SUBAGENT_NUMBER`, wspólny `DANACO_SESSION`, wejście strumieniowe) |
| `view` | `src/tools/bindings/view.ts` | `src/tools/bridge/contract.ts` (widoki), `src/view`, `src/core/cost-ledger.ts`, `src/core/event-bus.ts`, `src/core/journal.ts`, `src/core/session-kernel.ts`, `src/memory`, `src/cache` | widoki zdarzeń według rodzaju, `usage` z księgi kosztów, `hooks`, `vm_client`, zdarzenia narzędzi na szynie i w dzienniku sesji |

Pliki wspólne, zmieniane tylko przez wskazanego agenta: `src/tools/bindings/index.ts` i `src/tools/bridge/session.ts` — agent `loop`; `src/tools/registry.ts` i `src/tools/bridge/tools.ts` — agent `catalog` (wykazy `NATIVE_WITHHELD` i `REMAINING_WITHHELD` zmienia agent `agents` jednym wierszem na narzędzie); `src/engine/engine.ts` — agent `loop`, a pozostali zgłaszają zmianę z miejscem i treścią; `package.json` i `bun.lock` — wyłącznie skrypt przenoszenia i `bun install`. Katalog `src/tools/native` zmienia wyłącznie skrypt.

## 8. Interfejsy wymagane przez `createNative` i programy

| Interfejs albo połączenie | Odbiorca po stronie narzędzi | Moduł Code CLI, który go dostarczy | Agent | Stan |
|---|---|---|---|---|
| `createNative({ env, cwd, channel, origin })` na sesję | `native/index.ts` | `src/tools/bridge/session.ts` | `loop` | wykonane |
| `native.submit` z pętli | `native/core/executor.ts` | `src/tools/bridge/tools.ts`, `src/tools/registry.ts` | `loop` | wykonane |
| Kanał doręczeń: `result`, `timer`, `status`, `notice`, `operator`, `definition` w kontekście agenta | `native/core/delivery.ts` | `src/tools/bridge/session.ts`, `src/engine/loop.ts` | `loop` | wykonane: w trwającej turze jeden blok przed najbliższym żądaniem, po turze zdarzenie zaczyna kolejną turę (`Engine.wake`, `resume`, `settle`) |
| `native.shutdown(powód)` | `native/index.ts` | `src/launcher/boot.ts` (zamknięcie), `src/service/runner.ts` | `loop` | wykonane: `Engine.close(powód)`; tryb usługi czeka na rozliczenie, `BootedSession.shutdown()` w terminalu wymaga wywołania z oczekiwaniem w `src/cli.ts` (agent `operator`) |
| `turnSignal` (`onTurnEnd`) | `native/session/checkpoint` | `src/tools/bindings/loop.ts`, sygnał `turn_end` z `src/engine/signals.ts` | `loop` | wykonane dla sesji prowadzonej przez pętlę agenta |
| `native.promptRelease.turnEnded` | `native/prompt-query` | `src/engine/native-link.ts` po hooku `Stop` | `loop` | wykonane: `final_report` tylko bez zadań w tle i bez zdarzeń czekających |
| `conversation` (`turns`, `stop`, `truncate`, `inject`, `restore`) | `SessionRewind` | historia rozmowy w `src/engine/engine.ts`, `src/engine/transcript.ts` | `loop` | wykonane: `src/engine/conversation.ts`; odcięta część rozmowy w `<katalog sesji>/branches` |
| Wykaz startowy i definicje na żądanie | `native/core/catalog.ts`, `definitions.ts` | `src/tools/bridge/catalog.ts`, `src/engine/engine.ts` | `catalog` | wykonane: wykaz w konfiguracji systemowej, odesłanie i schemat bez pól w polu `tools`, definicja zdarzeniem `definition`; wykaz i rejestr obejmują wyłącznie pluginy wbudowane załadowane przez mechanizm pluginów Code CLI |
| `permission` | każde narzędzie zgłaszające zgodę | `src/tools/permission-adapter.ts` | `permissions` | wykonane: ocena przed przyjęciem i prośba zadania w tle (`docs/tools/native-permissions.md`) |
| `permissionPreview` (interfejs `permissions`) | `SessionPolicy` | `src/permissions/gate.ts` | `permissions` | wykonane: `previewFromGate`, bez pytania Operatora |
| `secrets` | strażnica rdzenia | `src/permissions`, `src/auth/redact.ts` | `permissions` | wykonane: lista złączona z regułami sekretów hooków (`src/permissions/protected-paths.ts`) |
| `native.operator`, `native.isOperatorWork`, `native.assistants` | `PromptQuery`, `SubpromAssist`, `SubcorAssist`, `SubverAssist`, `SessionRewind`, `MediaVoice`, `SessionAttach` | `src/commands`, `src/launcher/slash.ts`, `src/service` | `operator` | rozdział zdarzeń wykonany w `openSession`; wywołań z rolą Operatora brak |
| `sub_assist_model`, `sub_assist_main_context`, `sub_assist_window`, `sub_assist_main_stream`, `sub_assist_main_control` | asystenci boczni | `src/sdk` (model), `src/service` (okna), `src/core/event-bus.ts` (strumień) | `operator` | niepodłączone: asystenci działają na żądanie |
| `attach_source`, `attach_window` | `SessionAttach` | `src/service` | `operator` | niepodłączone |
| `media_model`, `media_voice_client`, `media_voice_agent` | `MediaRead`, `MediaVoice` | `src/sdk`, `src/service` | `operator` | niepodłączone |
| `agents` (uruchamianie, wiadomości, zatrzymanie) | `AgentStart`, `AgentWorkflow`, `AgentWait`, `TaskDispatch`, `AgentReview`, `AgentMerge` | `src/agents` (`manager.ts`, `spawn.ts`, `inbox.ts`), `src/tools/agents/launcher.ts` | `agents` | program `agents` używa własnego uruchamiania procesu Code CLI |
| `agent_debug_model` | `AgentDebug` | `src/sdk`, `src/agents` | `agents` | niepodłączone |
| `usage` | `SessionCost` | `src/core/cost-ledger.ts`, `src/gateway/ledger.ts` | `view` | niepodłączone: szacunek |
| `hooks` | `SessionPolicy` | `src/hooks/registry.ts` | `view` | niepodłączone |
| `vm_client` | narzędzia `Vm*` | brak modułu w Code CLI po usunięciu `src/tools/vm`; rdzeń używa polecenia `danaco-vm` | `view` | niepodłączone: droga domyślna |
| `ToolResult.text` → widok, `emit(notatka)` → `emit(view)` | `native/core/contract.ts` | `src/tools/bridge/contract.ts` | `view` | wykonane w postaci podstawowej (`markdown`) |
| Zdarzenia narzędzi w dzienniku i na szynie | — | `src/core/event-bus.ts`, `src/core/journal.ts`, `src/core/request-journal.ts` | `view` | niepodłączone |
| Zmienne `DANACO_TOOLS_*` w rejestrze zmiennych | pluginy (`variables` w `plugin.json`) | `src/config/registry-data.ts` | `catalog` | niepodłączone |

Interfejs niepodłączony nie ma zamiennika po stronie Code CLI: narzędzie dostaje od rdzenia `ERR service_missing` albo działa w trybie opisanym w `native/docs/acceptance.md`, punkt 7.1.

## 9. Mechanizm przenoszenia

| Polecenie | Działanie |
|---|---|
| `bun scripts/tools-import.ts` | kopiuje źródło do `src/tools/native`, usuwa pliki nieobecne w źródle, generuje manifesty Code CLI, uzupełnia `dependencies` w `package.json`, zapisuje `src/tools/native/IMPORT.json` |
| `bun scripts/tools-import.ts --check` | kod 0: kopia zgodna z wykazem i ze źródłem; kod 1: kopia zmieniona poza przeniesieniem (plik zmieniony, brakujący, spoza wykazu, manifest, zależność); kod 2: kopia nienaruszona, lecz odbiega od źródła |
| `--source <ścieżka>` albo zmienna `DANACO_TOOLS_IMPORT_SOURCE` | katalog źródła; domyślnie `/danaco-nexus/danaco-projects/danaco-code-mcp-worktrees/integration/native` |
| `--no-source` | kontrola bez porównania ze źródłem |
| `--target`, `--package` | katalog kopii i plik pakietu (testy) |

Zakres kopii: wszystkie pliki źródła poza katalogami `node_modules`, `tests`, `bench`, `docs`, `coverage`, `core/scripts`, `media/assets/store`, plikami `*.test.ts`, `README.md`, `plugin.source.json`, `.gitignore` oraz plikami pakietu źródła (`package.json`, `bun.lock`, `bunfig.toml`, `tsconfig.json`). Kopia zachowuje układ katalogów, więc importy względne działają bez zmiany treści; `tsconfig.json` i `bunfig.toml` Code CLI nie wymagały zmian. Stan pierwszego przeniesienia: 921 plików, 19 manifestów generowanych, 19 pluginów, 16 programów, 130 narzędzi, rewizja źródła `62f25e0a2791decb92ecacb8fb040edbe7833eb5`.

`IMPORT.json` zawiera: stan źródła (ścieżka, rewizja, gałąź, liczba zmian niezatwierdzonych), czas przeniesienia (bez zmiany, gdy treść i rewizja są te same), liczniki, zależności wykonawcze, pluginy z narzędziami, narzędzia z pluginem, programem i znacznikiem Operatora oraz skróty SHA-256 plików kopii i manifestów.

Zależności programu `media` (`@hyzyla/pdfium` 3.0.0, `node-av-lgpl` 7.1.0, `sherpa-onnx-node` 2.0.2, `tesseract.js` 7.0.0) są w `package.json` i `bun.lock`. Katalog `/danaco-nexus/danaco-projects/danaco-code/node_modules` ich nie ma, więc worktree agenta dowiązuje `node_modules` do `/danaco-nexus/danaco-projects/danaco-code-worktrees/engine/node_modules` albo wykonuje `bun install --frozen-lockfile`; bez nich `tsc` zgłasza brak modułów w `src/tools/native/media/backends`.

## 10. Kontrole

| Kontrola | Plik |
|---|---|
| Skrypt przenoszenia: wybór plików, wykaz, manifesty, zależności, usuwanie, tryb `--check` | `tests/scripts/tools-import.test.ts` (9 testów) |
| Skład rejestru wobec `IMPORT.json`, brak powtórzeń, opis krótki i schemat otwarty, bramka uprawnień | `tests/tools/registry.test.ts` (6 testów) |
| Adapter kontraktu, złożenie połączeń, pluginy natywne w mechanizmie pluginów Code CLI | `tests/tools/bridge/contract.test.ts` (5 testów) |
| Ścieżka od pętli do zdarzenia doręczenia, odrzucenie błędnych argumentów, odmowa narzędzia Operatora, zapis w katalogu sesji | `tests/tools/bridge/end-to-end.test.ts` (5 testów) |
