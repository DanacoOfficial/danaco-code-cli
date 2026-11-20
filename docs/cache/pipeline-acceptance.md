<!-- Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official -->
<!-- (c) 2026 Danaco Official. All rights reserved. Danaco Code 1.1.0 -->
# Odbiór cache promptu w potoku żądań Code CLI

Gałąź `danacotools-cache`, scalana do `danacotools-engine` (katalog
`/danaco-nexus/danaco-projects/danaco-code-worktrees/engine`). Ścieżki `src/…`, `tests/…` i `docs/…` są względne
wobec katalogu repozytorium Code CLI na tej gałęzi. Pierwowzór: dekompilowany silnik 2.1.323,
`/danaco-nexus/danaco-projects/danaco-code/engine-2.1.323/workable/` (numery wierszy plików `chunk-*.js` dotyczą tego katalogu).

Dowodem „działa w potoku” jest test, w którym sesja Code CLI (`createEngine`, tryb usługi `runService`)
wysyła żądania do zaślepki bramy (`tests/cache/pipeline/gateway-stub.ts`: `Bun.serve` na `127.0.0.1`, rejestr
żądań, nagłówków i znaczników, emulator cache `CacheEmulator`), a test sprawdza żądania na drucie,
odpowiedzi, ponowienia i dziennik `events.jsonl`. Testy nie łączą się z prawdziwą bramą.

## 1. Tabela Operatora — stan po pracach

