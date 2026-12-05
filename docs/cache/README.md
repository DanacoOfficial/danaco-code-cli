<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- https://github.com/DanacoOfficial | support@danaco-group.pl -->
<!-- -->
<!-- Module:           docs/cache/README.md -->
<!-- Responsibility:   Documents README.md. -->
<!-- Dependencies:     none -->
<!-- Author:           Danaco Official -->
<!-- Version:          1.1.0 -->
<!-- License:          see the LICENSE file or https://www.danaco-group.pl -->

<!--
Dokument:         Sektor cache (src/cache) — mapa modułów i użycie
Odpowiedzialność: Dokument opisuje moduły sektora cache, przepływ planowania znaczników prompt-cache dla jednego żądania, interfejsy sektora, zmienne konfiguracji i testy.
Zależności:       Moduł src/cache oraz moduły src/engine, src/session i src/view korzystające z sektora.
Autor:            Danaco Official — Danaco Agent
Wersja:           1.1.0
Licencja:         własnościowa (© Danaco Holding Group Sp. z o.o.)
-->

# Sektor cache (`src/cache`) — mapa modułów i użycie

Jedyne ulepszenie potoku API: inteligentny podział cache promptu. Drut pozostaje bajtowo zgodny
z pierwowzorem (`cache_control: {type: "ephemeral", ttl?, scope?}`, pole `ttl` wyłącznie przy 1h,
najwyżej cztery znaczniki, definicje narzędzi bez znacznika);
zmienia się wyłącznie położenie i TTL znaczników oraz obserwowalność.

## Przepływ dla jednego żądania

1. `planner.planRequest(input, keys)` — jedno wejście dla sdk: wybór TTL systemu
   (`ttl-policy.resolveTtl`) i wiadomości (`resolveMessagesTtl`), podział promptu systemowego
   na bloki z zasięgiem (`system-blocks`; marker granicy zachowuje zasięg global także przy
   narzędziach MCP), wybór indeksów znaczników w transkrypcie (`placement.selectMarkerIndices`;
   przypięcie punktu rozwidlenia wyłącznie przy `DANACO_CODE_CLI_CACHE_FORK_PIN`), nałożenie znaczników na
   treść użytkownika, asystenta i wiadomości roli `system` (wpisy `api_system`) oraz lista bet
   wymaganych przez TTL. Definicje narzędzi przechodzą bez znacznika, jak w żądaniu głównym
   pierwowzoru.
2. Nowy allocator (ponad pierwowzór): `allocator.createAllocator(keys, estimator, forecast)`
   klasyfikuje bloki do segmentów stabilnego, pośredniego i zmiennego (`segments`), liczy hash prefiksu (`prefix`),
   dobiera najwyżej k znaczników programowaniem dynamicznym (`breakpoints`) i TTL z modelu
   kosztu (`cost-model`, `ttl`) i prognozy odstępów (`forecast`). Planistę znaczników
   wiadomości wybiera `planner-select` zmienną `DANACO_CODE_CLI_CACHE_PLANNER`: `prototype` (domyślnie,
   `placement.selectMarkerIndices`) albo `allocator` (pozycje stemplowalne w tym samym budżecie
   znaczników); wybór trafia do `planRequest` opcją `selectMarkers`.
