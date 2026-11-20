<!-- Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official -->
<!-- (c) 2026 Danaco Official. All rights reserved. Danaco Code 1.1.0 -->
# Sektor cache (`src/cache`) — mapa modułów i użycie

Jedyne ulepszenie potoku API: inteligentny podział cache promptu. Drut pozostaje bajtowo zgodny
z pierwowzorem (`cache_control: {type: "ephemeral", ttl?, scope?}`, najwyżej cztery znaczniki);
zmienia się wyłącznie położenie i TTL znaczników oraz obserwowalność. Inwentarz zachowań
pierwowzoru i tabela pokrycia: `pierwowzor-przypadki.md`.

## Przepływ dla jednego żądania

1. `planner.planRequest(input, keys)` — jedno wejście dla sdk: wybór TTL systemu
   (`ttl-policy.resolveTtl`) i wiadomości (`resolveMessagesTtl`), podział promptu systemowego
   na bloki z zasięgiem (`system-blocks`), znacznik na ostatniej definicji narzędzia
   (`tool-markers`), przepisanie wpisów `api_system` (`midconv`), wybór indeksów znaczników
   w transkrypcie (`placement.selectMarkerIndices`), nałożenie znaczników na treść użytkownika
   i asystenta, audyt ogona (`tail-audit`) i lista bet wymaganych przez TTL.
2. Nowy allocator (ponad pierwowzór): `allocator.createAllocator(keys, estimator, forecast)`
   klasyfikuje bloki do segmentów T0/T1/T2 (`segments`), liczy hash prefiksu (`prefix`),
   dobiera najwyżej k znaczników programowaniem dynamicznym (`breakpoints`) i TTL z modelu
   kosztu (`cost-model`, `ttl`) i prognozy odstępów (`forecast`). Planistę znaczników
   wiadomości wybiera `planner-select` zmienną `DANACO_CACHE_PLANNER`: `prototype` (domyślnie,
   `placement.selectMarkerIndices`) albo `allocator` (pozycje stemplowalne w tym samym budżecie
   znaczników); wybór trafia do `planRequest` opcją `selectMarkers`.
3. Po odpowiedzi: `usage.normalizeUsage` / `mergeUsageFrame` porządkują liczniki cache;
   `prompt-cache-ledger` ocenia żądanie (cold / uncached / hit / miss / expected), przyjmuje
   atrybucję chybienia z `miss-diagnosis.diagnoseMiss` (odcisk żądania `fingerprint`,
   porównanie `compareFingerprints`, zerwanie `cacheBroke`), a `coverage.assessCoverage`
   wykrywa endpoint zdejmujący znaczniki. Błędy 400/413 klasyfikuje `wire-errors`,
   a `MarkerDegradation` prowadzi jedno ponowienie bez znacznika końca i degradację ogona
   `api_system`.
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

Sektor `engine` odczytuje `request-hook.applyRequestPlan(params, keys, options?)` (nakłada plan
z `planRequest` na `MessageCreateParams`) oraz `resolveCacheKeys`. Pozostałe interfejsy publikuje
`src/cache/index.ts` dla sektorów `sdk`, `core` i widoku operatora; w kodzie poza `src/cache` nie
mają jeszcze odbiorców:

- potok żądania: `planRequest`, `mergeUsageFrame`,
  `classifyWireError`, `MarkerDegradation`, `requiresOneHourBeta`.
- księga: `PromptCacheLedger.summary(lane, now)` → `PromptCacheSummary`, `estimateRecacheTokens`,
  `expectDrop` przy kompaktacji, `nextTtl`.
- widok Operatora: `Engine.cache()` zwraca `CacheInspection` (`inspection`: stan `status` i panel
  `CachePanelView` na żądanie); odbiorcy: polecenie `/cache` (`src/commands/builtin/cache.ts`,
  pole `cache` w `CommandContext`) i wiersz `system/cache_status` (`src/service/runner.ts`).

## Zmienne (grupa `CACHE`, zmienna główna `DANACO_CODE_CLI_CACHE`, człony `DANACO_CACHE_*`)

Bazowe (konfiguracja): `MAX_BREAKPOINTS=4`, `TTL_SHORT=5m`, `TTL_LONG=1h`, `SEGMENTS=T0,T1,T2`.
Polityka sektora: `READ_MULTIPLIER=0.1`, `WRITE_5M_MULTIPLIER=1.25`, `WRITE_1H_MULTIPLIER=2`,
`POLICY=balanced`, `PROTECT_LEADING_BLOCKS=1`, `T1_MIN_AGE_TURNS=3`, `FORECAST_ALPHA=0.3`,
`STABILITY_T0=0.95`, `STABILITY_T1=0.8`, `STABILITY_T2=0.4`,
`ESTIMATOR_CHARS_PER_TOKEN=3.6`, `EXPLAIN=true`, `HASH=sha256|blake2b256`,
`TTL_FORCE_5M=false`, `TTL_MAIN`, `TTL_SUBAGENT`, `TTL_MESSAGES`, `ENABLE_1H=false`,
`ONE_HOUR_SOURCES=repl_main_thread*,sdk,auto_mode,memdir_relevance`, `WHITESPACE_UNSTAMPABLE=true`,
`TAIL_OVERSIZED_TOKENS=256`, `BOUNDARY_MARKER=__SYSTEM_PROMPT_DYNAMIC_BOUNDARY__`,
`BILLING_HEADER_PREFIX=x-anthropic-billing-header:`, `TTL_SHORT_MS=300000`, `TTL_LONG_MS=3600000`,
`LEDGER_LANE_ENTRIES=200`, `LEDGER_HIT_RATIO=0.95`, `LEDGER_MISS_MIN_TOKENS=2000`,
`COVERAGE_MIN_INPUT_TOKENS=20000`, `COVERAGE_MIN_CACHE_RATIO=0.1`, `COVERAGE_FIRE_AFTER=3`,
`API_SYSTEM_MIN_INPUT_TOKENS=1024`, `HASH_LONG_TEXT_CHARS=65536`, `HASH_SAMPLE_CHARS=4096`,
`DISABLED_MODEL_FAMILIES=`, `SIMULATE_PROXY=false`, `PLANNER=prototype|allocator`. Każda wartość jest edytowalna na żywo
przez rejestr konfiguracji; w logice sektora nie ma stałych.

## Testy

`bun test tests/cache` — 168 testów w 36 plikach; opisy testów jednostkowych pełnymi zdaniami po
angielsku, testów potoku (`tests/cache/pipeline`) po polsku.
