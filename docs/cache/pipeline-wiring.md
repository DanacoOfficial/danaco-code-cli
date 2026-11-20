<!-- Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official -->
<!-- (c) 2026 Danaco Official. All rights reserved. Danaco Code 1.1.0 -->
# Wpięcie cache promptu w potok żądań Code CLI — analiza, mapa potoku i podział prac

Gałąź `danacotools-cache` (worktree `/danaco-nexus/danaco-projects/danaco-code-worktrees/cache`), utworzona
od `danacotools-engine` w rewizji `587b6432`. Pierwowzór: `/danaco-nexus/danaco-projects/danaco-code/engine-2.1.323/workable/`
(numery wierszy plików `chunk-*.js` dotyczą katalogu `workable`), inwentarz przypadków:
`/danaco-nexus/danaco-projects/danaco-code-worktrees/cache/docs/cache/pierwowzor-przypadki.md` (paragrafy §).
Ścieżki `src/…` i `tests/…` są względne wobec katalogu worktree; numery wierszy dotyczą rewizji `587b6432`.

## 1. Stan wyjściowy

| Kontrola | Polecenie | Wynik |
|---|---|---|
| Typy | `tsc -p tsconfig.json --noEmit --pretty false` | kod 0, 0 błędów |
| Testy | `bun test` | 6729 pass, 2 skip, 1 fail, 31672 expect, 6732 testy w 351 plikach, 35,31 s |
| Test niezaliczony | `tests/hooks/work-mode/event-wiring.test.ts:87` | „the assembled hook handler reproduces the original output and state…” — znany, poza zakresem |
| Szkielet potoku | `bun test tests/cache/pipeline` | 2 pass, 15 todo, 0 fail |

Obserwacja z zaślepki bramy (sesja `createEngine`, konto z kluczem API, dwie wiadomości Operatora):

- `system` na drucie: jeden blok tekstowy 47 847 znaków **bez `cache_control`**;
- `tools`: 149 definicji, znacznik `{"type":"ephemeral","ttl":"5m"}` na ostatniej (indeks 148);
- `messages`: jeden znacznik `{"type":"ephemeral","ttl":"5m"}` na ostatniej wiadomości użytkownika (indeks 0, potem 2);
- nagłówek `anthropic-beta`: brak; łącznie 2 znaczniki z 4 dostępnych;
- dziennik `events.jsonl`: zdarzenie `usage.settled` z surowym `message.usage`;
- odpowiedź 400 z treścią o `cache_control`: jedno żądanie, `engine.send` kończy się wyjątkiem `API_400`, brak ponowienia.

## 2. Weryfikacja diagnoz audytu

Kolumna „Kryterium” opisuje test potoku: sesja z `startPipelineSession` (`tests/cache/pipeline/gateway-stub.ts`),
asercje na żądaniach zarejestrowanych przez zaślepkę bramy, odpowiedziach, ponowieniach i dzienniku `events.jsonl`.

### 2.1 Kształt znacznika ephemeral, `ttl`, `scope:"global"`

- Diagnoza: **potwierdzona** (bez zastrzeżeń). `src/cache/system-blocks.ts:89–95` (`cacheControlFor`) zwraca
  `{type, ttl?, scope:"global"?}`; `src/sdk/types.ts:11–15` (`CacheControl`) dopuszcza tylko te pola.
- Pierwowzór: `chunk-579w43z0.js:123211–123213` `Ste({scope, ttl})` → `{type:"ephemeral", ...(ttl&&{ttl}), ...(scope==="global"&&{scope})}`;
  zasięg `org` nie trafia na drut (§1.1).
- Kryterium: każdy znacznik w każdym żądaniu ma `type:"ephemeral"`, pole `ttl` ∈ {5m, 1h}, pole `scope` wyłącznie z
  wartością `global` i nigdy `org`.

### 2.2 Wariant `evict_on_complete`

- Diagnoza: **potwierdzona**. W `src/` brak wystąpień poza niezwiązanym `src/agents/daemon-protocol.ts:105` (`evict`
  rejestru agentów); `CacheControl` (`src/sdk/types.ts:11–15`) i `MessageCreateParams` (`src/sdk/types.ts:97–115`) nie
  mają pola `evict_on_complete` ani znacznika na poziomie żądania. Wpis „pokryte” w `pierwowzor-przypadki.md` §12 dla
  przypadku 1.2 jest błędny.
- Pierwowzór: `chunk-579w43z0.js:125209` — beta `hEt` (`prompt-caching-evict-2026-05-12`, `chunk-ft147hxb.js:6730`)
  dokładana, gdy `evictCacheOnComplete && stickyBetas !== undefined && mQr()`; `mQr` (`:123693–123697`) wymaga
  pierwszej strony API i `CLAUDE_CODE_SUBAGENT_CACHE_EVICT` albo flagi; `:126160–126162` przy aktywnej becie i włączonym
  cache buduje znacznik żądania `{cache_control:{type:"ephemeral", ttl?, evict_on_complete:true}}` wstawiany w treść
  żądania (`:126340`); `:126218` znacznik żądania ustawia `requestLevelMarker` rozmieszczenia; `:82442` odpowiedź 400 z
  `evict_on_complete` i `beta` zdejmuje betę na stałe. Źródło `evictCacheOnComplete`: uruchomienie podagenta
  (`chunk-ry4d7dts.js:5533`, `:5746`).
- Kryterium: podagent (`DANACO_AGENT_NUMBER` ustawione) z `DANACO_CACHE_SUBAGENT_EVICT=1` wysyła pole najwyższego
  poziomu `cache_control` z `evict_on_complete:true` i betę `prompt-caching-evict-2026-05-12`; wątek główny nie wysyła;
  po 400 „evict_on_complete … beta” kolejne żądanie nie ma ani bety, ani znacznika żądania.

### 2.3 Łańcuch wyboru TTL