3. Po odpowiedzi: `usage.normalizeUsage` / `mergeUsageFrame` porządkują liczniki cache;
   `prompt-cache-ledger` ocenia żądanie (cold / uncached / hit / miss / expected), przyjmuje
   atrybucję chybienia z `miss-diagnosis.diagnoseMiss` (odcisk żądania `fingerprint`,
   porównanie `compareFingerprints`, zerwanie `cacheBroke`), a `coverage.assessCoverage`
   wykrywa endpoint zdejmujący znaczniki. Błędy 400/413 klasyfikuje `wire-errors`,
   a `MarkerDegradation` prowadzi degradację ogona `api_system` (demote i próg 1024) i odmowę
   bety zasięgu prompt-cache (ponowienie bez `scope` i bez bety do końca rozmowy,
   akcja `retry:beta-rejected:prompt_caching_scope`). Odmowa 400 z `cache_control` bez znacznika
   `api_system` przechodzi w wątku głównym jako błąd tury, jak w pierwowzorze. Stan degradacji i
   tory księgi `session-ledger` odtwarza przy wznowieniu z dziennika (`cache.degraded`,
   `cache.settled`, `cache.compact`), a odcisk ostatniego żądania toru z pliku
   `cache-baseline.json` katalogu sesji (`baseline`).
4. Widok Operatora: `request-snapshot` zapisuje migawkę każdego wysłanego żądania (bloki z hashem
   i liczbą tokenów, znaczniki) w pliku `cache-request.json` katalogu sesji, `status` odtwarza
   stan z dziennika (`usage.settled`, `cache.*`), a `inspection` składa panel
   `view-model.cachePanelView`: wiersz statusu (`prompt-cache-ledger.statusLine`), znaczniki
   ostatniego żądania, udział segmentów, `invalidation.explainInvalidation` (pierwszy zmieniony
   blok względem poprzedniego żądania, także po wznowieniu) i `simulation.simulate` (polityki
   allocatora obok planu z żądania). Prezentacja: polecenie `/cache [status | markers | explain |
   simulate | planner]` (`src/view/cache-panel.ts`) i wiersz `system/cache_status` protokołu
   usługi po każdej turze.

## Interfejsy sektora

Potok żądań Code CLI (`src/engine/agent-session.ts`, `src/engine/loop.ts`) korzysta z trzech wejść sektora:

- `request-context.createCacheRequestContext`: `prepare(params, hint)` nakłada plan
  (`request-hook.applyRequestPlan` wywołuje `planRequest`) z TTL z danych sesji (`ttl-source`) i zapisuje
  `cache.planned`; `send` prowadzi wariant `evict_on_complete` (`evict`).
- `session-ledger.createCacheSession`: `settle` po każdej odpowiedzi (normalizacja `usage`, księga,
  diagnoza chybień, pokrycie, audyt ogona, `cache.settled`), `compacted` (`expectDrop`,
  `cache.compact`) i `recovery` (ponowienia po 400, `cache.degraded`).
- Wszystkie żądania sesji idą jedną drogą `RequestBase` pętli (`src/engine/loop.ts`): tura wątku
  głównego, streszczenie kompakcji (`src/engine/compact-run.ts`, `querySource` `compact`, wspólny
  prefiks z `skipCacheWrite`, a po błędzie albo odpowiedzi bez tekstu żądanie samodzielne bez
  narzędzi) i wyciąg pamięci (`src/memory/extract.ts`, `querySource` `extract_memories`). Każda
  odpowiedź trafia do `settle` (`usage.settled` i `cacheSession.settle`), a tryb żądania streszczenia
  (`shared` albo `fallback` z przyczyną) zapisuje `cacheSession.compacted` w reakcji po udanej
  kompakcji (`afterCompaction` w `src/engine/agent-session.ts`); kompakcję zastąpioną hookiem zapisuje tryb
  `replaced_by_hook`.
- Instrukcje projektu wchodzą do `system` segmentami stabilnym (pliki zarządzane i użytkownika), pośrednim (projekt
  i plik lokalny) i zmiennym (pamięć automatyczna) w osobnych blokach `instructions` bez znacznika za
  częścią dynamiczną; w napisie promptu segmenty rozdziela wiersz `__INSTRUCTIONS_SEGMENT_BOUNDARY__`,
  który plan zdejmuje razem z markerem granicy (`system-blocks.composeSystemPrompt`,
  `parseSystemPrompt`).
