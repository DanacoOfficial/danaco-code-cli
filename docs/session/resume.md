<!-- Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official -->
# Sesja, transkrypt i wznowienie rozmowy Code CLI

| Pole | Wartość |
|---|---|
| Ścieżka dokumentu | `/danaco-nexus/danaco-projects/danaco-code-worktrees/session/docs/session/resume.md` |
| Klasa dokumentu | Specyfikacja |
| Wersja | 1.0 |
| Data | 2026-11-20 |
| Status | Projekt |
| Odbiorcy | agenci wdrożenia zakresów `transcript`, `flags`, `inSession`, `agents-identity`; Danaco Official |

## Spis treści

1. [Przeznaczenie](#1-przeznaczenie)
   1. [Element i zakres](#11-element-i-zakres)
   2. [Wyłączenia](#12-wyłączenia)
   3. [Definicje](#13-definicje)
   4. [Stan kontroli przed wdrożeniem](#14-stan-kontroli-przed-wdrożeniem)
   5. [Przydział plików do zakresów wdrożenia](#15-przydział-plików-do-zakresów-wdrożenia)
   6. [Punkty wspólne w plikach engine.ts, loop.ts, cli.ts i runner.ts](#16-punkty-wspólne-w-plikach-enginets-loopts-clits-i-runnerts)
   7. [Kolejność scalania i interfejsy między zakresami](#17-kolejność-scalania-i-interfejsy-między-zakresami)
2. [Parametry](#2-parametry)
   1. [Zmienne środowiska](#21-zmienne-środowiska)
   2. [Flagi wiersza poleceń](#22-flagi-wiersza-poleceń)
3. [Zachowanie](#3-zachowanie)
   1. [Diagnoza stanu wyjściowego](#31-diagnoza-stanu-wyjściowego)
   2. [Zachowanie wzorcowe pierwowzoru](#32-zachowanie-wzorcowe-pierwowzoru)
   3. [Zapis transkryptu](#33-zapis-transkryptu)
   4. [Odczyt transkryptu i łańcuch wpisów](#34-odczyt-transkryptu-i-łańcuch-wpisów)
   5. [Migracja pliku history.json](#35-migracja-pliku-historyjson)
   6. [Otwarcie sesji](#36-otwarcie-sesji)
   7. [Przerwana tura i nieaktualne zgody](#37-przerwana-tura-i-nieaktualne-zgody)
   8. [Model i tryb uprawnień przy wznowieniu](#38-model-i-tryb-uprawnień-przy-wznowieniu)
   9. [Przewijanie rozmowy i plików](#39-przewijanie-rozmowy-i-plików)
   10. [Polecenia sesji w trakcie rozmowy](#310-polecenia-sesji-w-trakcie-rozmowy)
   11. [Tożsamość sesji w rdzeniu i dziennik zdarzeń](#311-tożsamość-sesji-w-rdzeniu-i-dziennik-zdarzeń)
   12. [Kompakcja](#312-kompakcja)
   13. [Sesje agentów](#313-sesje-agentów)
   14. [Komunikaty i kody wyjścia](#314-komunikaty-i-kody-wyjścia)
4. [Pliki i formaty](#4-pliki-i-formaty)
   1. [Pliki sesji](#41-pliki-sesji)
   2. [Format transkryptu](#42-format-transkryptu)
   3. [Zdarzenia dziennika events.jsonl](#43-zdarzenia-dziennika-eventsjsonl)
   4. [Plik blokady sesji](#44-plik-blokady-sesji)
5. [Polecenia](#5-polecenia)
   1. [Wywołania Code CLI](#51-wywołania-code-cli)
   2. [Polecenia ukośnikowe](#52-polecenia-ukośnikowe)
   3. [Żądania sterujące trybu usługi](#53-żądania-sterujące-trybu-usługi)
   4. [Test runner sesji](#54-test-runner-sesji)
   5. [Polecenia pracy w worktree](#55-polecenia-pracy-w-worktree)
6. [Kryteria odbioru](#6-kryteria-odbioru)
   1. [Zakres transcript](#61-zakres-transcript)
   2. [Zakres flags](#62-zakres-flags)
   3. [Zakres inSession](#63-zakres-insession)
   4. [Zakres agents-identity](#64-zakres-agents-identity)
   5. [Kryteria wspólne](#65-kryteria-wspólne)

---

## 1. Przeznaczenie

### 1.1 Element i zakres

Element: podsystem sesji Danaco Code CLI (TypeScript, Bun, punkt wejścia `$REPO/src/cli.ts`) na
serwerze danaco-nexus. Funkcja: zapis rozmowy w katalogu sesji, wznowienie, kontynuacja,
rozwidlenie i przewijanie rozmowy oraz plików w trybie terminala, w trybie wydruku i w trybie usługi
(`$REPO/src/service`).

| Obszar | Zawartość |
|---|---|
| diagnoza | potwierdzenie albo korekta każdej pozycji audytu Operatora z numerami wierszy kodu i wynikiem uruchomienia `bun src/cli.ts` przez test runner sesji |
| pierwowzór | zachowanie wzorcowe z dekompilatu wersji 2.1.323 z plikiem i wierszem |
| format | przyrostowy plik JSONL transkryptu, wpisy, migracja `history.json` |
| zachowanie | otwarcie, wznowienie, rozwidlenie, przerwana tura, nieaktualne zgody, przewijanie, kompakcja, tożsamość sesji w rdzeniu, sesje agentów |
| wdrożenie | przydział plików do czterech zakresów, punkty wspólne w plikach `engine.ts`, `loop.ts`, `cli.ts`, `runner.ts`, kolejność scalania |
| odbiór | kryteria sprawdzalne testem w `$REPO/tests/session` |

### 1.2 Wyłączenia

| Element nieopisany | Stan |
|---|---|
| potok żądań, plan cache, ponowienie po kodzie 400, zliczanie zużycia (`recordUsage`), wyzwalanie kompakcji w `$REPO/src/engine/loop.ts` | zakres orkiestracji prompt cachingu na gałęzi `danacotools-cache`; zakresy tego dokumentu nie zmieniają tych miejsc |
| kopia narzędzi natywnych `$REPO/src/tools/native` | kopia źródła `/danaco-nexus/danaco-projects/danaco-code-mcp`; potrzebne zmiany są zgłaszane w polu `source_changes` wyniku zakresu |
| sesje zdalne, teleport, `--from-pr`, `--rewind-files`, `--reply-on-resume`, okno wyboru sesji z wyszukiwaniem | brak odpowiednika w Code CLI; flagi pozostają przyjmowane i pomijane |
| tytuł generowany przez model (`ai-title`) | Code CLI nie generuje tytułu modelem; tytuł zastępczy to pierwsza wiadomość Operatora |

### 1.3 Definicje

| Termin | Definicja |
|---|---|
| **$REPO** | katalog główny worktree zakresu; dla gałęzi `danacotools-session` wartość `/danaco-nexus/danaco-projects/danaco-code-worktrees/session`, dla gałęzi agenta `danacotools-session-<id>` wartość `/danaco-nexus/danaco-projects/danaco-code-worktrees/session-<id>` |
| **$PROTO** | katalog dekompilatu pierwowzoru `/danaco-nexus/danaco-projects/danaco-code/engine-2.1.323/workable`; numery wierszy pierwowzoru w dokumencie dotyczą plików tego katalogu |
| **$ROOT** | katalog nadrzędny katalogów sesji: wartość zmiennej `DANACO_ENGINE_SESSIONS_ROOT` albo `$HOME/.danaco/sessions` |
| **$HOME** | katalog domowy konta uruchamiającego Code CLI, wartość zmiennej `HOME` procesu, ścieżka bezwzględna |
| **$TMPDIR** | katalog plików tymczasowych konta `/danaco-nexus/danaco-cache/accounts/danaco-official/tmp` |
| **pierwowzór** | dekompilowany program wersji 2.1.323 w `$PROTO`, wzorzec zachowania Code CLI |
| **sesja** | rozmowa Code CLI o identyfikatorze UUID v4 z transkryptem, dziennikiem zdarzeń i obszarem narzędzi natywnych |
| **obiekt Engine** | obiekt interfejsu `Engine` tworzony przez `createEngine` w `$REPO/src/engine/engine.ts`, prowadzący rozmowę jednej sesji |
| **katalog sesji** | katalog `$ROOT/<identyfikator sesji>` z transkryptem i dziennikiem zdarzeń; przy ustawionej zmiennej `DANACO_ENGINE_SESSION_DIR` jest to dowiązanie symboliczne do katalogu z tej zmiennej |
| **obszar narzędzi** | katalog `session.dir` widoczny dla narzędzi natywnych; po przyjęciu pierwszej wiadomości hook sesji zastępuje go katalogiem ze zmiennej `DANACO_SESSION` (`$REPO/src/engine/engine.ts` wiersze 495–496); transkrypt i dziennik zdarzeń zostają w katalogu sesji |
| **transkrypt** | plik `transcript.jsonl` katalogu sesji: wiersze JSON dopisywane na końcu, jeden wpis w wierszu |
| **wpis rozmowy** | wiersz transkryptu typu `user`, `assistant` albo `system` z polami `uuid` i `parentUuid` |
| **wpis metadanych** | wiersz transkryptu bez pola `uuid`, typu `custom-title`, `last-prompt`, `file-history-snapshot`, `model`, `permission-mode`, `permission-request`; obowiązuje ostatni wpis danego typu, z wyjątkiem `file-history-snapshot` i `permission-request`, które się sumują |
| **łańcuch wpisów** | ciąg wpisów rozmowy od liścia do wpisu z `parentUuid` równym `null`, wyznaczony przez pola `parentUuid` |
| **liść** | wpis rozmowy, od którego odczyt wyznacza łańcuch bieżącej rozmowy |
| **tura** | przebieg od wiadomości Operatora (albo doręczenia zdarzeń) do odpowiedzi końcowej modelu; numer tury to pole `number` rekordu `TurnRecord` w `$REPO/src/engine/turns.ts` |
| **wiadomość Operatora** | wpis `user` z polem `origin` równym `operator`, rozpoczynający turę |
| **przerwana tura** | tura bez wpisu `system` o podtypie `turn_duration` po ostatnim wpisie rozmowy |
| **rozwidlenie** | utworzenie nowej sesji z kopią łańcucha wpisów innej sesji; sesja źródłowa pozostaje bez zmian |
| **przewinięcie** | odcięcie rozmowy od wskazanej tury przez przesunięcie liścia oraz, na żądanie, przywrócenie plików do punktu kontrolnego sprzed tej tury |
| **punkt kontrolny** | punkt narzędzia natywnego `SessionCheckpoint`: `cp-0` to stan przy starcie sesji, punkt automatyczny tury N powstaje po końcu tury N |
| **kompakcja** | zastąpienie historii rozmowy jedną wiadomością ze streszczeniem przez funkcję `compactHistory` w `$REPO/src/engine/loop.ts` wiersze 129–143 |
| **zaślepka bramy** | serwer HTTP Bun na `127.0.0.1` z portem przydzielonym przez system, odpowiadający strumieniem zdarzeń SSE w formacie API modelu; zastępuje bramę modelu w testach |
| **test runner sesji** | moduł `$REPO/tests/session/cli-runner.ts` uruchamiający `bun src/cli.ts` jako proces potomny na zaślepce bramy |
| **jądro sesji** | klasa `SessionKernel` z `$REPO/src/core/session-kernel.ts` z magazynami `sessionIdentityStore` i `historyStore` z `$REPO/src/core/history.ts` |

### 1.4 Stan kontroli przed wdrożeniem

Gałąź `danacotools-session` utworzona z rewizji `587b6432` gałęzi `danacotools-engine`; katalog
`$REPO/node_modules` to dowiązanie do `/danaco-nexus/danaco-projects/danaco-code-worktrees/engine/node_modules`.

| Kontrola | Polecenie | Wynik zmierzony 2026-11-20 |
|---|---|---|
| typy | `cd /danaco-nexus/danaco-projects/danaco-code-worktrees/session && ./node_modules/.bin/tsc -p tsconfig.json` | kod wyjścia 0, 0 błędów |
| testy przed dodaniem `$REPO/tests/session` | `cd /danaco-nexus/danaco-projects/danaco-code-worktrees/session && bun test` | 6729 pass, 2 skip, 1 fail, 6732 testów w 351 plikach, 34,46 s; niezaliczony test: `$REPO/tests/hooks/work-mode/event-wiring.test.ts` („the assembled hook handler reproduces the original output and state for every step of the session scenario”) |
| szkielet testu sesji | `cd /danaco-nexus/danaco-projects/danaco-code-worktrees/session && bun test tests/session` | 4 pass, 30 todo, 0 fail |
| testy ze szkieletem | `cd /danaco-nexus/danaco-projects/danaco-code-worktrees/session && bun test` | 6733 pass, 2 skip, 30 todo, 1 fail (ten sam test z `$REPO/tests/hooks/work-mode/event-wiring.test.ts`), 6766 testów w 352 plikach, 35,99 s |

### 1.5 Przydział plików do zakresów wdrożenia

Każdy plik ma jeden zakres zmieniający. Zmiana w pliku innego zakresu jest zgłaszana w polu
`remaining` wyniku zakresu. Punkty wspólne opisuje rozdział 1.6.

| Zakres | Funkcja | Pliki zmieniane (tworzone albo edytowane) |
|---|---|---|
| `transcript` | format i zapis przyrostowy transkryptu, łańcuch `uuid`/`parentUuid`, wpisy systemowe i metadanych, tytuł, migracja `history.json`, skutek `--no-session-persistence` w zapisie, otwarcie sesji (nowa, wznowienie, rozwidlenie na poziomie transkryptu), jądro sesji jako jedyna tożsamość sesji, prawa 0600 plików sesji, zmienne środowiska wszystkich zakresów | `$REPO/src/engine/transcript.ts`, `$REPO/src/session/types.ts`, `$REPO/src/session/entries.ts`, `$REPO/src/session/transcript-writer.ts`, `$REPO/src/session/transcript-reader.ts`, `$REPO/src/session/migrate.ts`, `$REPO/src/session/kernel.ts`, `$REPO/src/session/store.ts`, `$REPO/src/core/journal.ts`, `$REPO/src/engine/keys.ts`, `$REPO/src/config/registry-data.ts`, `$REPO/tests/config/registry.test.ts`, `$REPO/tests/engine/transcript.test.ts`, `$REPO/tests/engine/session.test.ts`, `$REPO/tests/session/transcript.test.ts`, `$REPO/tests/session/cli-runner.ts`; punkty wspólne EN-1, EN-2, EN-3, EN-4 |
| `flags` | flagi `--continue`/`-c`, `--fork-session`, `--session-id`, `--resume-session-at`, `--resume-drops-turn`, `--no-session-persistence`, `--resume [wartość]` na nowym formacie, wybór sesji do kontynuacji i wyszukanie sesji po identyfikatorze, ścieżce i tytule, wybór trybu terminala, wydruku i usługi niezależny od flag sesji | `$REPO/src/service/cli-args.ts`, `$REPO/src/service/start.ts`, `$REPO/src/session/launch.ts`, `$REPO/src/session/locate.ts`, `$REPO/tests/service/cli-args.test.ts`, `$REPO/tests/session/flags.test.ts`; punkty wspólne CLI-1, CLI-2, CLI-3, RUN-1 |
| `inSession` | efekty `/resume`, `/fork`, `/branch`, `/rewind`, `/rename` w terminalu i w trybie usługi; żądania `rewind_conversation` i `rewind_files`; przywracanie modelu i trybu planu; przerwana tura i nieaktualne zgody; przewijanie rozmowy przez `replayUpTo` i plików przez `SessionCheckpoint`/`SessionRewind`; wygasanie przewijania | `$REPO/src/session/resume.ts`, `$REPO/src/session/rewind.ts`, `$REPO/src/session/switch.ts`, `$REPO/src/engine/conversation.ts`, `$REPO/src/launcher/slash.ts`, `$REPO/src/service/runner.ts` (poza RUN-1), `$REPO/src/service/control.ts`, `$REPO/src/service/permissions.ts`, `$REPO/src/commands/types.ts`, `$REPO/src/commands/builtin/control.ts`, `$REPO/src/commands/builtin/more.ts`, `$REPO/src/commands/builtin/extra.ts`, `$REPO/tests/engine/conversation.test.ts`, `$REPO/tests/launcher/slash.test.ts`, `$REPO/tests/session/in-session.test.ts`; punkty wspólne EN-5, EN-7, CLI-4, CLI-5, CLI-6 |
| `agents-identity` | identyfikatory i rozwidlenia sesji głównej uzgodnione z sesjami agentów i `daemon-protocol`; obrazy sesji `buildImage`/`restoreImage` w magazynie treści sesji; zdarzenia dziennika przy wznowieniu i rozwidleniu sesji agentów; blokada sesji otwartej w innym procesie; testy zgodności sesji agentów | `$REPO/src/session/images.ts`, `$REPO/src/session/lock.ts`, `$REPO/src/core/content-store.ts`, `$REPO/src/agents/worker-launch.ts`, `$REPO/src/agents/daemon-protocol.ts`, `$REPO/src/agents/sessions.ts`, `$REPO/src/tools/agents/runner.ts`, `$REPO/tests/agents/worker-launch.test.ts`, `$REPO/tests/session/agents-identity.test.ts`; punkt wspólny EN-6 |

Plik `$REPO/tests/session/cli-session.test.ts`: każdy zakres zamienia w nim wyłącznie pozycje
`test.todo` z bloku `describe` o nazwie swojego zakresu; bloku `session runner` nie zmienia żaden
zakres. Plik `$REPO/tests/session/cli-runner.ts` zmienia wyłącznie zakres `transcript`; inne zakresy
zgłaszają potrzebne funkcje w polu `remaining`.

### 1.6 Punkty wspólne w plikach engine.ts, loop.ts, cli.ts i runner.ts

Numery wierszy dotyczą rewizji `587b6432`. Każdy punkt ma jeden zakres zmieniający; inny zakres
nie edytuje wierszy punktu.

| Punkt | Plik i wiersze | Zmiana | Zakres |
|---|---|---|---|
| EN-1 | `$REPO/src/engine/engine.ts` 85, 116–117, 157–165, 338, 352–369, 501–504, 524, 532 | `prepareSession`, `loadTranscript`, `saveTranscript` i `persist` zastępuje jedno wywołanie `openSessionStore(keys, options.launch, ...)` z `$REPO/src/session/store.ts`; pole `EngineOptions.resume` zastępuje pole `launch: SessionLaunch`; `saved()` i `saved: persist` wywołują `store.sync` | `transcript` |
| EN-2 | `$REPO/src/engine/engine.ts` 450–479 (obiekt `events` przekazany do `runLoop`), 486–507 (gospodarz `TurnDriver`) | synchronizacja transkryptu po `message`, `toolStart`, `compacted` i po sygnałach `turn_start`/`turn_end`; wpis `file-history-snapshot` na początku tury Operatora; zdarzenia `history.*` jądra sesji; wywołanie `recordUsage` w wierszu 473 pozostaje bez zmian | `transcript` |
| EN-3 | `$REPO/src/engine/engine.ts` 404 | tytuł z hooka zapisany wpisem `custom-title` ze źródłem `hook` | `transcript` |
| EN-4 | `$REPO/src/engine/engine.ts` 387 | `hooks.attachTranscript(store.transcriptPath)` | `transcript` |
| EN-5 | `$REPO/src/engine/engine.ts` 123–155 (interfejs `Engine`), 536–588 (zwracany obiekt) | pola `restored` (stan wznowienia), `continueInterrupted(events, signal)`, `rewind(request)`, `record(entry)` | `inSession` |
| EN-6 | `$REPO/src/engine/engine.ts` wywołanie `openSessionStore` utworzone w EN-1 | opcje `images` i `lock` przekazane do `openSessionStore` | `agents-identity` |
| EN-7 | `$REPO/src/engine/engine.ts` 354 | wybór modelu przy wznowieniu według rozdziału 3.8 | `inSession` |
| LOOP | `$REPO/src/engine/loop.ts` | brak zmian; transkrypt korzysta z istniejących zdarzeń `LoopEvents.message`, `toolStart`, `compacted` | brak |
| CLI-1 | `$REPO/src/cli.ts` 75–103 (`CliArguments`, `parseArguments`) | odczyt flag sesji wspólnym parserem `parseCliArguments` i funkcją `sessionLaunchFrom`; usunięcie osobnego odczytu `--resume`/`-r` | `flags` |
| CLI-2 | `$REPO/src/cli.ts` 344–425 (`main`) | rozstrzygnięcie `SessionLaunch`, kontrola `--no-session-persistence`, przekazanie `launch` do `bootSession` w miejscu wiersza 397 | `flags` |
| CLI-3 | `$REPO/src/cli.ts` 264–313 (`serviceMode`) | przekazanie `launch` do `startPrintMode` w miejscu wiersza 302 | `flags` |
| CLI-4 | `$REPO/src/cli.ts` 188–246 (`interactiveMode`) | wymiana obiektu `Engine` przy `/resume` i `/branch`, wstępne wypełnienie wiersza po `/rewind`, tura kontynuacji przerwanej tury po banerze, baner wznowionej sesji | `inSession` |
| CLI-5 | `$REPO/src/cli.ts` 178–186 (`printMode`) | kontynuacja przerwanej tury połączona z treścią wiadomości | `inSession` |
| CLI-6 | `$REPO/src/cli.ts` 157–176 (`terminalPermission`) | wpisy `permission-request` o stanie `asked` i `answered` | `inSession` |
| RUN-1 | `$REPO/src/service/runner.ts` pole `createEngine` interfejsu `ServiceOptions` | sygnatura `createEngine(hooks, launch?: SessionLaunch)` | `flags` |

### 1.7 Kolejność scalania i interfejsy między zakresami

| Krok scalania | Zakres | Warunek rozpoczęcia pracy |
|---|---|---|
| pierwszy | `transcript` | gałąź `danacotools-session` z tym dokumentem i szkieletem testu |
| drugi, równolegle | `flags`, `agents-identity` | gałąź `danacotools-session` po scaleniu zakresu `transcript` |
| trzeci | `inSession` | gałąź `danacotools-session` po scaleniu zakresu `flags` (wyszukanie sesji z `$REPO/src/session/locate.ts` dla `/resume`) |

Zakres `transcript` tworzy w `$REPO/src/session/types.ts` typy współdzielone o następującym kształcie;
pozostałe zakresy używają ich bez zmiany kształtu:

| Typ | Pola |
|---|---|
| `SessionLaunch` | `{ kind: "new"; sessionId?: string; persist: boolean }` albo `{ kind: "resume"; target: { sessionId: string } \| { path: string }; fork: boolean; newSessionId?: string; resumeAt?: string; dropsTurn?: string; persist: boolean }` |
| `SessionStore` | `id`, `dir`, `transcriptPath`, `persist`, `restored: LoadedTranscript \| undefined`, `kernel: SessionKernel`, `record(entry)`, `sync(history, turns)`, `compacted(preTokens)`, `cut(leafUuid, reason)`, `restore(leafUuid, messages)` (przejście liścia na gałąź spoza bieżącego łańcucha, wpis `last-prompt` z `reason: "restore"`), `close()` (obraz jądra sesji `ImagePort.seal`, zwolnienie blokady) |
| `LoadedTranscript` | `sessionId`, `cwd`, `model`, `title`, `messages: MessageParam[]`, `turns: TurnRecord[]`, `entries` (łańcuch), `leafUuid`, `permissionMode`, `pendingPermissions`, `lastActivity` (ms) |
| `ImagePort` | `latest(sessionId): SessionImage \| undefined`, `store: ContentStore`, `afterTurn(kernel, turn)`, `seal(kernel)`, `fork(parent: SessionKernel, newId: string, bus: EventBus): SessionKernel`; porty z zapisem na dysk tworzy `diskPorts(keys, env)` z `$REPO/src/session/store.ts`, a magazyn sesji używa obrazów wyłącznie przy `persist: true` |
| `LockPort` | `acquire(dir, sessionId): void` (błąd przy sesji otwartej w żywym procesie), `release(): void` |

---

## 2. Parametry

### 2.1 Zmienne środowiska

Wpisy rejestru `$REPO/src/config/registry-data.ts` i klucze grupy `ENGINE` w `$REPO/src/engine/keys.ts`
dodaje zakres `transcript`; licznik w `$REPO/tests/config/registry.test.ts` (wartość 643) zwiększa się
o liczbę nowych wpisów.

| Nazwa | Typ | Wartość domyślna | Zakres lub format | Skutek zmiany | Zakres wdrożenia |
|---|---|---|---|---|---|
| `DANACO_ENGINE_TRANSCRIPT_FILE` | string | `transcript.jsonl` | nazwa pliku z rozszerzeniem `.jsonl`; inna wartość daje wartość domyślną | nazwa transkryptu nowych sesji; wznowienie szuka pliku o tej nazwie, a bez niego pliku `history.json` (migracja) | `transcript` |
| `DANACO_ENGINE_SESSIONS_ROOT` | string | brak; pusta wartość oznacza `$HOME/.danaco/sessions` | ścieżka bezwzględna | katalog `$ROOT` nowych sesji, wyszukiwania sesji i kontynuacji | `transcript` |
| `DANACO_ENGINE_SESSION_DIR` | string | brak | ścieżka bezwzględna | katalog danych nowej sesji; Code CLI tworzy dowiązanie `$ROOT/<id>` do tego katalogu; przy wznowieniu i rozwidleniu zmienna jest pomijana | `transcript` |
| `DANACO_ENGINE_RESUME_PROMPT` | string | `Continue from where you left off.` | tekst niepusty | treść wiadomości kontynuacji przerwanej tury | `transcript` (wpis), `inSession` (użycie) |
| `DANACO_ENGINE_RESUME_INTERRUPTED_TURN_MAX_AGE_MS` | number | `0` | `0` bez limitu; liczba dodatnia: limit w ms; wartość ujemna albo nieliczbowa daje `3600000` | przerwana tura starsza niż limit nie jest kontynuowana | `transcript` (wpis), `inSession` (użycie) |
| `DANACO_ENGINE_REWIND_REQUEST_MAX_AGE_MS` | number | `1800000` | liczba całkowita ≥ 0; `0` wyłącza limit | żądanie `rewind_conversation` przechowane dłużej niż limit jest odrzucane z powodem `expired` | `transcript` (wpis), `inSession` (użycie) |
| `DANACO_SNAPSHOT_EVERY_N_TURNS` | number | `10` | liczba całkowita ≥ 0; `0` wyłącza obrazy okresowe | co tyle tur jądro sesji zapisuje obraz w magazynie treści sesji | `agents-identity` |
| `DANACO_SNAPSHOT_INCREMENTAL` | boolean | `true` | `true` albo `false` | `true`: obraz bez zmian magazynów stanu od poprzedniego obrazu sesji nie jest zapisywany | `agents-identity` |

### 2.2 Flagi wiersza poleceń

Flagi sesji nie wybierają trybu pracy. Tryb wydruku wybiera `-p`/`--print`, treść wiadomości w
argumentach albo wejście niebędące terminalem; tryb usługi wybierają flagi formatu (`--input-format`,
`--output-format`) i pozostałe flagi z funkcji `usesServiceFlags` w `$REPO/src/service/cli-args.ts`
z wyłączeniem `--resume` i `--session-id`; w pozostałych przypadkach działa terminal.

| Flaga | Wartość | Tryby | Skutek | Błąd i kod wyjścia |
|---|---|---|---|---|
| `-c`, `--continue` | brak | terminal, wydruk, usługa | wznawia najnowszą sesję katalogu roboczego (rozdział 3.6) | terminal bez sesji: `No conversation found to continue`, kod 1; wydruk i usługa bez sesji: nowa sesja |
| `-r`, `--resume` | identyfikator UUID, ścieżka pliku `*.jsonl` albo tytuł sesji; wartość może być pominięta w terminalu | terminal, wydruk, usługa | wznawia wskazaną sesję; bez wartości w terminalu wypisuje 20 najnowszych sesji katalogu roboczego i pyta o numer, a wartość niebędąca UUID, ścieżką ani dokładnym tytułem zawęża wykaz do sesji o tytule zawierającym tę wartość; odpowiedź inna niż numer z wykazu: `No session selected.`, kod 0 | brak sesji o identyfikatorze: `No conversation found with session ID: <id>`, kod 1; terminal, sesja innego katalogu roboczego: `This conversation is from a different directory.`, `To resume, run:` i `  cd <katalog> && danaco-code --resume <id albo ścieżka>`, kod 1; terminal, pusty wykaz: `No conversations found to resume.`, kod 1; wartość niebędąca UUID, ścieżką ani tytułem w wydruku: `Error: --resume requires a valid session ID or session title when used with --print. Usage: danaco-code -p --resume <session-id\|title>. Provided value "<wartość>" is not a UUID and does not match any session title.`, kod 1; tytuł wielu sesji: `Error: --resume "<wartość>" matches <N> sessions. Pass one of these session IDs to disambiguate:` i wiersze `  <id>  (modified <ISO>)`, kod 1 |
| `--fork-session` | brak | z `--resume` albo `--continue` | dalsza rozmowa trafia do nowej sesji z kopią łańcucha; sesja źródłowa bez zmian | bez `--resume` i `--continue`: flaga bez skutku |
| `--session-id` | UUID | nowa sesja; z `--resume`/`--continue` wyłącznie razem z `--fork-session` | identyfikator nowej sesji (także sesji rozwidlonej) | wartość niebędąca UUID: `Error: Invalid session ID. Must be a valid UUID.`, kod 1; katalog `$ROOT/<id>` istnieje: `Error: Session ID <id> is already in use.`, kod 1; z `--resume`/`--continue` bez `--fork-session`: `Error: --session-id can only be used with --continue or --resume if --fork-session is also specified.`, kod 1 |
| `--resume-session-at` | UUID wpisu rozmowy | wydruk z `--resume`; w innych trybach bez skutku | rozmowa wczytana do wpisu włącznie; dalsze wpisy łańcucha zostają w pliku poza łańcuchem | brak wpisu: `No message found with message.uuid of: <uuid>`, kod 1 |
| `--resume-drops-turn` | UUID wiadomości Operatora | wydruk z `--resume-session-at`; w innych trybach bez skutku | odmowa wznowienia, gdy odcinany zakres zawiera wpisy spoza wskazanej tury | `Resume rejected by --resume-drops-turn: resuming at <at> would discard entries not attributable to turn <uuid>: <powód>`, kod 1; powody w rozdziale 3.6 |
| `--no-session-persistence` | brak | wydruk i usługa z `-p` | brak katalogu sesji, transkryptu i pliku dziennika; dziennik w pamięci; wiersz `init` niesie identyfikator sesji | bez `-p`/`--print`: `Error: --no-session-persistence can only be used with --print mode.`, kod 1 |

---

## 3. Zachowanie

### 3.1 Diagnoza stanu wyjściowego

Wyniki uruchomień: test runner sesji, zaślepka bramy, zmienna `DANACO_CODE_CLI_HOOK=off`,
`$ROOT` tymczasowy; pomiar 2026-11-20 na rewizji `587b6432`.

| Pozycja audytu | Ocena | Dowód w kodzie | Wynik uruchomienia `bun src/cli.ts` |
|---|---|---|---|
| zapis transkryptu | potwierdzona z korektą: zapis po każdej turze, nie po każdej wiadomości | `$REPO/src/engine/transcript.ts` 13–34: jeden obiekt `{version, sessionId, model, cwd, savedAt, messages, turns}` zapisany `writeFileAtomicSync` z prawami 0600; `$REPO/src/engine/turns.ts` 231: `host.saved()` w bloku `finally` tury; `$REPO/src/engine/engine.ts` 361–369 i 501–504; brak `uuid`, `parentUuid`, wpisów systemowych, tytułu i migawek plików | `-p "first question"`: kod 0, plik `history.json` z prawami 600, plik `events.jsonl` z prawami 644 (`$REPO/src/core/journal.ts` 41: `appendFile` bez prawa dostępu) |
| `--resume <id>` | potwierdzona z korektą: działa wyłącznie w trybie usługi | `$REPO/src/service/cli-args.ts` 302–303: `sessionId` i `resume` kierują wywołanie do trybu usługi; `$REPO/src/cli.ts` 93 i 397: odczyt `--resume` w trybie terminala nie jest osiągany; `$REPO/src/engine/engine.ts` 159–165: katalog sesji powstaje przed odczytem transkryptu | `--resume <id> -p "second question"`: kod 0, żądanie z historią; `--resume <id>` w terminalu i bez `-p`: brak sesji interaktywnej, wysłana pusta wiadomość `user: ""`, kod 0; `--resume <nieznany UUID> -p`: kod 1, `No saved conversation could be read from <ścieżka>/history.json.`, pusty katalog `$ROOT/<UUID>` pozostaje |
| `--continue`/`-c` | potwierdzona z korektą skutku w terminalu | `$REPO/src/service/cli-args.ts` 98–108: flagi przyjmowane i pomijane; `$REPO/src/cli.ts` 99–101: nieznana flaga trafia do treści wiadomości | `--continue -p "third question"`: nowa sesja; `--continue` w terminalu: tekst `--continue` wysłany jako wiadomość w trybie wydruku, nowa sesja |
| `--fork-session` | potwierdzona; skutek groźniejszy niż pominięcie | `$REPO/src/service/cli-args.ts` 101; `$REPO/src/service/side-question.ts` 50–58: pytanie poboczne wywołuje `--print --resume <sesja> --fork-session` | `--fork-session --resume <id> -p "forked"`: brak nowej sesji, wiadomość dopisana do sesji źródłowej; pytanie poboczne zapisuje się w sesji głównej |
| `/fork` | potwierdzona | `$REPO/src/launcher/slash.ts` 73–93: efekt `fork` kończy się komunikatem wiersza 92; `$REPO/src/service/runner.ts` 295–327: efekt pominięty | terminal: `The effect "fork" is not supported in the terminal session.`; usługa: tylko tekst `Rozdzielanie sesji.`, wynik `is_error: false` |
| `--resume-session-at`, `--resume-drops-turn` | potwierdzona | `$REPO/src/service/cli-args.ts` 93–94: wartość pomijana | nie mierzono osobno; flaga bez skutku z kodu |
| `--no-session-persistence` | potwierdzona | `$REPO/src/service/cli-args.ts` 104 | `--no-session-persistence -p`: katalog sesji utworzony |
| `--session-id` | nowa pozycja: flaga przyjmowana i pomijana | `$REPO/src/service/runner.ts` 225 i 246: wiersz 246 zastępuje identyfikator z flagi identyfikatorem obiektu `Engine`; `$REPO/src/service/start.ts` 205–222: brak przekazania do `createEngine` | `--session-id 11111111-2222-4333-8444-555555555555 -p`: sesja z losowym identyfikatorem |
| `/resume` w sesji | potwierdzona | `$REPO/src/commands/builtin/control.ts` 61–71: efekt `resume`; `$REPO/src/launcher/slash.ts` 92; `$REPO/src/service/runner.ts` 295–327 | terminal: `The effect "resume" is not supported in the terminal session.`; usługa: tekst `Wznawianie sesji <id>.` bez skutku |
| przywracanie wątku i modelu | potwierdzona | `$REPO/src/engine/engine.ts` 354: `options.model ?? restored?.model ?? keys.model`; brak klasyfikacji przerwanej tury i obsługi zgód sprzed końca procesu | `--resume` bez `-p`: pusta wiadomość zamiast kontynuacji |
| rewind | potwierdzona z korektą: sterowanie rozmową dla `SessionRewind` istnieje | `$REPO/src/engine/conversation.ts` 38–50: odcięte części rozmowy w osobnych plikach `branches/branch-*.json`; `$REPO/src/service/control.ts` 41 i 199–216: port `rewind` nigdy nie jest podany; podtyp `rewind_files` w `$REPO/src/service/protocol.ts` 435 bez obsługi | terminal `/rewind`: `The effect "rewind" is not supported in the terminal session.`; usługa `rewind_conversation`: `Unsupported control request subtype: rewind_conversation`, kod `unsupported_request` |
| fork i identyfikatory w rdzeniu | potwierdzona | `$REPO/src/core/history.ts` 123 (`forkOf`), 331 (`replayUpTo`); `$REPO/src/core/snapshot.ts` 47, 65; `$REPO/src/core/session-kernel.ts` 64, 212; poza `$REPO/src/core` klasy `SessionKernel` używają tylko testy `$REPO/tests/plan/plan-store.test.ts` i `$REPO/tests/memory/memory-store.test.ts`; `SESSION_ID_PREFIX` = `session-` (wiersz 35) różni się od UUID sesji Code CLI | nie dotyczy |
| sesje agentów | potwierdzona; wymaga uzgodnienia | `$REPO/src/agents/worker-launch.ts` 42–58: `--resume <transcriptPath>` i `--session-id <id> --fork-session --resume <cel>`; `$REPO/src/agents/daemon-protocol.ts` 159–167; agenci natywni `$REPO/src/tools/native/agents/turn.ts` 190 i agenci Code CLI `$REPO/src/tools/agents/runner.ts` 280 wywołują `--session-id <UUID>`, potem `--resume <session_id z wiersza init>` | `--session-id` pomijany: identyfikator agenta różny od identyfikatora sesji CLI |
| dziennik zdarzeń | potwierdzona | `$REPO/src/engine/engine.ts` 359–360 i 372–385: `events.jsonl` z ciągłą numeracją po wznowieniu | plik 644 zamiast 600 |
| hooki czytające transkrypt | nowa pozycja | `$REPO/src/hooks/danaco/control-base.ts` 142–158 i 234–240: hooki czytają `transcript_path` jako JSONL i szukają wpisów `type: "assistant"`; `$REPO/src/hooks/danaco/work-mode/session-role.ts` 222–245: rodzic rozwidlenia z pola `sessionId` pierwszych 400 wierszy; `$REPO/src/hooks/danaco/guards/transcript.ts` 85–110: maskowanie argumentów polecenia hasła w miejscu, wiersz po wierszu | `history.json` jest jednym obiektem: hooki nie widzą odpowiedzi, a zapis całości po turze przywraca zamaskowane znaki |

### 3.2 Zachowanie wzorcowe pierwowzoru

| Funkcja | Plik i wiersz w `$PROTO` | Zachowanie |
|---|---|---|
| typy wpisów i ich łączenie | `chunk-579w43z0.js` 17256–17306 | `user`, `assistant`, `system`, `attachment` należą do transkryptu; `custom-title`, `ai-title`, `tag`, `permission-mode`, `mode` obowiązują w ostatnim wpisie; `file-history-snapshot`, `last-prompt` są czyszczone na granicy kompakcji |
| pola wpisu rozmowy | `chunk-579w43z0.js` 23414–23426, 21374 | `parentUuid` (`null` dla granicy kompakcji), `logicalParentUuid`, `isSidechain`, `promptId`, `agentId`, `sessionId`, `cwd`, `version`, `gitBranch`, `entrypoint`, `userType` |
| migawka historii plików | `chunk-579w43z0.js` 23452–23461, 70648–70691 | `{type: "file-history-snapshot", messageId, snapshot: {messageId, trackedFileBackups, timestamp}, isSnapshotUpdate}`; najwyżej 100 migawek (`chunk-zfpk8qec.js` 208) |
| granica kompakcji | `chunk-579w43z0.js` 222734–222746 | `{type: "system", subtype: "compact_boundary", content: "Conversation compacted", level: "info", compactMetadata: {trigger, preTokens, userContext, messagesSummarized}, logicalParentUuid}`; następny wpis `user` ma `isCompactSummary: true` |
| koniec tury | `chunk-579w43z0.js` 222679–222691 | `{type: "system", subtype: "turn_duration", durationMs, messageCount, ...}` |
| tytuł | `chunk-579w43z0.js` 26785–26806, 22672–22681 | `{type: "custom-title", customTitle, sessionId}` z `/rename`, `{type: "last-prompt", lastPrompt, leafUuid, sessionId}` |
| liść po przewinięciu | `chunk-579w43z0.js` 23889–23905 | znacznik przewinięcia z `parentUuid: null` i wpis `last-prompt` z `leafUuid`, `explicit: true` |
| `--continue` | `chunk-37wf44s9.js` 2157; `chunk-579w43z0.js` 92417–92446; `chunk-n7hx0gm1.js` 2446–2450; `chunk-3pektcbx.js` 36054–36157 | najnowsza sesja katalogu roboczego z pominięciem sesji bez rozmowy, zastąpionych i należących do żywych sesji w tle; terminal bez sesji: `No conversation found to continue`; wydruk bez sesji: nowa sesja |
| `--resume` | `chunk-37wf44s9.js` 2158–2162; `chunk-hqvb5kwt.js` 29–32; `chunk-3pektcbx.js` 36195–36240, 36410–36420, 19235 | UUID, ścieżka `*.jsonl` albo tytuł; komunikaty błędów z rozdziału 2.2 |
| `--fork-session` | `chunk-37wf44s9.js` 2163–2167, 1414; `chunk-8a1kj8q6.js` 17–28 | nowa sesja zamiast przyjęcia identyfikatora wznawianej |
| `--session-id` | `chunk-37wf44s9.js` 2320; `chunk-gpzj9f67.js` 2375–2383, 4670–4671 | UUID; identyfikator zajęty i połączenie z wznowieniem bez rozwidlenia są odrzucane |
| `--resume-session-at`, `--resume-drops-turn` | `chunk-37wf44s9.js` 2209–2224; `chunk-3pektcbx.js` 36426–36456; `chunk-zsn3v3br.js` 354, 579–632 | ucięcie do wpisu; strażnik odcinanego zakresu |
| `--no-session-persistence` | `chunk-37wf44s9.js` 2206–2208; `chunk-gpzj9f67.js` 5218–5221 | wyłącznie z `--print` |
| `/resume`, `/branch`, `/fork` | `chunk-579w43z0.js` 87812–87828, 98919–98942; `chunk-ymfhbdg3.js` 160–200, 422–500 | `/resume [id albo wyszukiwanie]` z aliasem `/continue`; `/branch [nazwa]`: kopia łańcucha z `forkedFrom: {sessionId, messageUuid}`, tytuł `<tytuł> (Branch)` albo `(Branch N)`, przełączenie i komunikat `Branched conversation "<tytuł>". You are now in the new branch (session <nowy>). Use /resume <stary> to return to the original, or run \`claude -r <stary>\` in a new terminal.`; `/fork [prompt]`: kopia w nowej sesji, praca trwa w bieżącej |
| przywrócenie modelu | `chunk-8t93fzw8.js` 483–520 | model sesji przywracany, gdy model nie jest wskazany jawnie (flaga, zmienna, ustawienia) |
| tryb planu przy wznowieniu | `chunk-1anbvw5e.js` 171–181 | zapisany tryb `plan` wraca przy wznowieniu bez rozwidlenia; inne tryby pochodzą z flag i ustawień |
| przerwana tura | `chunk-579w43z0.js` 91120–91230, 91435–91470, 91770–91830, 91990–92050, 92155–92165; `chunk-0gs9z29h.js` 193–213 | klasy `none`, `interrupted_prompt`, `interrupted_turn`; wiadomość kontynuacji `Continue from where you left off.` (`CLAUDE_CODE_RESUME_PROMPT`); wynik zastępczy nierozstrzygniętego wywołania; limit wieku `CLAUDE_CODE_RESUME_INTERRUPTED_TURN_MAX_AGE_MS` (`0` bez limitu, wartość niepoprawna: 3600000 ms) |
| nieaktualne zgody | `chunk-3pektcbx.js` 14915–14960, 16220–16245 | zgoda czekająca w procesie zakończonym jest wycofywana wierszem `control_cancel_request`, a wywołanie nie zostaje wykonane |
| przewinięcie plików | `chunk-579w43z0.js` 70855–70897 | brak migawki: `The selected snapshot was not found`; brak przywróconych plików: `No files were restored: <N> files failed ...` |
| wygasanie przewijania | `chunk-3pektcbx.js` 22604–22660, 31770–31778; `chunk-128kpzv3.js` 799–807 | `rewind_conversation` przechowane dłużej niż 1800000 ms albo po `expires_at`: odpowiedź `{rewound: false, prefillText: null, precedingAssistantUuid: null, error: "expired", reason: "expired"}` |
| konflikt wznowienia sesji żywej | `chunk-qneac6qp.js` 3500–3520 | ponowne uruchomienie przez wznowienie sesji otwartej w innym procesie jest odrzucane |

### 3.3 Zapis transkryptu

| Warunek | Skutek |
|---|---|
| utworzenie sesji z zapisem | katalog sesji z prawami 0700; transkrypt otwarty do dopisywania z prawami 0600; pierwszy wpis `system`/`session_start` |
| wiadomość Operatora przyjęta przez hook (sygnał `turn_start`) | wpis `file-history-snapshot` tury, potem wpis `user` z `turn`, `origin: "operator"` |
| zdarzenie `LoopEvents.message` | dopisanie wszystkich wiadomości historii niezapisanych do tej chwili (wyniki narzędzi, doręczenia) |
| zdarzenie `LoopEvents.toolStart` | dopisanie wpisu `assistant` z blokami `tool_use` |
| wiadomość `user` zapisana i rozszerzona o kolejne bloki (doręczenia z `injectDeliveries`, `$REPO/src/engine/loop.ts` 205–216) | nowy wpis `user` z samymi dodanymi blokami, `parentUuid` równym `uuid` rozszerzonego wpisu; odczyt łączy kolejne wpisy `user` w jedną wiadomość |
| koniec tury (sygnał `turn_end`) | dopisanie niezapisanych wiadomości i wpisu `system`/`turn_duration` z `turn`, `end`, `durationMs`, `messageCount` |
| zdarzenie `compacted(preTokens)` | wpis `system`/`compact_boundary` z `parentUuid: null`, `logicalParentUuid` ostatniego wpisu, potem wpis `user` z `isCompactSummary: true` i treścią streszczenia |
| `/rename <tytuł>`, tytuł z hooka, tytuł gałęzi | wpis `custom-title` ze źródłem `user`, `hook`, `branch` |
| zmiana modelu (`setModel`) i start sesji | wpis `model` |
| zmiana trybu uprawnień | wpis `permission-mode` |
| przewinięcie, przywrócenie odciętej części, `--resume-session-at` | wpis `last-prompt` z `leafUuid`, `explicit: true`, `reason` (`rewind`, `restore`, `resume_at`) |
| pytanie o zgodę i odpowiedź | wpisy `permission-request` o stanach `asked`, `answered`, `withdrawn` |
| `--no-session-persistence` | żaden plik sesji nie powstaje; `record` i `sync` nie zapisują |

Zasady zapisu:

1. Plik transkryptu jest wyłącznie dopisywany (`open` z flagą `a`, prawa 0600, jeden `write` na wpis
   zakończony znakiem `\n`). Zapis nie przepisuje ani nie skraca pliku; wyjątkiem jest utworzenie pliku
   przy migracji (rozdział 3.5).
2. Zapis nie przechowuje pozycji w pliku między wpisami: zmiana wiersza w miejscu przez hook (maskowanie
   w `$REPO/src/hooks/danaco/guards/transcript.ts`) pozostaje w pliku.
3. Kolejny wpis rozmowy ma `parentUuid` równy `uuid` bieżącego liścia; po kompakcji liściem jest
   wpis streszczenia, po przewinięciu wpis wskazany w `last-prompt`.
4. Zapis rozpoznaje wiadomości zapisane przez tożsamość obiektu `MessageParam` i liczbę bloków
   zapisanych dla każdej wiadomości; wiadomości usunięte z historii przez `TurnDriver.cut` i
   `TurnDriver.truncate` są zgłaszane wywołaniem `store.cut(leafUuid, reason)`.
5. Wpis `user` z wynikami narzędzi ma `sourceToolAssistantUUID` równe `uuid` wpisu `assistant` z
   wywołaniami.
6. Wpis `assistant` zawiera pełny obiekt `Message` odpowiedzi i `requestId`.
7. Dziennik `events.jsonl` powstaje z prawami 0600 (zmiana `JsonlFileSink.append` w
   `$REPO/src/core/journal.ts`).

### 3.4 Odczyt transkryptu i łańcuch wpisów

| Krok | Działanie |
|---|---|
| 1 | odczyt wierszy; wiersz niebędący poprawnym JSON jest pomijany i liczony w polu `skippedLines` |
| 2 | liść: przejście wierszy w kolejności pliku; wpis rozmowy ustawia liść na swój `uuid`; wpis `last-prompt` z `explicit: true` ustawia liść na `leafUuid` |
| 3 | łańcuch: od liścia po `parentUuid` do wpisu z `parentUuid: null`; pętla albo brak rodzica kończy odczyt błędem `ERR_ENGINE_RESUME` z komunikatem `The saved conversation in <ścieżka> has a broken entry chain.` |
| 4 | wiadomości: wpisy `user` i `assistant` łańcucha od ostatniej granicy kompakcji; kolejne wpisy `user` łączą się w jedną wiadomość z blokami w kolejności zapisu; wpisy `system` nie wchodzą do wiadomości |
| 5 | tury: wiadomości Operatora osiągalne po `parentUuid` i `logicalParentUuid`; `endedAt` z `turn_duration`; `index` równy pozycji wiadomości w historii, `null` dla tur sprzed ostatniej kompakcji |
| 6 | metadane: ostatni `custom-title`, `model`, `permission-mode`; wszystkie `file-history-snapshot` i `permission-request` |
| 7 | tytuł: `customTitle` ostatniego `custom-title`; bez niego pierwsze 100 znaków pierwszej wiadomości Operatora z odstępami zwiniętymi do spacji |
| 8 | `lastActivity`: `timestamp` ostatniego wpisu rozmowy |

### 3.5 Migracja pliku history.json

| Warunek | Skutek |
|---|---|
| katalog sesji ma `history.json` w wersji 1 i nie ma transkryptu | utworzenie pliku `transcript.jsonl.tmp` (0600), zapis wpisów, `fsync`, zmiana nazwy na `transcript.jsonl`; `history.json` pozostaje bez zmian |
| `history.json` z inną wersją albo bez tablicy `messages` | błąd `ERR_ENGINE_RESUME`: `The saved conversation in <ścieżka> has an unsupported format.`, kod wyjścia 1 |
| transkrypt istnieje | `history.json` nie jest czytany |

Odwzorowanie: `session_start` z `transition: "migrated"`, `source: "history.json"`, `cwd`, `model` i
`timestamp` równym `savedAt`; każda wiadomość `messages[i]` jako wpis `user` albo `assistant` z nowym
`uuid` i łańcuchem w kolejności tablicy; wiadomość z indeksu `turns[k].index` dostaje `turn` i
`origin: "operator"`; tura z `endedAt` różnym od `null` dostaje wpis `turn_duration` z `end:
"completed"`; wpis `model` z pola `model`. Znaczniki czasu wpisów: `savedAt`.

### 3.6 Otwarcie sesji

| `SessionLaunch` | Warunek | Skutek |
|---|---|---|
| `new` bez `sessionId` | — | nowy UUID v4, katalog `$ROOT/<id>`, zdarzenie `session.identified` |
| `new` z `sessionId` | katalog nie istnieje | katalog `$ROOT/<sessionId>` |
| `new` z `sessionId` | katalog istnieje | błąd `Error: Session ID <id> is already in use.`, kod 1, brak zmian w katalogu |
| `resume` po `sessionId` | `$ROOT/<id>` istnieje i ma transkrypt albo `history.json` | wczytanie, zdarzenie `session.transitioned` z `kind: "resume"`, `fromId` = `toId` = id |
| `resume` po `sessionId` | brak katalogu albo plików | błąd `No conversation found with session ID: <id>`, kod 1, żaden katalog nie powstaje |
| `resume` po `path` | plik `*.jsonl` istnieje | identyfikator sesji z pola `sessionId` wpisu `session_start`; zapis dopisuje do tego pliku |
| `resume` z `fork: true` | — | nowy katalog `$ROOT/<newSessionId albo nowy UUID>`; `session_start` z `transition: "fork"` (po `/branch`: `"branch"`, opcja `transition` w `SessionStoreOptions`), `parentSessionId`, `parentLeafUuid`; kopia wpisów łańcucha z polami źródłowymi `uuid` i `sessionId` oraz polem `forkedFrom: {sessionId, messageUuid}`; jądro sesji docelowej przez `ImagePort.fork` (rozdział 3.11); transkrypt źródłowy bez zmian |
| `resume` z `resumeAt` | wpis istnieje w łańcuchu | wpis `last-prompt` z `leafUuid` = `resumeAt`, `reason: "resume_at"` |
| `resume` z `dropsTurn` | odcinany zakres po `resumeAt` spełnia warunki | otwarcie jak wyżej |
| `resume` z `dropsTurn` | warunek niespełniony | błąd z powodem: `declared turn id is not a UUID: <uuid>`, `range does not start with the declared turn prompt`, `declared turn id names a non-prompt user entry`, `range contains a compaction summary`, `range contains a user entry not attributable to the declared turn`, `range contains an unrecognized entry`; kod 1 |
| `persist: false` | — | jądro sesji na dzienniku w pamięci; brak plików |

Wybór sesji dla `--continue` (zakres `flags`, `$REPO/src/session/locate.ts`): katalogi `$ROOT/*` z
transkryptem albo `history.json`, których wpis `session_start` (albo pole `cwd` pliku `history.json`)
ma `cwd` równe ścieżce kanonicznej katalogu roboczego; pominięte są sesje bez wiadomości Operatora,
sesje o `sessionKind` różnym od `interactive` i sesje z blokadą żywego procesu innego niż bieżący;
wybór: największy `lastActivity`, przy równości największy czas modyfikacji transkryptu.

### 3.7 Przerwana tura i nieaktualne zgody

Klasyfikacja ogona łańcucha po wczytaniu (zakres `inSession`, `$REPO/src/session/resume.ts`):

| Ostatni wpis rozmowy łańcucha | Wpis `turn_duration` po nim | Klasa | Ogon (`tail`) |
|---|---|---|---|
| dowolny | jest | `none` | — |
| `assistant` bez bloków `tool_use` | brak | `none` | `reply` |
| `user`, wiadomość Operatora bez odpowiedzi | brak | `interrupted_prompt` | — |
| `assistant` z blokami `tool_use` bez wyników | brak | `interrupted_turn` | `unresolved_call` |
| `user` z wynikami narzędzi | brak | `interrupted_turn` | `tool_result` |
| `user` z doręczeniem zdarzeń (`origin: "delivery"`) | brak | `interrupted_turn` | `task_notification` |
| `user` ze streszczeniem kompakcji | brak | `none` | `compact_summary` |

| Warunek | Skutek |
|---|---|
| wywołanie `tool_use` bez wyniku, z wpisem `permission-request` o stanie `asked` bez `answered` | wynik zastępczy `is_error: true` o treści `[Tool call not completed: an approval request expired with no answer, so the action awaiting approval did not run. Nobody refused it, so this is not the user's decision; ask again if it is still needed.]`; wpis `permission-request` ze stanem `withdrawn` |
| inne wywołanie `tool_use` bez wyniku w sesji wznawianej | wynik zastępczy `is_error: true` o treści `[Tool call interrupted: the session ended before this call's result was recorded, so its outcome is unknown. Check whether it took effect before relying on it or running it again.]` |
| wywołanie bez wyniku w sesji rozwidlonej, zapisane przez sesję źródłową | wynik zastępczy o treści `[Tool call result not in this copy: this session was copied from another session before that session recorded this call's result. The call may have finished there, may still be running there, or may never have run. Check whether it took effect before relying on it or running it again.]` |
| tryb usługi, wpis `permission-request` `asked` bez `answered` | po wierszu `init` wiersz `{"type":"control_cancel_request","request_id":"<requestId>"}` |
| `DANACO_ENGINE_RESUME_INTERRUPTED_TURN_MAX_AGE_MS` > 0 i wiek ostatniego wpisu rozmowy ≥ limit | klasa bez kontynuacji: `stale: true`; wyniki zastępcze są dodawane |
| `interrupted_turn` bez `stale` | historia kończy się wiadomością `user` z `isMeta: true`, `origin: "continuation"` i treścią `DANACO_ENGINE_RESUME_PROMPT` |
| `interrupted_prompt` bez `stale` | niezakończona wiadomość Operatora zostaje w historii jako ostatnia |
| terminal albo usługa, klasa przerwana bez `stale` | tura kontynuacji rusza po banerze (terminal) albo po wierszu `init` (usługa) przed odczytem nowego wejścia |
| wydruk z treścią wiadomości, klasa przerwana bez `stale` | treść wiadomości dołącza do ostatniej wiadomości `user` historii; jedna tura |
| każde wznowienie | wpis `system`/`session_resumed` z `interruption`, `tail`, `stale`, `ageMinutes`, `continued` |

Zadania w tle utracone przy końcu procesu zgłasza sesja narzędzi natywnych po `native.attach()`
(`$REPO/src/engine/engine.ts` 524); zachowanie pozostaje bez zmian.

### 3.8 Model i tryb uprawnień przy wznowieniu

| Warunek | Model sesji |
|---|---|
| flaga `--model` | wartość flagi |
| zmienna `DANACO_ENGINE_MODEL` niepusta w środowisku albo w ustawieniach | wartość zmiennej |
| wpis `model` w transkrypcie | model z ostatniego wpisu `model` |
| transkrypt bez wpisu `model` (migracja: pole `model`) | model z migracji |
| brak powyższych | `danaco-haiku-4-5` (wartość domyślna klucza `MODEL` w `$REPO/src/engine/keys.ts`) |

| Warunek | Tryb uprawnień |
|---|---|
| wznowienie bez rozwidlenia, ostatni wpis `permission-mode` ma `plan`, tryb nie jest wskazany flagą `--permission-mode` | `plan` |
| pozostałe przypadki | tryb z flag i ustawień; zgody udzielone w poprzednim procesie (reguły zakresu sesji) nie są przywracane |

### 3.9 Przewijanie rozmowy i plików

| Wejście | Skutek |
|---|---|
| `/rewind` bez argumentów | wykaz tur: numer, pierwszy wiersz wiadomości Operatora, czas, punkt kontrolny sprzed tury (`cp-0` dla tury 1, punkt automatyczny tury N−1 dla tury N) |
| `/rewind <tura> [both\|conversation\|code]` (domyślnie `both`), terminal | podgląd `SessionRewind action=preview turn=<tura>`; pytanie `Rewind to turn <tura>? [y/N] `; po `y`: pliki przez `SessionCheckpoint action=restore checkpoint_id=<punkt>` (podgląd z `plan_id`, potem wykonanie), rozmowa przez `ConversationControl.truncate(<tura>)`; wiersz wejścia wypełniony treścią wiadomości tury |
| `/rewind <tura> [tryb]`, usługa | wykonanie bez pytania; wiersz `local_command_output` z wynikiem |
| `rewind_conversation` z `target_message_uuid` wiadomości Operatora | odcięcie od tury tej wiadomości; odpowiedź `{"rewound": true, "prefillText": "<treść>", "precedingAssistantUuid": "<uuid albo null>"}` |
| `rewind_conversation` z `target_message_uuid` wpisu `user` z wynikami narzędzi | `{"rewound": false, "prefillText": null, "precedingAssistantUuid": null, "error": "target splits a tool call", "reason": "target_splits_tool_call"}` |
| brak wpisu | `reason: "target_not_found"`, `error: "target not found"` |
| trwająca tura | `reason: "turn_running"`, `error: "turn running"` |
| `expires_at` (ISO 8601 albo liczba ms od epoki) przed chwilą wykonania | `reason: "expired"`, `error: "expired"` |
| od odczytu wiersza żądania do wykonania minęło więcej niż `DANACO_ENGINE_REWIND_REQUEST_MAX_AGE_MS` | `reason: "expired"`, `error: "expired"` |
| `expires_at` nieczytelne | pole pomijane |
| `rewind_files` z `user_message_id` i `dry_run: true` | podgląd `SessionCheckpoint action=restore` punktu sprzed tury wiadomości; odpowiedź z listą plików |
| `rewind_files` bez `dry_run` | wykonanie przywrócenia; brak punktu: błąd `The selected snapshot was not found`; brak przywróconych plików: `No files were restored: <N> files failed` |
| `/retry`, `/rewind-change` | bez zmian: `SessionRewind action=retry` i `action=change` przez kanał Operatora |

Zasady:

1. Odcięcie rozmowy nie usuwa wpisów z pliku: zapis dodaje `last-prompt` z `leafUuid` równym wpisowi
   przed wiadomością tury; przy odcięciu od tury 1 liściem jest wpis `session_start`.
2. `ConversationControl.truncate` zwraca w polu `branch` `uuid` liścia sprzed odcięcia;
   `ConversationControl.restore(branch)` przyjmuje `uuid` liścia i dodaje `last-prompt` z
   `reason: "restore"`. Pliki `branches/branch-*.json` wskazane w rejestrze prób `SessionRewind` sesji
   zapisanych w `history.json` są przy `restore` dopisywane jako nowe wpisy łańcucha; nowe pliki w
   katalogu `branches` nie powstają.
3. Jądro sesji: `history.forkAt` z `turnId` ostatniej zachowanej tury (lista zachowanych tur z
   `replayUpTo`), następnie `history.undo` dla każdej odciętej tury.
4. Przewinięcie plików korzysta wyłącznie z magazynu `SessionCheckpoint`; Code CLI nie tworzy
   własnych kopii plików.

### 3.10 Polecenia sesji w trakcie rozmowy

| Polecenie | Terminal | Usługa |
|---|---|---|
| `/resume` | wykaz 20 najnowszych sesji katalogu roboczego: identyfikator, tytuł, czas ostatniej aktywności | ten sam wykaz w `local_command_output` |
| `/resume <id\|tytuł>` | zamknięcie bieżącego obiektu `Engine` (`booted.shutdown`), otwarcie sesji z `SessionLaunch` `resume`, nowy baner `Resumed session <id> (<tytuł>).` | zamknięcie obiektu `Engine`, otwarcie wskazanej sesji, nowy wiersz `system`/`init` z nowym `session_id` |
| `/resume` z nieznaną wartością | `No conversation found with session ID: <wartość>` | ten sam tekst, wynik `is_error: true` |
| `/fork [prompt]` | rozwidlenie bez przełączenia: `Forked conversation into session <nowy>. Resume it with: /resume <nowy>`; z `prompt`: nowa sesja startuje w tle przez `--resume <nowy> -p <prompt>` | to samo |
| `/branch [tytuł]` | rozwidlenie z przełączeniem; tytuł `<tytuł>` albo `<tytuł sesji> (Branch)`, przy zajętym tytule `(Branch N)` z najmniejszym wolnym N ≥ 2; komunikat `Branched conversation "<tytuł>". You are now in the new branch (session <nowy>). Use /resume <stary> to return to the original, or run danaco-code -r <stary> in a new terminal.` | rozwidlenie z przełączeniem i nowym wierszem `init` |
| `/rename <tytuł>` | wpis `custom-title` ze źródłem `user` | to samo |

### 3.11 Tożsamość sesji w rdzeniu i dziennik zdarzeń

| Warunek | Skutek |
|---|---|
| otwarcie sesji z zapisem | `SessionKernel(sessionId, new EventBus(journal, clock, ...), resolveCoreConfig(env))` na tym samym obiekcie dziennika co `recordUsage`; rejestracja `sessionIdentityStore` i `historyStore` |
| nowa sesja | komenda `session.identify` z UUID sesji (prefiks `session-` z `SESSION_ID_PREFIX` nie dotyczy sesji Code CLI) i `session.setProject` z `cwd` |
| wznowienie | `journal.load()`; z obrazem (`ImagePort.latest`): `restoreImage` i powtórzenie zdarzeń o `seq` większym niż `image.seq`; bez obrazu: `kernel.replay(journal.replay())`; komenda `session.transition` z `kind: "resume"`, `nextId` = id |
| rozwidlenie (`ImagePort.fork`, zakres `agents-identity`) | stan tożsamości sesji docelowej `forkOf(stan rodzica, newId)` (`kind: "fork"`, `parentId` = identyfikator rodzica, `rootId` rodzica); obraz `buildImage` z blobów rodzica z blobem magazynu `session` zastąpionym tym stanem, zapis w `$ROOT/<newId>/images`; `restoreImage` w jądrze sesji docelowej; zdarzenie `session.image` z `{imageHash, parentSessionId}` jako pierwszy wiersz dziennika sesji docelowej; zakres `transcript` wywołuje port w `openSessionStore` |
| tura | `history.beginTurn` z `turnId` = `uuid` wiadomości Operatora, `history.attachRequest` z `requestId` odpowiedzi, `history.endTurn` po `turn_end`, `history.markCompacted` po kompakcji |
| obraz sesji (zakres `agents-identity`) | `kernel.snapshot(contentStore)` co `DANACO_SNAPSHOT_EVERY_N_TURNS` tur, przy rozwidleniu i przy zamknięciu; wznowienie odtwarza stan z najnowszego obrazu (`restoreImage`) i powtarza zdarzenia o `seq` większym niż `image.seq` |
| zgodność | liczba tur `historyStore` równa liczbie rekordów `TurnRecord` po wznowieniu; `kernel.invariants().ok` = `true` |

### 3.12 Kompakcja

Kompakcję wyzwala `$REPO/src/engine/loop.ts` 195–202 bez zmian. Zapis transkryptu reaguje na zdarzenie
`compacted(preTokens)` przekazane przez `TurnDriver` (`$REPO/src/engine/turns.ts` 286–290) i gospodarza
w `$REPO/src/engine/engine.ts` 506: wpis `compact_boundary` z `compactMetadata: {trigger: "auto",
preTokens, messagesSummarized}`, gdzie `messagesSummarized` to liczba wiadomości łańcucha przed
kompakcją, oraz wpis streszczenia. Odczyt po kompakcji wczytuje wyłącznie streszczenie i dalsze wpisy.

### 3.13 Sesje agentów

| Warunek | Skutek |
|---|---|
| agent startuje proces Code CLI z `--session-id <UUID>` | sesja `$ROOT/<UUID>`; wiersz `init` z `session_id` = UUID; pole `cliSession` rekordu agenta równe identyfikatorowi agenta |
| kolejna tura agenta z `--resume <cliSession>` | ta sama sesja, ten sam transkrypt |
| `buildWorkerArgs` z `transcriptPath` | `--resume <ścieżka transcript.jsonl>` |
| `launch.mode: "resume"` z `fork: true` | `--session-id <dispatch.sessionId> --fork-session --resume <cel>`: nowa sesja o identyfikatorze zlecenia |
| wznowienie sesji z blokadą żywego procesu, bez `--fork-session` | `Error: Session <id> is open in process <pid>.`, kod 1; ponowne uruchomienie procesu roboczego przez wznowienie zwraca stan `resume_session_live_elsewhere` |
| proces Code CLI uruchomiony przez agenta | wpis `session_start` z `sessionKind` z `detectSessionKind` (`$REPO/src/agents/sessions.ts`) i `parentSessionId` ze zmiennej `DANACO_PARENT_SESSION` (ustawianej przez launcher w `$REPO/src/launcher/session.ts` 174), gdy jest ustawiona |

### 3.14 Komunikaty i kody wyjścia

| Kod | Warunek | Komunikat na standardowe wyjście błędów (wydruk, terminal) albo w wierszu `result` (usługa) |
|---|---|---|
| 0 | tura zakończona, `/exit` | — |
| 1 | brak sesji o identyfikatorze | `No conversation found with session ID: <id>` |
| 1 | terminal, `--resume` sesji innego katalogu roboczego | `This conversation is from a different directory.` i polecenie wznowienia w katalogu sesji |
| 1 | terminal, `--resume` bez sesji do wyboru | `No conversations found to resume.` |
| 1 | terminal, `--continue` bez sesji | `No conversation found to continue` |
| 1 | `--session-id` zajęty | `Error: Session ID <id> is already in use.` |
| 1 | `--session-id` nie jest UUID | `Error: Invalid session ID. Must be a valid UUID.` |
| 1 | `--session-id` z wznowieniem bez rozwidlenia | `Error: --session-id can only be used with --continue or --resume if --fork-session is also specified.` |
| 1 | `--no-session-persistence` poza wydrukiem | `Error: --no-session-persistence can only be used with --print mode.` |
| 1 | `--resume-session-at` bez wpisu | `No message found with message.uuid of: <uuid>` |
| 1 | strażnik `--resume-drops-turn` | `Resume rejected by --resume-drops-turn: resuming at <at> would discard entries not attributable to turn <uuid>: <powód>` |
| 1 | sesja otwarta w innym procesie | `Error: Session <id> is open in process <pid>.` |
| 1 | uszkodzony łańcuch albo nieznany format | `The saved conversation in <ścieżka> has a broken entry chain.` albo `The saved conversation in <ścieżka> has an unsupported format.` |
| 2 | wydruk bez treści wiadomości | `No message given: pass it with -p, as arguments or on standard input.` |

---

## 4. Pliki i formaty

### 4.1 Pliki sesji

Konto i grupa plików: konto uruchamiające Code CLI i jego grupa podstawowa.

| Ścieżka | Tryb | Format | Rola |
|---|---|---|---|
| `$ROOT` | 0700 | katalog | katalogi sesji |
| `$ROOT/<id>` | 0700 | katalog albo dowiązanie do `DANACO_ENGINE_SESSION_DIR` | katalog sesji |
| `$ROOT/<id>/transcript.jsonl` | 0600 | JSONL, UTF-8, separator `\n` | transkrypt |
| `$ROOT/<id>/events.jsonl` | 0600 | JSONL, UTF-8, separator `\n`, obiekt `EnvelopedEvent` w wierszu | dziennik zdarzeń jądra sesji i zużycia |
| `$ROOT/<id>/history.json` | 0600 | JSON, wersja 1 | zapis sesji w formacie sprzed transkryptu JSONL; wyłącznie odczyt przy migracji |
| `$ROOT/<id>/images/<hash>.json` | 0600 | JSON, kanoniczny | bloby i obrazy `SessionImage` jądra sesji |
| `$ROOT/<id>/session.lock` | 0600 | JSON w jednym wierszu | blokada procesu otwierającego sesję |

### 4.2 Format transkryptu

Pola wpisów rozmowy:

| Pole | Typ | Wpisy | Opis |
|---|---|---|---|
| `type` | string | wszystkie | `user`, `assistant`, `system` albo typ metadanych |
| `uuid` | string, UUID v4 | rozmowa | identyfikator wpisu |
| `parentUuid` | string UUID albo `null` | rozmowa | `uuid` poprzedniego wpisu łańcucha; `null` w `session_start` i `compact_boundary` |
| `logicalParentUuid` | string UUID | `compact_boundary` | `uuid` ostatniego wpisu przed kompakcją |
| `sessionId` | string UUID | wszystkie | sesja zapisująca wpis; wpisy skopiowane przy rozwidleniu zachowują wartość sesji źródłowej |
| `timestamp` | string ISO 8601 UTC z milisekundami | rozmowa, metadane | czas zapisu |
| `cwd` | string, ścieżka bezwzględna | rozmowa | katalog roboczy |
| `version` | string | rozmowa | wersja Code CLI (`1.1.0`) |
| `isSidechain` | boolean | rozmowa | `false` |
| `message` | obiekt `MessageParam` (`user`) albo `Message` (`assistant`) | `user`, `assistant` | treść w formacie API |
| `turn` | integer ≥ 1 | wiadomość Operatora | numer tury |
| `origin` | `operator`, `delivery`, `continuation` | `user` | źródło wiadomości |
| `isMeta` | boolean | `user`, `system` | wpis techniczny |
| `isCompactSummary` | `true` | `user` po kompakcji | streszczenie |
| `sourceToolAssistantUUID` | string UUID | `user` z `tool_result` | wpis `assistant` z wywołaniami |
| `requestId` | string | `assistant` | nagłówek `request-id` odpowiedzi |
| `forkedFrom` | `{sessionId, messageUuid}` | kopia przy rozwidleniu | źródło wpisu |

Podtypy `system`:

| `subtype` | Pola dodatkowe |
|---|---|
| `session_start` | `transition` (`new`, `fork`, `branch`, `migrated`), `entrypoint` (`terminal`, `print`, `service`), `sessionKind`, `model`, `parentSessionId`, `parentLeafUuid`, `source` |
| `turn_duration` | `turn`, `end` (`completed`, `max_turns`, `aborted`, `failed`), `durationMs`, `messageCount` |
| `compact_boundary` | `content`, `level`, `compactMetadata: {trigger, preTokens, messagesSummarized}` |
| `session_resumed` | `interruption` (`none`, `interrupted_prompt`, `interrupted_turn`), `tail`, `stale`, `ageMinutes`, `continued` |

Wpisy metadanych:

| `type` | Pola | Łączenie |
|---|---|---|
| `custom-title` | `customTitle`, `source` (`user`, `hook`, `branch`), `sessionId`, `timestamp` | ostatni |
| `last-prompt` | `leafUuid`, `explicit: true`, `reason` (`rewind`, `restore`, `resume_at`), `lastPrompt`, `sessionId`, `timestamp` | ostatni |
| `file-history-snapshot` | `messageId` (`uuid` wiadomości Operatora), `snapshot: {messageId, turn, checkpointTurn, tool: "SessionCheckpoint", timestamp}`, `isSnapshotUpdate: false`; `checkpointTurn` = 0 oznacza `cp-0`, N oznacza punkt automatyczny tury N | suma |
| `model` | `model`, `sessionId`, `timestamp` | ostatni |
| `permission-mode` | `permissionMode`, `sessionId`, `timestamp` | ostatni |
| `permission-request` | `requestId`, `toolUseId`, `tool`, `state` (`asked`, `answered`, `withdrawn`), `sessionId`, `timestamp` | suma |

Przykład pliku (sesja z jedną turą z wywołaniem narzędzia):

```json
{"type":"system","subtype":"session_start","uuid":"5f0c2b7e-1d2a-4c55-9d1e-0a6b9c3e2f10","parentUuid":null,"sessionId":"641d546c-f7d9-4991-8d67-c6c6348f9cd2","timestamp":"2026-11-20T02:07:49.812Z","cwd":"/danaco-nexus/danaco-projects/przyklad","version":"1.1.0","isSidechain":false,"isMeta":true,"transition":"new","entrypoint":"terminal","sessionKind":"interactive","model":"danaco-haiku-4-5"}
{"type":"model","model":"danaco-haiku-4-5","sessionId":"641d546c-f7d9-4991-8d67-c6c6348f9cd2","timestamp":"2026-11-20T02:07:49.813Z"}
{"type":"file-history-snapshot","messageId":"a1b2c3d4-0000-4000-8000-000000000001","snapshot":{"messageId":"a1b2c3d4-0000-4000-8000-000000000001","turn":1,"checkpointTurn":0,"tool":"SessionCheckpoint","timestamp":"2026-11-20T02:07:50.001Z"},"isSnapshotUpdate":false}
{"type":"user","uuid":"a1b2c3d4-0000-4000-8000-000000000001","parentUuid":"5f0c2b7e-1d2a-4c55-9d1e-0a6b9c3e2f10","sessionId":"641d546c-f7d9-4991-8d67-c6c6348f9cd2","timestamp":"2026-11-20T02:07:50.002Z","cwd":"/danaco-nexus/danaco-projects/przyklad","version":"1.1.0","isSidechain":false,"turn":1,"origin":"operator","message":{"role":"user","content":"run the tool"}}
{"type":"assistant","uuid":"a1b2c3d4-0000-4000-8000-000000000002","parentUuid":"a1b2c3d4-0000-4000-8000-000000000001","sessionId":"641d546c-f7d9-4991-8d67-c6c6348f9cd2","timestamp":"2026-11-20T02:07:50.120Z","cwd":"/danaco-nexus/danaco-projects/przyklad","version":"1.1.0","isSidechain":false,"requestId":"request-1","message":{"id":"msg-1","type":"message","role":"assistant","model":"m","content":[{"type":"tool_use","id":"call-1","name":"Bash","input":{"command":"echo test"}}],"stop_reason":"tool_use","stop_sequence":null,"usage":{"input_tokens":1,"output_tokens":2}}}
{"type":"user","uuid":"a1b2c3d4-0000-4000-8000-000000000003","parentUuid":"a1b2c3d4-0000-4000-8000-000000000002","sessionId":"641d546c-f7d9-4991-8d67-c6c6348f9cd2","timestamp":"2026-11-20T02:07:50.130Z","cwd":"/danaco-nexus/danaco-projects/przyklad","version":"1.1.0","isSidechain":false,"sourceToolAssistantUUID":"a1b2c3d4-0000-4000-8000-000000000002","message":{"role":"user","content":[{"type":"tool_result","tool_use_id":"call-1","content":"work-1 (wynik nadejdzie zdarzeniem doręczenia)"}]}}
{"type":"assistant","uuid":"a1b2c3d4-0000-4000-8000-000000000004","parentUuid":"a1b2c3d4-0000-4000-8000-000000000003","sessionId":"641d546c-f7d9-4991-8d67-c6c6348f9cd2","timestamp":"2026-11-20T02:07:50.240Z","cwd":"/danaco-nexus/danaco-projects/przyklad","version":"1.1.0","isSidechain":false,"requestId":"request-2","message":{"id":"msg-2","type":"message","role":"assistant","model":"m","content":[{"type":"text","text":"report 2"}],"stop_reason":"end_turn","stop_sequence":null,"usage":{"input_tokens":1,"output_tokens":2}}}
{"type":"system","subtype":"turn_duration","uuid":"a1b2c3d4-0000-4000-8000-000000000005","parentUuid":"a1b2c3d4-0000-4000-8000-000000000004","sessionId":"641d546c-f7d9-4991-8d67-c6c6348f9cd2","timestamp":"2026-11-20T02:07:50.250Z","cwd":"/danaco-nexus/danaco-projects/przyklad","version":"1.1.0","isSidechain":false,"isMeta":true,"turn":1,"end":"completed","durationMs":248,"messageCount":4}
```

Wpis `turn_duration` należy do łańcucha (`parentUuid`, `uuid`); kolejna wiadomość Operatora ma
`parentUuid` równy jego `uuid`. Odczyt wiadomości pomija wpisy `system`.

### 4.3 Zdarzenia dziennika events.jsonl

Wiersz: obiekt `EnvelopedEvent` (`seq`, `logicalTs`, `wallTs`, `sessionId`, `type`, `payload`,
`actor`, opcjonalnie `requestId`, `causedBy`, `correlationId`). Numer `seq` rośnie o 1 w całym pliku,
także po wznowieniu.

| `type` | `payload` | Źródło |
|---|---|---|
| `session.identified` | `{id, parentId}` | otwarcie nowej sesji |
| `session.project.changed` | `{project: {originalCwd, projectRoot, cwd}}` | otwarcie sesji |
| `session.transitioned` | `{kind, fromId, toId, earlierIdsLimit, setCurrentAsParent}` | wznowienie (`resume`), przejście do gałęzi w tym samym procesie (`branch`) |
| `session.image` | `{imageHash, parentSessionId}` | obraz jądra sesji zapisany w `$ROOT/<id>/images`; magazyny stanu pomijają to zdarzenie |
| `history.turn.begun` | `{turnId}` | początek tury |
| `history.request.attached` | `{turnId, requestId}` | odpowiedź modelu |
| `history.turn.ended` | `{turnId, retentionLimit}` | koniec tury |
| `history.turn.compacted` | `{turnId}` | kompakcja |
| `history.forked` | `{turnId, branchId, replay}` | przewinięcie |
| `history.undone` | `{turnId}` | przewinięcie, każda odcięta tura |
| `usage.settled` | `{requestId, model, modelCode, attempt, usage}` | `recordUsage`, bez zmian |

Przykład wiersza:

```json
{"sessionId":"641d546c-f7d9-4991-8d67-c6c6348f9cd2","type":"session.transitioned","payload":{"kind":"resume","fromId":"641d546c-f7d9-4991-8d67-c6c6348f9cd2","toId":"641d546c-f7d9-4991-8d67-c6c6348f9cd2","earlierIdsLimit":8,"setCurrentAsParent":false},"actor":"system","seq":7,"logicalTs":7,"wallTs":1795140470071}
```

### 4.4 Plik blokady sesji

Format: `{"pid": <liczba>, "startedAt": "<ISO 8601>", "hostname": "<nazwa>", "sessionId": "<UUID>"}`.
Utworzenie z flagą `wx` przy otwarciu sesji z zapisem; usunięcie przy `close()`. Blokada z
`pid` procesu nieistniejącego (`process.kill(pid, 0)` z błędem `ESRCH`) albo z innym `hostname` niż
bieżący jest zastępowana.

---

## 5. Polecenia

### 5.1 Wywołania Code CLI

Katalog roboczy poleceń: `/danaco-nexus/danaco-projects/danaco-code-worktrees/session`.

| Polecenie | Kody wyjścia | Skutek |
|---|---|---|
| `bun src/cli.ts` | 0 po `/exit` albo końcu wejścia, 1 przy błędzie startu | sesja interaktywna (terminal) |
| `bun src/cli.ts -p "<treść>"` | 0 tura zakończona, 1 inny koniec tury, 2 brak treści | jedna tura w trybie wydruku |
| `bun src/cli.ts --resume <UUID>` | 0, 1 brak sesji | sesja interaktywna z wczytaną rozmową |
| `bun src/cli.ts --resume /danaco-nexus/danaco-cache/accounts/danaco-official/tmp/s/<UUID>/transcript.jsonl -p "<treść>"` | 0, 1 | tura w sesji wskazanego pliku |
| `bun src/cli.ts -c -p "<treść>"` | 0, 1 | tura w najnowszej sesji katalogu roboczego albo w nowej sesji |
| `bun src/cli.ts --continue` | 0, 1 brak sesji | sesja interaktywna najnowszej sesji katalogu roboczego |
| `bun src/cli.ts --resume <UUID> --fork-session -p "<treść>"` | 0, 1 | tura w nowej sesji z kopią rozmowy |
| `bun src/cli.ts --session-id <UUID> -p "<treść>"` | 0, 1 identyfikator zajęty albo niepoprawny | nowa sesja o podanym identyfikatorze |
| `bun src/cli.ts --resume <UUID> --resume-session-at <uuid wpisu> --resume-drops-turn <uuid wiadomości> -p "<treść>"` | 0, 1 | tura po ucięciu rozmowy do wpisu |
| `bun src/cli.ts --no-session-persistence -p "<treść>"` | 0, 1 bez `-p` | tura bez plików sesji |
| `bun src/cli.ts --input-format stream-json --output-format stream-json --verbose --resume <UUID>` | 0, 1 | tryb usługi z flagami sesji |

### 5.2 Polecenia ukośnikowe

| Polecenie | Argumenty | Efekt (`CommandEffect`) | Zakres |
|---|---|---|---|
| `/resume` (alias `/continue`) | `[id\|tytuł]` | `{kind: "resume", sessionId?: string}` | `inSession` |
| `/fork` | `[prompt]` | `{kind: "fork", prompt?: string}` | `inSession` |
| `/branch` | `[tytuł]` | `{kind: "branch", title?: string}` | `inSession` |
| `/rewind` (alias `/undo`) | `[tura] [both\|conversation\|code]` | `{kind: "rewind", turn?: number, mode?: "both" \| "conversation" \| "code"}` | `inSession` |
| `/rename` | `<tytuł>` | `{kind: "rename", title}` | `inSession` |

Alias `/checkpoint` pierwowzoru dla `/rewind` nie jest nadawany: nazwa `/checkpoint` należy do
polecenia Operatora narzędzia `SessionCheckpoint` (`$REPO/src/commands/builtin/operator.ts` 99–115).

### 5.3 Żądania sterujące trybu usługi

| Podtyp | Pola żądania | Odpowiedź | Zakres |
|---|---|---|---|
| `rewind_conversation` | `target_message_uuid`, `last_seen_user_message_uuid`, `expires_at`, `allow_summarized_target`, `allow_assistant_target` | sukces z `{rewound, prefillText, precedingAssistantUuid, error?, reason?}` (rozdział 3.9); `target_message_uuid` niebędące napisem: błąd `rewind_conversation: target_message_uuid must be a string` | `inSession` |
| `rewind_files` | `user_message_id`, `dry_run` | sukces z `{canRewind, filesChanged, error?}` | `inSession` |
| `control_cancel_request` (wiersz wyjścia) | `request_id` | wycofanie pytania o zgodę z procesu zakończonego | `inSession` |

Identyfikator `uuid` wiersza `user` klienta usługi jest identyfikatorem wpisu wiadomości Operatora w
transkrypcie; `target_message_uuid` wskazuje ten identyfikator.

### 5.4 Test runner sesji

Plik `$REPO/tests/session/cli-runner.ts`:

| Funkcja | Wejście | Wynik |
|---|---|---|
| `openSandbox(script?)` | scenariusz bramy `(body, index) => Reply`; domyślnie odpowiedź `reply <N>` | katalogi `root`, `home`, `cwd`, `sessionsRoot` w `$TMPDIR/danaco-session-*`, środowisko z `DANACO_CODE_CLI_HOOK=off`, `DANACO_AUTH_API_KEY=test-key`, `DANACO_AUTH_API_URL` zaślepki, `DANACO_ENGINE_SESSIONS_ROOT`; `close()` zatrzymuje zaślepkę i usuwa katalogi |
| `runCli(sandbox, args, options?)` | argumenty, `stdin`, `env`, `cwd`, `timeoutMs` (domyślnie 60000) | `{code, stdout, stderr}` procesu `bun src/cli.ts` |
| `runService(sandbox, args, rows, options?)` | wiersze wejścia JSON | `{code, stdout, stderr, rows}`; `rows` bez `stream_event` i `operator_event` |
| `runTerminal(sandbox, args, lines, options?)` | wiersze terminala; ostatni kończy sesję | `{code, stdout, stderr}`; proces pod `script -qec` z pseudoterminalem; kolejny wiersz trafia po kolejnym znaku zachęty `\n> ` |
| `screen(text)` | wyjście terminala | tekst bez sekwencji sterujących i znaków `\r` |
| `sessionIds`, `sessionDir`, `readJsonl`, `fileMode`, `messageTexts`, `userRow`, `textReply`, `toolReply`, `startGateway` | — | identyfikatory sesji, ścieżka katalogu sesji, wiersze JSONL, prawa pliku, teksty wiadomości żądania, wiersz użytkownika usługi, odpowiedzi zaślepki |

Plik `$REPO/tests/session/cli-session.test.ts`: blok `session runner` (4 testy zaliczane na stanie
wyjściowym) i bloki `transcript`, `flags`, `inSession`, `agents-identity` z pozycjami `test.todo`
odpowiadającymi kryteriom rozdziału 6.

### 5.5 Polecenia pracy w worktree

| Polecenie | Kody wyjścia | Skutek |
|---|---|---|
| `git -C /danaco-nexus/danaco-projects/danaco-code worktree add -b danacotools-session-<id> /danaco-nexus/danaco-projects/danaco-code-worktrees/session-<id> danacotools-session` | 0 utworzony, 128 istnieje | worktree zakresu |
| `ln -s /danaco-nexus/danaco-projects/danaco-code-worktrees/engine/node_modules /danaco-nexus/danaco-projects/danaco-code-worktrees/session-<id>/node_modules` | 0, 1 istnieje | zależności |
| `cd /danaco-nexus/danaco-projects/danaco-code-worktrees/session-<id> && ./node_modules/.bin/tsc -p tsconfig.json` | 0 bez błędów, kod różny od 0 przy błędach typów | kontrola typów |
| `cd /danaco-nexus/danaco-projects/danaco-code-worktrees/session-<id> && bun test` | 0 wszystkie zaliczone, 1 test niezaliczony | pełny zestaw testów |
| `cd /danaco-nexus/danaco-projects/danaco-code-worktrees/session-<id> && bun test tests/session` | 0, 1 | testy sesji |

Dowiązanie `node_modules` nie wchodzi do rewizji: `git add` obejmuje wyłącznie pliki zakresu.

---

## 6. Kryteria odbioru

Polecenie kontrolne każdego kryterium: `cd $REPO && bun test <plik> -t "<nazwa testu>"`; wynik
oczekiwany: kod wyjścia 0, `0 fail`, test zaliczony (nie `todo`). Nazwy w kolumnie „Test” bez nazwy
pliku są nazwami pozycji `test.todo` w `$REPO/tests/session/cli-session.test.ts`; pozostałe testy
tworzy zakres w plikach z rozdziału 1.5. Testy uruchamiają `bun src/cli.ts` przez test runner sesji
na zaślepce bramy.

### 6.1 Zakres transcript

| Kryterium | Test | Wynik oczekiwany |
|---|---|---|
| wiadomości dopisywane z polami łańcucha | `every conversation message is appended to transcript.jsonl with uuid, parentUuid, sessionId, timestamp and cwd` | po `-p` z turą z narzędziem: wpisy `session_start`, `user`, `assistant`, `user`, `assistant`, `turn_duration`; każdy `parentUuid` równy `uuid` poprzedniego wpisu rozmowy |
| prawa plików | `the transcript and the events journal of a session are created with mode 0600 in a directory with mode 0700` | `fileMode` = `0o600` dla `transcript.jsonl` i `events.jsonl`, `0o700` dla katalogu |
| zapis przyrostowy | `a turn appends its rows without rewriting earlier lines, so a line masked in place stays masked` | po zamianie znaków wiersza 2 na `*` w miejscu i kolejnej turze `--resume` wiersz 2 jest niezmieniony, nowe wiersze są na końcu pliku |
| kompakcja | `an automatic compaction appends a compact_boundary row with a null parent and a summary row chained to it` | przy `DANACO_ENGINE_AUTO_COMPACT_TOKENS=1`: wpis `compact_boundary` z `parentUuid: null` i `logicalParentUuid`, wpis `user` z `isCompactSummary: true`; wznowienie wysyła streszczenie jako pierwszą wiadomość |
| tytuł | `a session title from /rename or from a hook is appended as a custom-title row and read back on resume` | wpis `custom-title`; `LoadedTranscript.title` równy tytułowi |
| migawka plików | `the start of an Operator turn appends a file-history-snapshot row referring to the SessionCheckpoint point before the turn` | dla tury 1 `checkpointTurn: 0`, dla tury 2 `checkpointTurn: 1`, `messageId` równy `uuid` wiadomości Operatora |
| migracja | `a session saved in history.json is migrated into transcript.jsonl on its first resume and continues with the same messages` | żądanie po wznowieniu zawiera wiadomości z `history.json`; `history.json` bajtowo bez zmian |
| brak zapisu | `--no-session-persistence in print mode leaves no session directory and is refused outside print mode` | `sessionIds` puste, kod 0; w terminalu kod 1 i komunikat z rozdziału 3.14 |
| hooki | `hooks receive transcript_path of transcript.jsonl and read the last assistant text from it` | `eventText` z `$REPO/src/hooks/danaco/control-base.ts` zwraca ostatnią odpowiedź |
| jądro sesji jako tożsamość | `$REPO/tests/session/transcript.test.ts` | `events.jsonl` zawiera `session.identified`, `history.turn.begun`, `history.turn.ended`; po wznowieniu `session.transitioned` z `kind: "resume"` i `kernel.invariants().ok` = `true` |
| brak martwego kodu | `grep -rn "saveTranscript" $REPO/src --include=*.ts` | brak wierszy |

### 6.2 Zakres flags

| Kryterium | Test | Wynik oczekiwany |
|---|---|---|
| kontynuacja | `--continue and -c resume the most recent session of the working directory` | z dwiema sesjami w katalogu roboczym i jedną w innym: żądanie zawiera rozmowę najnowszej sesji katalogu; `sessionIds` bez nowej pozycji |
| kontynuacja bez sesji | `--continue in a directory without sessions starts a new session in print mode and reports it in the terminal` | wydruk: kod 0, nowa sesja; terminal: kod 1, `No conversation found to continue` |
| wznowienie w terminalu | `--resume without -p in a terminal opens the interactive session with the restored conversation` | `runTerminal` z `--resume <id>`: baner `Session <id>`, tura z historią w żądaniu, kod 0 |
| nieznany identyfikator | `--resume with an unknown identifier exits with code 1 and leaves no session directory` | kod 1, `No conversation found with session ID: <id>`, `sessionIds` bez `<id>` |
| wznowienie po ścieżce | `--resume with a path to a transcript.jsonl file resumes that transcript` | żądanie z rozmową pliku, nowe wpisy w tym pliku |
| rozwidlenie | `--fork-session with --resume writes the continuation into a new session and leaves the parent transcript unchanged` | dwie sesje; transkrypt źródłowy bajtowo bez zmian; nowy transkrypt z `session_start` `transition: "fork"` |
| identyfikator sesji | `--session-id gives the new session the identifier and is refused for an identifier already in use` | katalog `$ROOT/<UUID>`, wiersz `init` z tym UUID; drugie wywołanie: kod 1, `Error: Session ID <id> is already in use.` |
| ucięcie | `--resume-session-at keeps the conversation up to the given entry and refuses an unknown entry` | żądanie bez wiadomości po wpisie; nieznany wpis: kod 1 |
| strażnik ucięcia | `--resume-drops-turn refuses a truncating resume that would discard entries of another turn` | kod 1, komunikat `Resume rejected by --resume-drops-turn: ...` |
| pytanie poboczne | `$REPO/tests/session/flags.test.ts` | argumenty z `sideQuestionArguments` w osobnym procesie: transkrypt sesji głównej bajtowo bez zmian |
| parser | `$REPO/tests/service/cli-args.test.ts` | flagi sesji w `CliOptions`; `usesServiceFlags` bez `resume` i `sessionId` |

### 6.3 Zakres inSession

| Kryterium | Test | Wynik oczekiwany |
|---|---|---|
| `/resume` | `/resume <id> in the terminal and in service mode switches to the saved conversation and restores its model` | terminal: `Resumed session <id>`, kolejna tura z historią sesji `<id>` i modelem z wpisu `model`; usługa: drugi wiersz `init` z `session_id` = `<id>` |
| `/fork` | `/fork copies the conversation into a new session and reports both identifiers` | komunikat `Forked conversation into session <nowy>`; kolejna tura dopisuje do sesji bieżącej |
| `/rewind` | `/rewind restores the files to the checkpoint before the turn and cuts the conversation at the turn` | plik zmieniony w turze 2 ma treść sprzed tury 2; żądanie kolejnej tury bez wiadomości tury 2; wiersz wejścia wypełniony treścią tury 2 |
| `rewind_conversation` | `rewind_conversation in service mode cuts the conversation at the target message and returns the prefill text` | odpowiedź `rewound: true`, `prefillText` równy treści wiadomości; transkrypt z `last-prompt` `reason: "rewind"` |
| wygasanie | `rewind_conversation stored for longer than 30 minutes or past expires_at is refused as expired` | `rewound: false`, `reason: "expired"` dla `expires_at` w przeszłości i dla `DANACO_ENGINE_REWIND_REQUEST_MAX_AGE_MS=1` przy żądaniu czekającym za trwającą turą |
| przerwana tura | `resuming a turn interrupted after a tool call adds the interrupted call result and continues the turn` | transkrypt kończący się `assistant` z `tool_use` bez wyniku: żądanie po wznowieniu ma `tool_result` z treścią `[Tool call interrupted: ...]` i wiadomość `Continue from where you left off.`; wpis `session_resumed` z `interruption: "interrupted_turn"`, `continued: true` |
| nieaktualna tura | `resuming an interrupted turn older than the configured age does not continue it` | `DANACO_ENGINE_RESUME_INTERRUPTED_TURN_MAX_AGE_MS=1`: brak wiadomości kontynuacji, `stale: true` |
| nieaktualna zgoda | `a permission prompt left unanswered when the process ended is withdrawn on resume and its call does not run` | usługa: wiersz `control_cancel_request` z `request_id`; wynik zastępczy `[Tool call not completed: an approval request expired ...]`; narzędzie nie zostało wykonane |
| tryb planu | `$REPO/tests/session/in-session.test.ts` | wznowienie sesji z wpisem `permission-mode` `plan`: tryb `plan`; z `--fork-session`: tryb z flag |
| sterowanie rozmową | `$REPO/tests/engine/conversation.test.ts` | `truncate` zwraca `uuid` liścia; katalog `branches` nie powstaje |

### 6.4 Zakres agents-identity

| Kryterium | Test | Wynik oczekiwany |
|---|---|---|
| odtworzenie tożsamości | `the session identity and the turn history are rebuilt from events.jsonl on resume by the session kernel` | stan `sessionIdentityStore` i `historyStore` po wznowieniu równy stanowi przed zamknięciem; przy `DANACO_SNAPSHOT_EVERY_N_TURNS=1` odtworzenie z obrazu w `$ROOT/<id>/images` |
| rozwidlenie w dzienniku | `a fork records the parent session in the events journal and in the first transcript rows` | pierwszy wiersz dziennika sesji docelowej `session.image`; stan `sessionIdentityStore` z `kind: "fork"` i `parentId` sesji źródłowej, także po wznowieniu sesji docelowej; `forkParent` z `$REPO/src/hooks/danaco/work-mode/session-role.ts` zwraca identyfikator sesji źródłowej |
| agent | `an agent worker started with --session-id and resumed with --resume keeps one session identifier` | jeden katalog sesji, `cliSession` = identyfikator agenta, dwie tury w jednym transkrypcie |
| blokada | `resuming a session held by a live process is refused unless --fork-session is given` | kod 1, `Error: Session <id> is open in process <pid>.`; z `--fork-session` kod 0 |
| argumenty procesu roboczego | `$REPO/tests/agents/worker-launch.test.ts` | `buildWorkerArgs` z `transcriptPath` wskazuje `transcript.jsonl`; ponowne uruchomienie sesji z blokadą żywego procesu: `resume_session_live_elsewhere` |

### 6.5 Kryteria wspólne

| Kryterium | Polecenie kontrolne | Wynik oczekiwany |
|---|---|---|
| typy | `cd $REPO && ./node_modules/.bin/tsc -p tsconfig.json` | kod 0, 0 błędów |
| testy | `cd $REPO && bun test` | 0 fail poza testem z `$REPO/tests/hooks/work-mode/event-wiring.test.ts` |
| testy sesji | `cd $REPO && bun test tests/session` | 0 fail, 0 todo po scaleniu czterech zakresów |
| punkt LOOP | `git -C $REPO diff 587b6432 -- src/engine/loop.ts` | brak zmian |
| prawa plików sesji | test `the transcript and the events journal of a session are created with mode 0600 in a directory with mode 0700` | zaliczony |

---

© 2026 Danaco Holding Group Sp. z o.o. Wszelkie prawa zastrzeżone.
Kontakt: support@danaco-group.pl