- Diagnoza: **potwierdzona i rozszerzona**. `src/cache/request-hook.ts:50–55` przekazuje stałe `querySource:"sdk"`,
  `subscriber:false`, `usingOverage:false`; `src/engine/engine.ts:461` woła `applyRequestPlan(params, cacheKeys)` bez
  opcji. Martwe są też: `cachingDisabledForModel` (nieprzekazywane, więc `DANACO_CACHE_DISABLED_MODEL_FAMILIES` nie
  działa), `settingTtlMain/Subagent` i `agentFrontmatterTtl`. Przy `subscriber:false` łańcuch kończy się w
  `src/cache/ttl-policy.ts:66` wynikiem 5m; 1h dają wyłącznie `DANACO_CACHE_ENABLE_1H` i `DANACO_CACHE_TTL_MAIN=1h`.
- Pierwowzór: `chunk-579w43z0.js:100910–100925` (`Axn`: FORCE_5M → env wątku głównego/podagenta → ustawienie →
  frontmatter agenta bez 1h przy overage → ENABLE_1H) i `:123214–123226` (`JDe`: `resume_cache_warm` → `sdk`; brak
  subskrypcji albo overage → 5m; allowlista źródeł `Uut` `:100900` = `repl_main_thread*`, `sdk`, `auto_mode`,
  `memdir_relevance`; `live_5m_cache` tylko przy fladze `tengu_tidy_frost` o wartości domyślnej `false`; inaczej 1h
  `subscriber`). Overage: `chunk-4fa5b8w5.js:1540–1569` —
  `isUsingOverage = unified-status === "rejected" && overage-status ∈ {allowed, allowed_warning}`.
- Kryterium: (a) konto `oauth`/`token` na źródle wątku głównego → znaczniki `ttl:"1h"` w `system`/`tools` i `messages`
  (pierwowzór: `Iv = Ez(ttl)`, `chunk-579w43z0.js:125078`, wiadomości dostają 5m wyłącznie przy
  `DANACO_CACHE_TTL_MESSAGES=5m`), beta `extended-cache-ttl-2025-04-11`; (b) odpowiedź z nagłówkami
  `anthropic-ratelimit-unified-status: rejected` i `anthropic-ratelimit-unified-overage-status: allowed` → kolejne
  żądanie 5m; (c) konto `apiKey` → 5m; (d) `DANACO_CACHE_TTL_FORCE_5M`, `DANACO_CACHE_TTL_MAIN`, ustawienie w
  `$HOME/.danaco/danaco.settings.json`, podagent → powody `force_5m_env`, `env`, `setting`, `default` w zdarzeniu
  dziennika `cache.planned`; (e) model z rodziny w `DANACO_CACHE_DISABLED_MODEL_FAMILIES` → żądanie bez znaczników i bety.

### 2.4 Beta nagłówka 1h

- Diagnoza: **potwierdzona**. `src/cache/planner.ts:87` dokłada betę przy 1h, `src/cache/request-hook.ts:76` scala ją z
  `params.betas`, `src/sdk/messages.ts:196` i `src/sdk/transport.ts:317–336` przenoszą ją do nagłówka `anthropic-beta`.
  Ścieżka działa, lecz 1h nie występuje (2.3).
- Pierwowzór: `chunk-579w43z0.js:126155` — `if (vP === "1h" && Ly() && !Sa.includes(Xmn)) Sa.push(Xmn)` (§2.12).
- Kryterium: w scenariuszu 2.3(a) nagłówek `anthropic-beta` zawiera `extended-cache-ttl-2025-04-11` dokładnie raz; w
  2.3(c) nie zawiera.

### 2.5 Maksimum 4 znaczników i rozmieszczenie

- Diagnoza: **potwierdzona z korektą**. `src/cache/request-hook.ts:60–63` ustala `canMarkApiSystem:false`,
  `forkCachePin:false`, `requestLevelMarker:false`, `forkPinStepBack:false`. Korekta: historia Code CLI nie zawiera
  wpisów `api_system` (`toEntries`, `request-hook.ts:35–37`, mapuje wyłącznie role `user`/`assistant`; doręczenia
  `injectDeliveries`, `src/engine/loop.ts:205–216`, są blokami tekstu użytkownika), więc `canMarkApiSystem` zmienia wynik
  dopiero razem z przepisaniem mid-conversation (`midConversationEnabled`, `src/cache/planner.ts:64`, dziś `false`).
  Historia nie ma identyfikatorów wiadomości (`MessageParam`), więc `divergesAtMessageId`/`parentReplyId` wymagają
  indeksu albo nadanego id. Wykluczenie bloków `thinking` i pustych (`src/cache/placement.ts:46–60`) działa w potoku.
- Pierwowzór: `chunk-579w43z0.js:117661` (`ABn`), §3.1–3.11; przypięcie punktu rozwidlenia §3.6; drugi slot §3.5, §3.11.
- Kryterium: (a) łącznie ≤ 4 znaczników w każdym żądaniu (system + tools + messages + poziom żądania); (b) odpowiedź
  asystenta zakończona blokiem `thinking` nie niesie znacznika — stoi on na poprzedniej stemplowalnej wiadomości;
  (c) sesja fork (`src/tools/agents/fork.ts`, dziecko dziedziczy `messages`) ma znacznik na ostatniej wiadomości
  odziedziczonej (punkt rozwidlenia), także po kolejnych turach; (d) gałąź `/branch` albo `/rewind` z rozbieżną historią
  ma drugi znacznik przed punktem rozbieżności, gdy nie ma znacznika żądania.

### 2.6 Granica statyczny/dynamiczny promptu systemowego

- Diagnoza: **potwierdzona z korektą numerów**. Prompt składa `systemPrompt` (`src/engine/engine.ts:246–249`, nie
  148–150) jako jeden napis: `keys.systemPrompt` + wykaz narzędzi natywnych (`withStartCatalog`,
  `src/tools/bridge/catalog.ts:96–98`, wywołanie `engine.ts:456`) + `Working directory`/`Platform` + „Project
  instructions:” z `DANACO.md`. `request-hook.ts:29–33` daje 1 część, `:56` `projectBlocks` puste i
  `globalStrategy:false`; w efekcie `system` **nie ma żadnego znacznika** (pomiar w §1), bo bez strategii globalnej bloki
  mają `cacheScope:null`. Magazyn sekcji `src/core/prompt-assembly.ts` (marker `:20`, `assemble` `:81–94`) i
  `catalogSection` (`catalog.ts:101–103`) nie są używane w potoku. Literał tożsamości toru subskrypcyjnego dokłada SDK
  jako blok 0 (`src/sdk/messages.ts:208–211`).