| Funkcja | Pierwowzór | Stan po pracach | Dowód: test i miejsce |
|---|---|---|---|
| Kształt znacznika `ephemeral` + `ttl` + `scope:"global"` | `Ste({scope, ttl})`, `chunk-579w43z0.js:123211–123213`; `vP`/`Iv` `:125077–125078` | działa w potoku; pole `ttl` wyłącznie przy 1h (`{type:"ephemeral"}` przy 5m), `scope` wyłącznie `global` | `tests/cache/pipeline/placement.test.ts` („B placement: system jako bloki statyczne scope global…”, funkcja `expectMarkerShapes`), `tests/cache/pipeline/ttl.test.ts` (`ttlsOf`: brak jawnego 5m), `tests/cache/pipeline/integration.test.ts` (`expectWire`); `src/cache/system-blocks.ts` (`wireTtl`, `cacheControlFor`), `src/cache/planner.ts` |
| Wariant `evict_on_complete` | `chunk-579w43z0.js:125209`, `:126160–126162`, `:82442` | działa w potoku: podagent z `DANACO_CACHE_SUBAGENT_EVICT=1` wysyła `cache_control` żądania i betę `prompt-caching-evict-2026-05-12`; 400 daje jedno ponowienie bez nich | `ttl.test.ts` („A ttl: podagent z włączonym evict_on_complete…”, „A ttl: odrzucenie 400 wariantu evict_on_complete…”: znacznik `{type:"ephemeral", evict_on_complete:true}` przy 5m); `src/cache/evict.ts`, `src/cache/request-context.ts` |
| Łańcuch wyboru TTL | `Axn` `:100910–100925`, `JDe` `:123214–123226` | działa w potoku: konto subskrypcyjne, overage z nagłówków, zmienne, plik ustawień, definicja agenta, rodziny wyłączone, allowlista źródeł; źródło `sdk` w trybie usługi | `ttl.test.ts` (7 testów „A ttl”), `tests/cache/pipeline/service.test.ts` („tryb usługi: źródło zapytania wątku głównego to sdk…”, „…DANACO_CACHE_ONE_HOUR_SOURCES zawężone do sdk…”); `src/cache/ttl-source.ts`, `src/cache/ttl-policy.ts` |
| Beta nagłówka 1h | `:126155` (§2.12) | działa w potoku | `ttl.test.ts` („A ttl: konto subskrypcyjne…”, „A ttl: konto z kluczem API…”); `src/cache/planner.ts` (`requiredBetas`), `src/cache/request-hook.ts` |
| Max 4 znaczniki, rozmieszczenie | `ABn` `:117661`, §3.1–3.11 | działa w potoku: ostatnia wiadomość stemplowalna, wykluczenie `thinking` i pustych tekstów, limit 4, przypięcie rozwidlenia przy `DANACO_CACHE_FORK_PIN` (flaga `tengu_basalt_spur`, domyślnie wyłączona), znacznik żądania; znacznik na ogonie api_system: **niewykonane w żądaniach Code CLI** — przyczyna w §4 | `placement.test.ts` (8 testów „B placement”), `integration.test.ts`; `src/cache/placement.ts`, `src/cache/planner.ts`, `src/cache/request-hook.ts`; reguła ogona api_system: `tests/cache/planner.test.ts`, `tests/cache/recovery.test.ts` |
| Granica statyczny/dynamiczny promptu systemowego | `HQr`/`TOs`, `chunk-heawfek5.js:159–244`, §4.2 | działa w potoku: blok statyczny (prompt bazowy i wykaz narzędzi natywnych) z `scope:"global"`, blok dynamiczny bez `scope`, `DANACO.md` bez znacznika, marker granicy zdejmowany przed wysłaniem, zasięg global także przy narzędziach MCP | `placement.test.ts` („…system jako bloki statyczne…”, „…zmiana DANACO.md i katalogu roboczego…”, „…narzędzie serwera MCP nie wyłącza zasięgu global…”); `src/cache/system-blocks.ts`, `src/engine/engine.ts` (`systemPrompt`) |
| Znacznik na ostatniej definicji narzędzia | `tz` `chunk-579w43z0.js:75957`; `Zf` `:126313–126329` | zgodnie z pierwowzorem 2.1.323 definicje narzędzi w żądaniu głównym **nie niosą znacznika**; moduł `tool-markers` usunięty | `placement.test.ts` („…zaczep żądania nie stawia znacznika na definicjach narzędzi…”), `pipeline.test.ts`, `integration.test.ts` (`expectWire`) |
| Degradacja po 400 | `fFo`/`aIt` `:126885–126905`, `lIt` `:127019–127028`, `TFo` `:127237–127256` | działa w potoku: odmowa bety `prompt-caching-scope-2026-01-05` daje jedno ponowienie bez `scope` i bez bety do końca rozmowy (także po wznowieniu); 400 z `cache_control` w wątku głównym przechodzi jako błąd tury bez zdjęcia znacznika końca, jak w pierwowzorze (`Fh` dotyczy wyłącznie żądań pobocznych); demote api_system: reguła w potoku, **niewykonane w żądaniach Code CLI** — przyczyna w §4 | `tests/cache/pipeline/resilience.test.ts` („C resilience: 400 dotyczący cache_control w wątku głównym nie daje ponowienia…”, „…po 400 dotyczącym cache_control wznowiona sesja ma znacznik końca promptu…”, „…odmowa 400 bety zasięgu…”), `integration.test.ts`; `src/cache/recovery.ts`, `src/cache/wire-errors.ts`, `src/engine/loop.ts` (`withRecovery`) |
| Normalizacja usage, scalanie klatek | `B4`, `mF`/`hF`, §6.1–6.4 | działa w potoku: dziennik `usage.settled`, księga bramy, akumulator sdk, wiersz wyniku trybu usługi (`usage`, `modelUsage`, `total_cost_usd`) i cennik z jednej normalizacji `src/cache/usage.ts` | `resilience.test.ts` („…usage z klatek message_start i message_delta…”), `service.test.ts` („tryb usługi: wynik tury liczy zapis cache z koszyków TTL…”), `tests/core/pricing.test.ts`; `src/service/results.ts`, `src/service/runner.ts`, `src/core/pricing.ts` |
| Księga cache, diagnoza chybień, detektor pokrycia, audyt ogona | `Ue`/`Et` `chunk-4fa5b8w5.js:2256–2455`, `fae`, `nua`, `T9r` | działa w potoku: `cache.settled` z wynikiem, przyczyną, ogonem i pokryciem; po wznowieniu odcisk poprzedniego żądania z pliku `cache-baseline.json` katalogu sesji (baza z dysku, §7.6) | `resilience.test.ts` („…księga cache klasyfikuje…”, „…detektor pokrycia…”), `tests/cache/pipeline/operator.test.ts` („D operator: chybienie po wznowieniu ze zmianą DANACO.md ma przyczynę system_prompt_changed…”); `src/cache/session-ledger.ts`, `src/cache/baseline.ts` |
| Panel i wiersz statusu, symulacja, wyjaśnienie unieważnienia | brak (ponad pierwowzór) | wpięte: `/cache`, wiersz `system/cache_status` protokołu usługi; tekst panelu z nagłówkami symulacji i jedną etykietą unieważnienia | `operator.test.ts` (4 testy „D operator”), `tests/commands/cache-command.test.ts`; `src/view/cache-panel.ts`, `src/cache/inspection.ts` |
| Allocator | brak (ponad pierwowzór) | wpięty jako planista znaczników wiadomości wybierany `DANACO_CACHE_PLANNER` (domyślnie `prototype`); działa jeden planista | `operator.test.ts` („D operator: DANACO_CACHE_PLANNER=allocator zmienia planistę…”); `src/cache/planner-select.ts` |
| Próg min. tokenów prefiksu (1024 dla api_system) | `FQr`, `dIt` `:127032–127044` | reguła w potoku (`CacheSession.settle` → `CacheRecovery.observe`) z warunkiem `ym && !Fh` pierwowzoru; **niewykonane w żądaniach Code CLI** — przyczyna w §4 | `recovery.test.ts` („…brak dowodu cache przy znaczniku api_system wyłącza znacznik także przy znaczniku systemu żądania (próg 1024)”, „…odpowiedź bez usage…”); `src/cache/recovery.ts`, `src/cache/coverage.ts` |
| Cache przy kompaktacji | `chunk-579w43z0.js:112834–112900` | działa w potoku: wspólny prefiks z turą (`system`, `tools`, historia), cofnięty znacznik, powrót do żądania samodzielnego po błędzie albo bez tekstu | `resilience.test.ts` („…kompakcja wysyła prefiks identyczny…”, „…kompakcja wraca do żądania samodzielnego…”), `integration.test.ts`; `src/engine/loop.ts` (`compactHistory`) |
| Oczekiwany spadek po kompaktacji (`expectDrop`) | `chunk-4fa5b8w5.js:2303`, `:2394`, `:2443`; §8.3 | działa w potoku: pierwsze żądanie po kompaktacji ma `outcome:"expected"` | `resilience.test.ts` („…expected po kompaktacji”), `integration.test.ts`; `src/cache/session-ledger.ts` (`compacted`) |