- `inspection.createCacheInspector`: migawka żądania w postaci wysyłanej na drut (z blokiem
  tożsamości toru subskrypcyjnego) i panel na żądanie.
- widok Operatora: `Engine.cache()` zwraca `CacheInspection` (`inspection`: stan `status` i panel
  `CachePanelView` na żądanie); odbiorcy: polecenie `/cache` (`src/commands/builtin/cache.ts`,
  pole `cache` w `CommandContext`) i wiersz `system/cache_status` (`src/service/runner.ts`).

## Zmienne (grupa `CACHE`, zmienna główna `DANACO_CODE_CLI_CACHE`, człony `DANACO_CACHE_*`)

Bazowe (konfiguracja): `MAX_BREAKPOINTS=4`, `DANACO_CODE_CLI_CACHE_TTL_SHORT=5m`, `DANACO_CODE_CLI_CACHE_TTL_LONG=1h`, `SEGMENTS` (segmenty: stabilny, pośredni i zmienny).
Polityka sektora: `READ_MULTIPLIER=0.1`, `WRITE_5M_MULTIPLIER=1.25`, `WRITE_1H_MULTIPLIER=2`,
`POLICY=balanced`, `PROTECT_LEADING_BLOCKS=1`, `T1_MIN_AGE_TURNS=3`, `FORECAST_ALPHA=0.3`,
`STABILITY_T0=0.95`, `STABILITY_T1=0.8`, `STABILITY_T2=0.4`,
`ESTIMATOR_CHARS_PER_TOKEN=3.6`, `EXPLAIN=true`, `HASH=sha256|blake2b256`,
`TTL_FORCE_5M=false`, `DANACO_CODE_CLI_CACHE_TTL_MAIN`, `TTL_SUBAGENT`, `TTL_MESSAGES`, `ENABLE_1H=false`,
`ONE_HOUR_SOURCES=repl_main_thread*,sdk,auto_mode,memdir_relevance`, `WHITESPACE_UNSTAMPABLE=true`,
`TAIL_OVERSIZED_TOKENS=256`, `BOUNDARY_MARKER=__SYSTEM_PROMPT_DYNAMIC_BOUNDARY__`,
`BILLING_HEADER_PREFIX=x-anthropic-billing-header:`, `TTL_SHORT_MS=300000`, `TTL_LONG_MS=3600000`,
`LEDGER_LANE_ENTRIES=200`, `LEDGER_HIT_RATIO=0.95`, `LEDGER_MISS_MIN_TOKENS=2000`,
`COVERAGE_MIN_INPUT_TOKENS=20000`, `COVERAGE_MIN_CACHE_RATIO=0.1`, `COVERAGE_FIRE_AFTER=3`,
`API_SYSTEM_MIN_INPUT_TOKENS=1024`, `HASH_LONG_TEXT_CHARS=65536`, `HASH_SAMPLE_CHARS=4096`,
`DISABLED_MODEL_FAMILIES=`, `SIMULATE_PROXY=false`, `FORK_PIN=false`, `PLANNER=prototype|allocator`. Każda wartość jest edytowalna na żywo
przez rejestr konfiguracji; w logice sektora nie ma stałych.

## Testy

`bun test tests/cache`; opisy testów jednostkowych pełnymi zdaniami po angielsku, testów potoku
(`tests/cache/pipeline`) po polsku. Test całościowy potoku (`tests/cache/pipeline/integration.test.ts`)
prowadzi rozmowę z narzędziem, wznowieniem, kompakcją i odmową 400 bety zasięgu na zaślepce bramy
z emulatorem cache (`CacheEmulator`).

<!--
(c) 2026 Danaco Official [Danaco Holding Group Sp. z o.o.]. Wszelkie prawa zastrzeżone.
Oprogramowanie własnościowe i poufne. Wsparcie: support@danaco-group.pl
Danaco Code 1.1.0 — koniec pliku.
-->

<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- Support: support@danaco-group.pl -->