- Pierwowzór: `chunk-c39a0cpy.js:244` (`sU = "__SYSTEM_PROMPT_DYNAMIC_BOUNDARY__"`), `chunk-heawfek5.js:159–235`
  (`TOs`): przy strategii globalnej z markerem — części przed markerem dzielone `kOs` na bloki `global`, część po
  markerze w jeden blok `org` (albo `null`, gdy bloków `global` > 1), blok CLAUDE.md `null`;
  `chunk-579w43z0.js:130479–130488` (`HQr`) daje `cache_control` każdemu blokowi o zasięgu ≠ null (§4.1–4.5).
- Kryterium: `system` na drucie ma blok statyczny (prompt bazowy i wykaz narzędzi natywnych) ze znacznikiem
  `scope:"global"`, blok dynamiczny (katalog roboczy, platforma) ze znacznikiem bez `scope`, blok `DANACO.md` bez
  znacznika; tekst `__SYSTEM_PROMPT_DYNAMIC_BOUNDARY__` nie występuje w żadnym żądaniu; zmiana `DANACO.md` albo katalogu
  roboczego nie zmienia bajtów bloku statycznego; łącznie ≤ 4 znaczników.

### 2.7 Znacznik na ostatniej definicji narzędzia i `defer_loading`

- Diagnoza: **potwierdzona z korektą**. `markLastTool` (`src/cache/tool-markers.ts:22–37`) pomija `defer_loading:true`
  (`:18–20`) i działa w potoku (pomiar §1). Code CLI nie wysyła `defer_loading`: `wireTools` (`engine.ts:222–230`) i
  `catalogWire` (`catalog.ts:110–115`) kopiują tylko `name`, `description`, `input_schema`.
- Pierwowzór: §1.4, `chunk-qdnz75ea.js` (zdejmowanie znacznika z narzędzi odroczonych).
- Kryterium: ostatnie narzędzie na drucie niesie znacznik; po dodaniu do rejestru narzędzia z `defer_loading:true` na
  końcu listy (pole przenoszone przez `wireTools`) znacznik stoi na ostatnim narzędziu bez `defer_loading`.

### 2.8 Degradacja po 400

- Diagnoza: **potwierdzona**. `classifyWireError` i `MarkerDegradation` (`src/cache/wire-errors.ts:39–97`) nie są
  wołane poza `src/cache`; `requestTurn` (`src/engine/loop.ts:145–180`) nie łapie błędu, `runLoop` (`:221–249`) go
  przepuszcza. Zaślepka potwierdza: jedno żądanie, wyjątek `API_400`.
- Pierwowzór: `chunk-579w43z0.js:126885–126894` — stan `idle → retrying → spent`, akcja `retry:prompt-end-mark` przy 400
  z `cache_control`; `:126896–126905` po wyczerpaniu żadne żądanie poboczne nie niesie znacznika; `:127020–127028`
  `retry:api-system-cache-demote` (odmowa proxy na ogonie api_system); §5.1–5.3.
- Kryterium: (a) 400 `…cache_control…not permitted` na pierwszym żądaniu → dokładnie jedno ponowienie bez znacznika
  końca promptu (znacznika ostatniej wiadomości), tura kończy się `completed`; (b) drugi taki 400 w ponowieniu → stan
  `spent`, tura kończy się błędem, a kolejne żądania sesji nie niosą tego znacznika; (c) 400 bez `cache_control` → bez
  ponowienia; (d) zdarzenie dziennika `cache.degraded` z akcją.

### 2.9 Normalizacja usage i scalanie klatek strumienia

- Diagnoza: **potwierdzona i rozszerzona**. Istnieją trzy różne reguły scalania klatek i dwie normalizacje:
  `src/sdk/message-accumulator.ts:142–152` (`message_delta` nadpisuje pola różne od null),
  `src/gateway/rotation.ts:72–112` (`UsageScanner`, nadpisanie rozwinięciem obiektu, `:100`),
  `src/cache/usage.ts:54–72` (`mergeUsageFrame`, maksimum per pole — jedyna zgodna z pierwowzorem, nieużywana);
  `src/gateway/ledger.ts:39–47` (`normalizeUsage`, cztery pola, bez `cache_creation`) i `src/cache/usage.ts:38–52`.
  `engine.ts:372–385` zapisuje surowe `message.usage` (`:382`).
- Pierwowzór: `chunk-7d5hyb8c.js:47160` (`B4`, normalizacja, null → 0), `:50255–50346` (`mF`/`hF`, maksimum per pole,
  `cache_creation` per klucz; suma 5m+1h, gdy brak `cache_creation_input_tokens`), §6.1–6.4.
- Kryterium: odpowiedź z `message_start.usage`
  `{input_tokens:40, cache_read_input_tokens:3000, cache_creation:{ephemeral_1h_input_tokens:500}}` i
  `message_delta.usage` `{output_tokens:7, cache_read_input_tokens:0}` → w `usage.settled`
  `cache_read_input_tokens:3000` (maksimum, nie 0), `cache_creation_input_tokens:500`, `ephemeral_1h_input_tokens:500`;
  księga bramy `usage-ledger.json` zawiera te same liczby; w `src/` istnieje jedna funkcja normalizacji
  (`src/cache/usage.ts`).

### 2.10 Księga cache, diagnoza chybień, detektor pokrycia, audyt ogona

- Diagnoza: **potwierdzona z korektą**. `PromptCacheLedger` (`src/cache/prompt-cache-ledger.ts:209`; ścieżka
  `src/core/prompt-cache-ledger.ts` z zadania nie istnieje), `diagnoseMiss` (`src/cache/miss-diagnosis.ts:204`),
  `fingerprint`/`compareFingerprints` (`:84`, `:145`), `assessCoverage` (`src/cache/coverage.ts:35`) — bez wywołań w
  potoku. Korekta: `auditTail` jest wołany w potoku (`src/cache/planner.ts:76–86`), lecz wynik ginie, bo `engine.ts:461`
  bierze tylko `.params`.