## 2. Niezgodności kontroli integracji — poprawki

| Nr | Niezgodność | Poprawka | Test odtwarzający |
|---|---|---|---|
| 1, 7 | Każdy 400 z `cache_control` w wątku głównym zdejmował znacznik końca promptu na resztę sesji i po wznowieniu | Usunięta maszyna stanu znacznika końca (`endMark`, `adjust`, `retried`); `wirePlacement` daje wyłącznie `apiSystemMarked` (pierwowzór `ym`); `Fh` wymaga żądania pobocznego z `isMarkWanted`, którego Code CLI nie ma; stan `cache.degraded` bez pola `endMark`, dawny zapis jest pomijany | `resilience.test.ts`: „C resilience: 400 dotyczący cache_control w wątku głównym…”, „…wznowiona sesja ma znacznik końca promptu, a dawny zapis endMark…”; `recovery.test.ts`, `wire-errors.test.ts` |
| 2 | Narzędzie `mcp__*` wyłączało zasięg global i betę zasięgu | Wariant narzędziowy wyłącznie bez markera granicy (`TOs`); beta zasięgu przy włączonym cache bez względu na MCP, pomijana po odmowie | `placement.test.ts`: „…narzędzie serwera MCP nie wyłącza zasięgu global…”; `system-blocks.test.ts`, `request-hook.test.ts` |
| 3 | Jawne `ttl:"5m"` w każdym znaczniku | `wireTtl`: `ttl` tylko dla 1h w systemie, wiadomościach i znaczniku żądania | `ttl.test.ts` (`ttlsOf`, evict 5m), `placement.test.ts` (`expectMarkerShapes`), `system-blocks.test.ts`, `planner.test.ts` |
| 4 | Znacznik na ostatniej definicji narzędzia | Usunięty z planisty; `tools` przechodzą bez zmian | `placement.test.ts`: „…zaczep żądania nie stawia znacznika na definicjach narzędzi…”; `request-hook.test.ts` |
| 5, 10 | Ogon api_system, demote i próg 1024 poza potokiem; `applyRequestPlan` gubił wiadomości roli `system`; `observe` blokowany przez znacznik systemu żądania | Wiadomość roli `system` trafia na drut jako wpis api_system w miejscu z historii, ze znacznikiem ogona; `observe` z warunkiem `ym && !Fh`; demote wymaga błędu klasy `cache_control_field` (`Fat`); źródło wpisów api_system w Code CLI: niewykonane (§4) | `recovery.test.ts`: „…plan żądania wysyła wiadomość roli system w miejscu z historii…”, „…próg 1024”; `planner.test.ts`: „…api_system entries go on the wire as system messages…” |
| 6, 12 | Przypięcie punktu rozwidlenia w każdej wznowionej sesji | Usunięte `pinForkPoint`; przypięcie wyłącznie przy `DANACO_CACHE_FORK_PIN=1` | `placement.test.ts`: „…wznowiona sesja bez DANACO_CACHE_FORK_PIN…”, „…DANACO_CACHE_FORK_PIN stawia drugi znacznik…”, „…przypięcie rozwidlenia działa tylko przy DANACO_CACHE_FORK_PIN…” |
| 8 | Po wznowieniu brak przyczyny chybienia | Odcisk ostatniego żądania toru zapisywany w `cache-baseline.json` katalogu sesji i odtwarzany przy starcie | `operator.test.ts`: „D operator: chybienie po wznowieniu ze zmianą DANACO.md…” |
| 9 | Wynik trybu usługi liczył zapis cache z surowego pola | `addUsage`, zajętość kontekstu i cennik (`cacheWriteSplit`, `priceUsage`) z `src/cache/usage.ts` | `service.test.ts`: „tryb usługi: wynik tury liczy zapis cache z koszyków TTL…”; `pricing.test.ts` |
| 11 | Martwy kod | Usunięte: `classifier-lines.ts`, `midconv.ts`, `tool-markers.ts`, pola `rewrite`, `tail`, `apiSystemIndices`, `placement`, `tools` planu, `transcriptMarkerTtl`, `requiresOneHourBeta`, `toolDeltaBlocks`, `describeChanges`, `reportsCache`, magazyn `promptAssemblyStore` z `assemble`, `catalogSection`; wraz z testami tych symboli | `tsc -p tsconfig.json` bez błędów |
| 13 | Źródło zapytania w trybie usługi `repl_main_thread` | `EngineOptions.querySource`; tryb usługi (`src/service/start.ts`) podaje `sdk` | `service.test.ts`: „…źródło zapytania wątku głównego to sdk…” |
| 14 | Tekst panelu: powtórzona etykieta i symulacja bez nagłówków | Jedna etykieta „Unieważnienie: brak poprzedniego żądania do porównania”, pola `Powód: …`, wiersz nagłówków `Plan \| Znaczniki \| Zysk \| Różnica \| TTL` | `operator.test.ts`: „…/cache przed pierwszym żądaniem wznowionej sesji…”; `cache-command.test.ts` |