- Pierwowzór: księga `chunk-4fa5b8w5.js:2256–2455` (`Ue.record` `:2309`: cold/uncached/hit/miss/expected, okno
  oczekiwanego spadku `:2315`, próg 0,95 i 2000 tokenów; `Et` per źródło `:2387`; `expectDrop` `:2303`, `:2394`,
  `Bht` `:2443`); zerwanie `fae` `chunk-579w43z0.js:78426–78428`; przyczyny `:78900–79112`; pokrycie `nua`
  `chunk-9zwj111x.js:399`, wywołanie `chunk-579w43z0.js:127046–127048`; ogon `T9r` `:117732` (§7, §8, §5.5, §10).
- Kryterium: sekwencja żądań w zaślepce z `usage` sterowanym scenariuszem: 1. `cold`; 2. read ≥ 95 % → `hit`;
  3. zmiana `DANACO.md` albo narzędzi i spadek read o ≥ 2000 → `miss` z przyczyną `system_prompt_changed` /
  `tools_changed`; 4. po kompaktacji → `expected`; trzy żądania z `input_tokens ≥ 20000` i cache < 10 % → jedno
  ostrzeżenie pokrycia (zdarzenie `cache.coverage`), czwarte → `already_fired`; zdarzenie `cache.settled` niesie powód
  ogona z rankingu §10.2.

### 2.11 Panel i wiersz statusu, symulacja, wyjaśnienie unieważnienia (ponad pierwowzór)

- Diagnoza: **potwierdzona**. `cachePanelView` (`src/cache/view-model.ts:31`), `simulate` (`src/cache/simulation.ts:30`),
  `explainInvalidation` (`src/cache/invalidation.ts:20`), `statusLine` (`src/cache/prompt-cache-ledger.ts:275`) — bez
  wywołań poza `src/cache` i testami. Brak polecenia Operatora; `CommandContext` (`src/commands/types.ts:58–76`) nie ma
  danych cache.
- Pierwowzór: brak (pozycja nowa).
- Kryterium: polecenie `/cache` w sesji po dwóch turach zwraca panel z liczbami z dziennika (hitRatio, tokeny read i
  write, TTL, wygaśnięcie, ostatnie chybienie z przyczyną), listą znaczników ostatniego żądania, wyjaśnieniem
  unieważnienia po zmianie `DANACO.md` i tabelą symulacji polityk; wiersz statusu cache w protokole usługi zawiera te
  same liczby.

### 2.12 Allocator (ponad pierwowzór)

- Diagnoza: **potwierdzona**. `createAllocator` (`src/cache/allocator.ts:53`) i `applyCachePlan`
  (`src/cache/wire-hook.ts:36`) bez wywołań; aktywna jest tylko ścieżka `planRequest`.
- Kryterium: §5 (decyzja) i agent D.

### 2.13 Próg 1024 tokenów dla api_system

- Diagnoza: **potwierdzona z korektą znaczenia**. `DANACO_CACHE_API_SYSTEM_MIN_INPUT_TOKENS` (`src/cache/keys.ts:48`)
  czyta tylko `apiSystemMarkerUnsupported` (`src/cache/coverage.ts:61`). W pierwowzorze (§5.4, stała `FQr` §11.2, `dIt`
  `chunk-579w43z0.js:127032–127040`) próg nie blokuje znacznika, lecz rozstrzyga, czy brak dowodu cache przy znaczniku
  api_system oznacza „proxy nie wspiera” (flaga `M6s`, która wyłącza znacznik api_system w rozmowie).
- Kryterium (skorygowane według `dIt`): przy włączonym znaczniku ogona api_system (mid-conversation) flagę ustawia
  odpowiedź bez żadnego `usage` (suma wejścia, odczytu i zapisu równa 0) albo odpowiedź z zapisem cache przy
  `input_tokens < 1024`; odpowiedź z zapisem przy `input_tokens ≥ 1024` i odpowiedź z samym odczytem flagi nie ustawiają.
  Po ustawieniu flagi kolejne żądanie ma znacznik na ostatniej wiadomości zamiast na api_system. Historia Code CLI nie
  zawiera dziś wpisów api_system (przepisywanie mid-conversation wyłączone), więc kryterium sprawdzają testy
  jednostkowe `tests/cache/recovery.test.ts` i `tests/cache/coverage.test.ts`.

### 2.14 Cache przy kompaktacji

- Diagnoza: **potwierdzona z korektą numeru**. `compactHistory` (`src/engine/loop.ts:129–143`, nie 126) buduje żądanie
  bez `tools` (`:130–135`); prefiks cache zaczyna się od `tools`, więc żądanie kompaktacji chybia w całości. Brak powrotu
  po błędzie: wyjątek przerywa turę.
- Pierwowzór: `chunk-579w43z0.js:112834–112900` — przy `tengu_compact_cache_prefix` (domyślnie `true`) kompakcja idzie
  jako fork z `cacheSafeParams` (ten sam model, system, narzędzia i historia), `querySource:"compact"`, `maxTurns:1`,
  `skipCacheWrite:true`; brak tekstu w odpowiedzi albo błąd → zdarzenie `tengu_compact_cache_sharing_fallback`
  (`no_text_response` albo `error`) i żądanie samodzielne.
- Kryterium: żądanie kompaktacji ma `system`, `tools` i prefiks `messages` bajtowo równe ostatniemu żądaniu tury
  (porównanie `canonicalJson` bez `cache_control`), znacznik wiadomości cofnięty o jedną pozycję (skipCacheWrite) i
  dopisaną na końcu wiadomość z poleceniem streszczenia; odpowiedź 500 albo bez tekstu → drugie żądanie samodzielne,
  historia zastąpiona streszczeniem, zdarzenie `cache.compact` z `mode:"fallback"`.

### 2.15 Oczekiwany spadek po kompaktacji (`expectDrop`)

- Diagnoza: **potwierdzona**. `expectDrop` (`src/cache/prompt-cache-ledger.ts:114`, `:230`) bez wywołań z `loop.ts`
  (`compactIfNeeded`, `:195–202`, woła tylko `events.compacted`).
- Pierwowzór: `chunk-4fa5b8w5.js:2303`, `:2394`, `:2443` (`Bht`), wynik `expected` w oknie TTL (`:2315`), §8.3, §7.5.
- Kryterium: pierwsze żądanie po kompaktacji ze spadkiem read ≥ 2000 ma `outcome:"expected"`, nie `miss`, a
  `recache_tokens_if_cold` w panelu ma wartość `null`.

## 3. Mapa potoku żądania

| Krok | Miejsce | Dane | Pozycje wpinane |
|---|---|---|---|
| 1. Start sesji | `src/engine/engine.ts:252–333` `createEngine` | klucze, `auth`, brama (`createEngineGateway`, `:257`), rejestr narzędzi, wykaz startowy (`:289`), `cacheKeys` (`:333`) | A: źródło kontekstu TTL; D: wybór planisty |
| 2. Instrukcje | `engine.ts:334–336` `loadSystemInstructions` | treść `DANACO.md` | B: blok projektu |
| 3. Dziennik | `engine.ts:359–385` `openJournal`, `recordUsage` | `events.jsonl` | C: `usage.settled` znormalizowane, `cache.settled`; A: `cache.planned` |
| 4. Pętla | `engine.ts:450–479` `loop` → `runLoop` | `system` (`:456`), `tools` (`:457`), `send` (`:459`), `prepare` (`:461`), `compaction` (`:462–466`), `events` (`:469–475`) | A: `:461`; B: `:246–249`; C: opcja po `:467` i `:469–475` |
| 5. Tura | `src/engine/loop.ts:221–249` `runLoop` → `requestTurn` `:145–180` | `base` → `prepare` (`:155`) → `send` (`:161`) | C: ponowienie po 400, zdarzenie żądania |
| 6. Plan | `src/cache/request-hook.ts:40–85` `applyRequestPlan` → `src/cache/planner.ts:57–89` `planRequest` | TTL (`resolveTtl`), bloki `system`, `markLastTool`, `selectMarkerIndices`, `auditTail`, bety | A: TTL i evict; B: system i rozmieszczenie; D: planista alternatywny |
| 7. SDK | `src/sdk/messages.ts:129–205` `stream` → `#requestFor` | tożsamość (`:208–211`), `serializeBody` (`src/sdk/wire.ts:75–82`), bety (`:196`) | A: typy `evict_on_complete` i znacznika żądania |
| 8. Transport | `src/sdk/transport.ts:317–336` | nagłówek `anthropic-beta` | — |
| 9. Brama | `src/gateway/engine-gateway.ts:108–199` → `createRotatingFetch` (`src/gateway/rotation.ts`) | wybór konta, `UsageScanner` (`:72`), `ledger.record` (`:176`), `limits` (`account-limits.ts:59–100`), filtr nagłówków (`gateway/keys.ts:18–30`) | A: stan overage; C: jedna normalizacja |
| 10. Strumień | `src/sdk/messages.ts:145–170`, `src/sdk/message-accumulator.ts:142–152` | klatki SSE, `usage` | C: `mergeUsageFrame` |
| 11. Wynik tury | `loop.ts:234–237` `events.message` → `engine.ts:471–474` | `Message`, `requestId` | C: księga, diagnoza, pokrycie |
| 12. Kompakcja | `loop.ts:195–202` `compactIfNeeded` → `:129–143` `compactHistory`; `src/engine/turns.ts:286–289` `compacted` | streszczenie | C: wspólny prefiks, powrót, `expectDrop` |
| 13. Prezentacja | `src/commands/builtin/*.ts`; `CommandContext` budowany w `src/service/runner.ts:289` i `src/launcher/slash.ts:52`; `src/service/protocol.ts` | tekst polecenia, wiersze protokołu | D: `/cache`, wiersz statusu |

### 3.1 Źródła danych łańcucha TTL w Code CLI

| Wejście `TtlContext` | Pierwowzór | Źródło w Code CLI |
|---|---|---|
| `subscriber` | `Ct()` — konto subskrypcyjne | rodzaj konta aktywnego w grupie: `accounts.activeFor(group)` (`src/gateway/accounts.ts:257`) i `AccountView.kind` (`:46–57`, `:338–356`) ∈ {`oauth`, `token`} → `true`, `apiKey` → `false`; zgodne z `pathKindForAuthKind` (`src/sdk/auth-contract.ts:46–48`). Przy rotacji konto ustalone przed żądaniem jest kontem aktywnym grupy. |
| `usingOverage` | `wi().isUsingOverage` z nagłówków (`chunk-4fa5b8w5.js:1569`) | nagłówki `anthropic-ratelimit-unified-status` i `anthropic-ratelimit-unified-overage-status` docierają do bramy (`src/gateway/keys.ts:18–30` przepuszcza `anthropic-ratelimit-unified-*`); `ratelimitWindows` (`src/gateway/exclusion.ts:81–98`) pomija okna `overage*`, a `evaluateResponse` (`src/gateway/account-limits.ts:59–100`) nie zapisuje stanu overage — potrzebne pole `overage` w `AccountEntry` i odczyt per konto z `gateway.limits` |
| `querySource` | źródło zapytania | wątek główny: `repl_main_thread` (sesja interaktywna) albo `sdk` (tryb usługi); podagent: `agent:<numer>`, gdy w środowisku jest `DANACO_AGENT_NUMBER` (`src/tools/agents/runner.ts:204`); kompakcja: `compact` |
| `settingTtlMain/Subagent` | `promptCacheTtl`/`subagentPromptCacheTtl` z ustawień | pliki `danaco.settings.json` (`src/config/settings.ts:56–86`); warstwa pliku jest scalana ze środowiskiem (`mergeSettings`, `:89–95`), więc rozróżnienie powodu `env`/`setting` wymaga osobnego odczytu warstwy pliku (`loadSettingsLayer(discoverSettingsFiles(cwd, HOME))`) |
| `agentFrontmatterTtl` | `agentCacheTtlOverride` z definicji agenta | brak pola w definicjach agentów Code CLI; nowe pole `cacheTtl` definicji przekazywane podagentowi zmienną `DANACO_CACHE_AGENT_TTL` |
| `cachingDisabledForModel` | flagi rodzin modeli | `cachingDisabledForModel(model, keys)` (`src/cache/ttl-policy.ts:38–41`) |
| `live5mModel` | `Bni(...) && tengu_tidy_frost` (domyślnie `false`) | `false` — flaga pierwowzoru jest domyślnie wyłączona |