## 3. Zmienne, ustawienia i pliki sesji

| Nazwa | Typ, domyślnie | Działanie |
|---|---|---|
| `DANACO_CACHE_FORK_PIN` (nowa) | boolean, `false` | drugi znacznik na przedostatniej wiadomości stemplowalnej (flaga `tengu_basalt_spur`) |
| `DANACO_CACHE_PLANNER` | `prototype` \| `allocator`, `prototype` | planista znaczników wiadomości |
| `DANACO_CACHE_TTL_FORCE_5M`, `DANACO_CACHE_TTL_MAIN`, `DANACO_CACHE_TTL_SUBAGENT`, `DANACO_CACHE_TTL_MESSAGES`, `DANACO_CACHE_ENABLE_1H` | boolean / `5m`, `1h` | gałęzie łańcucha TTL; `DANACO_CACHE_TTL_MAIN` i `DANACO_CACHE_TTL_SUBAGENT` także w `danaco.settings.json` (powód `setting`) |
| `DANACO_CACHE_ONE_HOUR_SOURCES` | lista, `repl_main_thread*,sdk,auto_mode,memdir_relevance` | źródła kwalifikujące się do 1h |
| `DANACO_CACHE_QUERY_SOURCE`, `DANACO_CACHE_AGENT_TTL` | opcjonalne | nadpisanie źródła zapytania, TTL definicji agenta |
| `DANACO_CACHE_SUBAGENT_EVICT` | boolean, `false` | wariant `evict_on_complete` podagenta |
| `DANACO_CACHE_DISABLED_MODEL_FAMILIES`, `DANACO_CACHE_SIMULATE_PROXY` | lista / boolean | żądanie bez znaczników i bet |
| `DANACO_CACHE_API_SYSTEM_MIN_INPUT_TOKENS` | liczba, `1024` | próg `FQr` dla znacznika api_system |
| `DANACO_CACHE_MAX_BREAKPOINTS` | liczba, `4` | limit znaczników żądania (najwyżej 4) |