## 4. Podział na agentów wdrożenia

Zasady wspólne: każdy agent pracuje we własnym worktree `cache-<id>`; ścieżki są rozłączne; w `src/engine/engine.ts`
i `src/engine/loop.ts` każdy agent zmienia wyłącznie przydzielone zakresy, rozdzielone co najmniej jednym
niezmienionym wierszem; importy w `engine.ts` każdy agent dopisuje we własnym miejscu. Kolejność scaleń: A → B → C → D.
Kontraktami między agentami są nazwy opcji i schematy zdarzeń dziennika z tej sekcji — żaden agent nie importuje
symbolu tworzonego przez innego agenta.

### 4.1 Miejsca wspólne w `engine.ts` i `loop.ts`

| Plik | Zakres (rewizja `587b6432`) | Agent | Zmiana |
|---|---|---|---|
| `engine.ts` | `:24` (import z `../cache/index.ts`) | A | dopisanie importów A w tym wierszu |
| `engine.ts` | wiersz nowy po `:56` | D | import D |
| `engine.ts` | wiersz nowy po `:86` | B | import B (jeżeli potrzebny) |
| `engine.ts` | wiersz nowy po `:89` | C | import C |
| `engine.ts` | `:123–155` interfejs `Engine` i wiersz nowy po `:556` (`gateway,`) | D | `cache(): CacheStatus` z dziennika |
| `engine.ts` | `:246–249` `systemPrompt` | B | napis z markerem granicy i stałym separatorem części |
| `engine.ts` | `:333` `cacheKeys` | A | utworzenie kontekstu żądania cache (`createCacheRequestContext`) obok `cacheKeys` |
| `engine.ts` | `:370–385` `recordUsage` | C | znormalizowane `usage`, księga, zdarzenia `cache.*` |
| `engine.ts` | `:461` `prepare` | A | `prepare: (params) => cacheRequest.prepare(params)` |
| `engine.ts` | wiersz nowy po `:467` (`classifier`) oraz `:469–475` (`events`) | C | opcja `recovery` i obsługa `events.request` |
| `loop.ts` | cały plik | C | jedyny agent zmieniający `loop.ts` |

### 4.2 Agent A „ttl”

- Ścieżki: `src/cache/ttl-policy.ts`, `src/cache/ttl-source.ts` (nowy: kontekst TTL z konta, limitów, środowiska,
  ustawień), `src/cache/evict.ts` (nowy), `src/cache/keys.ts` (nowe zmienne), `src/sdk/types.ts`
  (`CacheControl.evict_on_complete`, `MessageCreateParams.cache_control`), `src/gateway/exclusion.ts`,
  `src/gateway/account-limits.ts` (stan overage), `src/tools/agents/*` (pole `cacheTtl` definicji →
  `DANACO_CACHE_AGENT_TTL`; katalog `src/tools/native` wyłączony), `src/config/registry-data.ts` (wpisy zmiennych),
  testy `tests/cache/pipeline/ttl.test.ts`.
- `engine.ts`: `:24`, `:333`, `:461`.
- Kontrakt z B: A przekazuje do `applyRequestPlan` opcje `querySource`, `ttl` (pełny `TtlContext`) i nową opcję
  `requestLevelMarker: boolean`; B dodaje jej obsługę w `request-hook.ts` (domyślnie `false`). Znacznik żądania i betę
  evict A dokłada po `applyRequestPlan` w `src/cache/evict.ts`.
- Dziennik: zdarzenie `cache.planned`
  `{querySource, systemTtl, messagesTtl, reason, subscriber, usingOverage, betas, evictOnComplete}`.
- Zmienne nowe: `DANACO_CACHE_SUBAGENT_EVICT` (boolean, `false`), `DANACO_CACHE_AGENT_TTL` (optional),
  `DANACO_CACHE_QUERY_SOURCE` (optional, nadpisanie źródła); każda z wpisem w rejestrze i testem rejestru.
- Odbiór: kryteria §2.2, §2.3, §2.4; testy `todo` grupy „A ttl”.

### 4.3 Agent B „placement”

- Ścieżki: `src/cache/request-hook.ts`, `src/cache/planner.ts`, `src/cache/placement.ts`, `src/cache/system-blocks.ts`,
  `src/cache/tool-markers.ts`, `src/cache/midconv.ts`, `src/tools/bridge/catalog.ts` (`withStartCatalog`,
  `catalogSection`), `src/core/prompt-assembly.ts` (o ile B użyje magazynu sekcji), testy
  `tests/cache/pipeline/placement.test.ts`.
- `engine.ts`: `:246–249` i ewentualny import po `:86`. `LoopOptions.system` pozostaje napisem: `systemPrompt` wstawia
  `__SYSTEM_PROMPT_DYNAMIC_BOUNDARY__` (z `keys.boundaryMarker`) i stały separator części, wykaz narzędzi natywnych leży
  przed markerem; `systemParts` (`request-hook.ts:29–33`) dzieli napis na części, blok `DANACO.md` rozpoznaje po
  nagłówku i wpisuje do `projectBlocks`, włącza `globalStrategy`. Każda ścieżka wysyłająca `options.system` przechodzi
  przez `prepare` (`loop.ts:136`, `:155`), co sprawdza test (marker nie trafia na drut).
- Flagi rozmieszczenia: `canMarkApiSystem` przekazywane opcją `canMarkApiSystem?: boolean` (domyślnie `true`; C
  przekazuje stan `MarkerDegradation.canMarkApiSystem()`); `forkCachePin` z indeksu punktu rozwidlenia (opcja
  `forkPointIndex?: number`, wypełniana dla sesji fork); `requestLevelMarker` z opcji A; `selectMarkers` (kontrakt z D,
  §4.5); `skipCacheWrite` z opcji (kontrakt z C dla kompaktacji).
- Odbiór: kryteria §2.1, §2.5, §2.6, §2.7, §2.13.

### 4.4 Agent C „resilience”

- Ścieżki: `src/engine/loop.ts` (wyłącznie C), `src/cache/wire-errors.ts`, `src/cache/usage.ts`,
  `src/cache/prompt-cache-ledger.ts`, `src/cache/miss-diagnosis.ts`, `src/cache/coverage.ts`, `src/cache/tail-audit.ts`,
  `src/cache/recovery.ts` (nowy: stan degradacji, `adjust` i `recover`), `src/cache/session-ledger.ts` (nowy: zapis
  zdarzeń `cache.*`), `src/sdk/message-accumulator.ts` (`mergeUsageFrame`), `src/gateway/rotation.ts` (`UsageScanner`),
  `src/gateway/ledger.ts` (usunięcie własnej `normalizeUsage` na rzecz `src/cache/usage.ts`), testy
  `tests/cache/pipeline/resilience.test.ts`.
- `engine.ts`: `:370–385`, wiersz po `:467`, `:469–475`, import po `:89`.
- `loop.ts`: `requestTurn` łapie `ApiError` i woła `recovery.recover(error, params)`; zwrócone `params` → jedno
  ponowienie; `recovery.adjust(params)` po `prepare` usuwa znacznik po stanie `spent`; nowe
  `LoopEvents.request?(params, requestId)`; `compactHistory` buduje żądanie z `system`, `tools` i całą historią
  (wspólny prefiks) przez `prepare` z `skipCacheWrite`, z powrotem do żądania samodzielnego po błędzie albo braku
  tekstu; po kompaktacji C woła `expectDrop` toru `main`.
- Dziennik (kontrakt z D): `cache.settled` `{requestId, lane, querySource, usage (NormalizedUsage), outcome,
  attribution?, summary (PromptCacheSummary), markers [{where, index, ttl, scope?}], tail {reason, unexcusedTokens},
  planner}`; `cache.degraded` `{requestId, action, state}`; `cache.coverage` `{verdict}`;
  `cache.compact` `{mode: "shared" | "fallback", reason?}`.
- Odbiór: kryteria §2.8, §2.9, §2.10, §2.14, §2.15.

### 4.5 Agent D „operator”

- Ścieżki: `src/cache/view-model.ts`, `src/cache/simulation.ts`, `src/cache/invalidation.ts`, `src/cache/allocator.ts`,
  `src/cache/breakpoints.ts`, `src/cache/segments.ts`, `src/cache/cost-model.ts`, `src/cache/forecast.ts`,
  `src/cache/estimator.ts`, `src/cache/ledger.ts`, `src/cache/wire-hook.ts`, `src/cache/status.ts` (nowy: reduktor
  zdarzeń `cache.*` z dziennika), `src/cache/planner-select.ts` (nowy), `src/commands/builtin/cache.ts` (nowy),
  `src/commands/index.ts`, `src/commands/types.ts`, `src/view/*`, testy `tests/cache/pipeline/operator.test.ts`.
- `engine.ts`: `:123–155`, wiersz po `:556`, import po `:56`.
- Pliki drugiej orkiestracji (`src/service/runner.ts:289`, `src/launcher/slash.ts:52`, `src/service/protocol.ts`): po
  jednym wierszu (pole `cache` w `CommandContext`, wiersz statusu w protokole); jeżeli scalenie z
  `danacotools-session` grozi konfliktem, zmiana trafia do `remaining` z dokładną treścią.
- Planista: zmienna `DANACO_CACHE_PLANNER` (`prototype` domyślnie, `allocator`); wybór w `src/cache/planner-select.ts`,
  przekazywany do `planRequest` opcją `selectMarkers?: (input) => Placement`, którą dodaje B (domyślnie
  `selectMarkerIndices`).
- Odbiór: kryteria §2.11, §2.12; testy `todo` grupy „D operator”.

## 5. Decyzja: allocator

Allocator zostaje i jest wpięty jako planista alternatywny wybierany zmienną `DANACO_CACHE_PLANNER`; nie jest usuwany:

1. `simulate` (`src/cache/simulation.ts:30`) przyjmuje `Allocator`, a `cachePanelView` (`src/cache/view-model.ts:31`)
   — `CachePlan`; obie pozycje są wymagane w potoku, więc usunięcie allocatora usuwa panel i symulację.
2. Allocator nie zna reguł drutu: stemplowalności (§3.1–3.2), znacznika narzędzi, bloków `system` z zasięgiem, TTL z
   łańcucha i bet. W trybie `allocator` zastępuje wyłącznie wybór indeksów wiadomości (`selectMarkerIndices`), wybierając
   spośród pozycji stemplowalnych; system, narzędzia, TTL, bety i audyt ogona pozostają w `planRequest`. Działa jeden
   planista na raz, bez drugiej ścieżki nakładania znaczników (`applyCachePlan` przestaje być potrzebne na drucie).
3. Model zysku (`spanGain`, `src/cache/breakpoints.ts:35–45`) liczy odczyt każdego odcinka osobno, podczas gdy odczyt
   cache obejmuje cały prefiks do znacznika, a stabilność T2 = 0,4 (`DANACO_CACHE_STABILITY_T2`) obniża wartość
   znacznika końca rozmowy, który w pętli agentowej daje większość odczytów. Przewaga nad pierwowzorem nie jest
   wykazana, dlatego domyślnym planistą jest `prototype`. D dostarcza test porównawczy na zaślepce (10 tur, suma
   `cache_read_input_tokens` liczona przez zaślepkę z najdłuższego wspólnego oznaczonego prefiksu); jeżeli `allocator`
   przegrywa, panel symulacji pokazuje różnicę, a ustawienie pozostaje opcją Operatora.