Źródło zapytania wątku głównego: `repl_main_thread` w sesji terminalowej, `sdk` w trybie usługi (`-p`,
`--input-format stream-json`, `--output-format stream-json`). Pliki katalogu sesji: `events.jsonl` (zdarzenia
`usage.settled`, `cache.planned`, `cache.settled`, `cache.degraded`, `cache.coverage`, `cache.compact`),
`cache-request.json` (migawka ostatniego żądania dla panelu), `cache-baseline.json` (odcisk ostatniego
żądania każdego toru dla diagnozy chybień po wznowieniu).

## 4. Pozycje niewykonane

| Pozycja | Przyczyna |
|---|---|
| Znacznik na ogonie api_system, demote `retry:api-system-cache-demote` i próg 1024 w żądaniach Code CLI | Code CLI nie wytwarza wiadomości roli `system` w środku rozmowy: `MessageParam.role` w `src/sdk/types.ts` ma wartości `user` i `assistant`, a doręczenia i przypomnienia hooków dołączają do wiadomości użytkownika jako bloki tekstu (`injectDeliveries`, `src/engine/loop.ts`). Pierwowzór włącza wiadomości systemowe zależnie od modelu (`zC`, `chunk-qxb2gr8e.js:22403–22412`) i obsługuje ich odmowę (`retry:mid-conv-system`). Reguły cache dla takich wiadomości działają w planie i w degradacji, gdy wiadomość roli `system` jest w `messages`. |
| `retry:prompt-end-mark` | W pierwowzorze wyłącznie żądania poboczne kategorii auxiliary z flagą `tengu_mellow_beacon` (domyślnie false); Code CLI nie wysyła żądań pobocznych przez plan cache. |
| Linie klasyfikatora (§9), wpisy api_system z narzędziami i sufiksem efemerycznym (§3.9–3.10) | Klasyfikator Code CLI nie niesie znaczników cache; historia Code CLI nie zawiera wpisów api_system. Moduły bez wywołań usunięte. |

## 5. Polecenia Operatora

| Polecenie | Wynik |
|---|---|
| `/cache` | panel: wiersz statusu, planista, żądania, udział tokenów z cache, odczyt, zapis (w tym 1h), wynik ostatniego żądania, TTL i wygaśnięcie, ostatnie chybienie z przyczyną, wybór TTL, degradacja, pokrycie, kompaktacja, znaczniki ostatniego żądania, segmenty, unieważnienie, symulacja polityk z nagłówkami kolumn |
| `/cache status` \| `markers` \| `explain` \| `simulate` \| `planner` | jedna sekcja panelu, wiersz statusu albo aktywny planista |
| wiersz `system/cache_status` (tryb usługi) | po każdej turze: `status_line`, liczby z dziennika (`cache`) i model widoku panelu (`view`) |

## 6. Kontrole

| Kontrola | Polecenie | Wynik (gałąź `danacotools-cache`) |
|---|---|---|
| Typy | `tsc -p tsconfig.json --noEmit --pretty false` | kod 0, 0 błędów (stan wyjściowy 0) |
| Testy | `bun test` | 6795 pass, 2 skip, 1 fail, 32555 expect, 6798 testów w 357 plikach |
| Testy sektora cache | `bun test tests/cache` | 176 pass, 0 fail, 1237 expect, 35 plików; w tym potok `tests/cache/pipeline`: 38 pass w 7 plikach |
| Test niezaliczony | `tests/hooks/work-mode/event-wiring.test.ts` | „the assembled hook handler reproduces the original output and state…” — test bazowy, niezaliczony w stanie wyjściowym (6797 pass, 2 skip, 1 fail) |