4. Wynik testu porównawczego (`tests/cache/pipeline/operator.test.ts`, zaślepka liczy odczyt z najdłuższego zapisanego
   prefiksu w oknie 20 bloków przed znacznikiem, 4 znaki na token, 10 tur po 6000 znaków wiadomości i odpowiedzi):
   `prototype` 295 904 tokenów odczytu, `allocator` 261 192 (−11,7 %). Allocator nie stawia znacznika wiadomości w
   pierwszym żądaniu (prognoza bez odstępu daje jeden odczyt i ujemny zysk zapisu), a od szóstej tury stawia go na
   granicy T1/T2 zamiast na ostatniej wiadomości. Domyślnym planistą pozostaje `prototype`.
## 6. Szkielet testu potoku

- `tests/cache/pipeline/gateway-stub.ts`:
  - `startGatewayStub(script)` — serwer `Bun.serve` na `127.0.0.1`, rejestruje `RecordedRequest`
    `{index, path, headers, body}`, odpowiada `StreamReply` (SSE z `startUsage`/`deltaUsage`, nagłówki) albo
    `ErrorReply` (status, `invalid_request_error`, komunikat, `x-should-retry: false`); żądania asystentów nadzorujących
    (`# Asystent ` w `system`) są pomijane;
  - `startPipelineSession(script, env)` — sesja `createEngine` z `DANACO_AUTH_API_KEY` i `DANACO_AUTH_API_URL`
    wskazującym zaślepkę, katalog w `tmpdir()`, hooki bez działań; `journal()` czyta `events.jsonl`, `close()` sprząta;
  - `cacheMarkers(body)` — lista znaczników `{where: request | tools | system | messages, index, block, control}`;
  - `betasOf(request)` — bety z nagłówka `anthropic-beta`.
- `tests/cache/pipeline/pipeline.test.ts`: test rejestracji (znaczniki, ostatnie narzędzie, `usage.settled`), test
  stanu wyjściowego 400 (jedno żądanie, wyjątek — agent C zastępuje go testem ponowienia) i 15 testów `todo` z
  kryteriami agentów. Każdy agent zamienia testy `todo` swojej grupy na testy wykonywane we własnym pliku
  `tests/cache/pipeline/<agent>.test.ts` i usuwa z `pipeline.test.ts` wyłącznie wiersze swojej grupy.
- Sesja subskrypcyjna (A): `DANACO_AUTH_TOKEN` zamiast `DANACO_AUTH_API_KEY` w `env` `startPipelineSession`
  (`DANACO_AUTH_API_KEY` należy wtedy nadpisać pustą wartością); SDK dokłada literał tożsamości jako blok 0 `system`
  (`Messages.withIdentity`, `src/sdk/messages.ts`); migawka panelu `/cache` obejmuje ten blok.

## 7. Integracja (gałąź `danacotools-cache`)

- `tests/cache/pipeline/integration.test.ts`: sesja subskrypcyjna z `DANACO.md`, tura z narzędziem `Read` (wynik i
  doręczenie z pracy w tle), wznowienie z punktem rozwidlenia, kompakcja ze wspólnym prefiksem i odmowa 400 z jednym
  ponowieniem; emulator `CacheEmulator` (`gateway-stub.ts`) liczy odczyt z najdłuższego zapisanego prefiksu, a zapis
  zgłasza wyłącznie w koszykach TTL. Test sprawdza TTL i bety, bloki systemu z granicą, rozmieszczenie (limit 4,
  przypięcie rozwidlenia, cofnięty znacznik kompaktacji), usage z koszyków, trafienie kompaktacji w cache tury, wyniki
  księgi (cold, hit, hit po wznowieniu, expected po kompaktacji, miss po zdjęciu znacznika końca) i panel `/cache`.
- Odmowa bety `prompt-caching-scope-2026-01-05` (komunikat „Unexpected value(s) … for the `anthropic-beta`” albo
  `beta_header:`) daje jedno ponowienie bez `scope` i bez bety; stan `scopeRefused` trafia do `cache.degraded` i jest
  odtwarzany po wznowieniu (pierwowzór: `TFo` i `Lc(Ft, Q1e)`, `chunk-579w43z0.js:127237–127256`).
- Księga cache wznowionej sesji odtwarza tory z `cache.settled`; próg kompaktacji liczy zajętość kontekstu z
  `usage` po normalizacji (zapis z koszyków TTL, gdy brak pola zbiorczego).

## 8. Zmiany po kontroli integracji

Ustalenia z sekcji 2 zastąpione po kontroli (odbiór: `pipeline-acceptance.md`):

- §2.7: definicje narzędzi nie niosą znacznika — `tz` (`chunk-579w43z0.js:75957`) ustawia `cache_control` tylko z
  opcji, której żadne wywołanie nie przekazuje; moduł `tool-markers` usunięty.
- §2.8: `retry:prompt-end-mark` dotyczy wyłącznie żądań pobocznych z `isMarkWanted` (`PBn` `:117812–117818`, `Fh`
  `:126270–126277`), a stan `Ng` żyje w jednym wywołaniu modelu; w wątku głównym 400 z `cache_control` bez znacznika
  api_system przechodzi jako błąd tury, kryteria (a) i (b) nie obowiązują.
- §2.1 i §2.3: pole `ttl` trafia na drut wyłącznie przy 1h (`vP`, `Iv` `:125077–125078`).
- §2.5 kryterium (c): przypięcie punktu rozwidlenia wyłącznie przy `DANACO_CACHE_FORK_PIN` (flaga `tengu_basalt_spur`,
  domyślnie wyłączona; `forkCachePin` `:130386`).
- §2.6: wariant bez zasięgu global przy narzędziach MCP wyłącznie bez markera granicy (`TOs`, `chunk-heawfek5.js:162`).
- §2.10: wznowiona sesja porównuje pierwsze żądanie z odciskiem z pliku `cache-baseline.json` katalogu sesji.
- §3.1: źródło `sdk` w trybie usługi przez `EngineOptions.querySource`.
