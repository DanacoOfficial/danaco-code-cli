<!-- Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official -->
<!-- (c) 2026 Danaco Official. All rights reserved. Danaco Code 1.1.0 -->
# Wpięcie pamięci, kontekstu i kompakcji w potok sesji Code CLI — analiza i podział wdrożenia

Dokument zamyka audyt Operatora dla zakresu PAMIĘĆ oraz KONTEKST I KOMPAKCJA: dla każdej pozycji
podaje stan kodu z wierszami, korektę diagnozy, zachowanie wzorcowe pierwowzoru (plik, wiersz,
algorytm, stałe) i kryterium odbioru sprawdzalne testem potoku. Część 6 ustala interfejsy styku
z orkiestracjami cache i sesji, część 7 dzieli wdrożenie na czterech agentów z rozłącznymi
ścieżkami, część 8 opisuje szkielet testu potoku i uruchomienie Code CLI poleceniem `bun src/cli.ts`.

## 1. Stan wyjściowy i oznaczenia

| pozycja | wartość |
|---|---|
| gałąź analizy | `danacotools-memory`, worktree `/danaco-nexus/danaco-projects/danaco-code-worktrees/memory` |
| rewizja bazowa | `587b6432` (gałąź `danacotools-engine`, odbiór narzędzi natywnych) |
| `tsc -p tsconfig.json` | 0 błędów (kod wyjścia 0) |
| `bun test` przed szkieletem | 6729 zaliczonych, 2 pominięte, 1 niezaliczony, 6732 testy w 351 plikach |
| `bun test` po szkielecie (rewizja analizy) | 6733 zaliczone, 2 pominięte, 41 `todo`, 1 niezaliczony (ten sam), 6777 testów w 352 plikach; `tsc` 0 błędów |
| test niezaliczony w stanie wyjściowym | „the assembled hook handler reproduces the original output and state for every step of the session scenario” (`/danaco-nexus/danaco-projects/danaco-code/tests/hooks/work-mode/event-wiring.test.ts`) |
| dokumenty styku | zapowiedziane nazwy `wpięcie-potoku.md` i `wznowienie.md` nie powstały; w trakcie analizy orkiestracje opublikowały je pod nazwami angielskimi: `/danaco-nexus/danaco-projects/danaco-code-worktrees/cache/docs/cache/pipeline-wiring.md` (gałąź `danacotools-cache`, rewizja `456f28f3`, w tym zmiany `engine.ts` agentów cache „ttl” i „placement”) i `/danaco-nexus/danaco-projects/danaco-code-worktrees/session/docs/session/resume.md` (gałąź `danacotools-session`, rewizja `4fddb48f`); część 6 jest do nich dopasowana. Zaślepka bramy tego dokumentu ma ten sam kształt odpowiedzi co `/danaco-nexus/danaco-projects/danaco-code-worktrees/cache/tests/cache/pipeline/gateway-stub.ts` |

Oznaczenia plików Code CLI. Katalog repozytorium: `/danaco-nexus/danaco-projects/danaco-code`.
W tabelach używane są nazwy skrócone o znaczeniu podanym niżej; numer po dwukropku to wiersz
w rewizji `587b6432`.

| nazwa skrócona | ścieżka bezwzględna |
|---|---|
| `engine.ts` | `/danaco-nexus/danaco-projects/danaco-code/src/engine/engine.ts` |
| `loop.ts` | `/danaco-nexus/danaco-projects/danaco-code/src/engine/loop.ts` |
| `turns.ts` | `/danaco-nexus/danaco-projects/danaco-code/src/engine/turns.ts` |
| `native-link.ts` | `/danaco-nexus/danaco-projects/danaco-code/src/engine/native-link.ts` |
| `instructions.ts (engine)` | `/danaco-nexus/danaco-projects/danaco-code/src/engine/instructions.ts` |
| `keys.ts (engine)` | `/danaco-nexus/danaco-projects/danaco-code/src/engine/keys.ts` |
| `instructions.ts (memory)` | `/danaco-nexus/danaco-projects/danaco-code/src/memory/instructions.ts` |
| `keys.ts (memory)` | `/danaco-nexus/danaco-projects/danaco-code/src/memory/keys.ts` |
| `memory-store.ts` | `/danaco-nexus/danaco-projects/danaco-code/src/memory/memory-store.ts` |
| `memory-file.ts` | `/danaco-nexus/danaco-projects/danaco-code/src/memory/memory-file.ts` |
| `autocompact.ts` | `/danaco-nexus/danaco-projects/danaco-code/src/core/autocompact.ts` |
| `compaction.ts` | `/danaco-nexus/danaco-projects/danaco-code/src/core/compaction.ts` |
| `context-window.ts` | `/danaco-nexus/danaco-projects/danaco-code/src/core/context-window.ts` |
| `model-catalog.ts` | `/danaco-nexus/danaco-projects/danaco-code/src/core/model-catalog.ts` |
| `keys.ts (core)` | `/danaco-nexus/danaco-projects/danaco-code/src/core/keys.ts` |
| `slash.ts` | `/danaco-nexus/danaco-projects/danaco-code/src/launcher/slash.ts` |
| `cli.ts` | `/danaco-nexus/danaco-projects/danaco-code/src/cli.ts` |
| `runner.ts` | `/danaco-nexus/danaco-projects/danaco-code/src/service/runner.ts` |
| `pricing.ts` | `/danaco-nexus/danaco-projects/danaco-code/src/service/pricing.ts` |
| `events.ts (hooks)` | `/danaco-nexus/danaco-projects/danaco-code/src/hooks/events.ts` |
| `sites.ts (hooks)` | `/danaco-nexus/danaco-projects/danaco-code/src/hooks/sites.ts` |
| `types.ts (commands)` | `/danaco-nexus/danaco-projects/danaco-code/src/commands/types.ts` |
| `resources.ts`, `extra.ts`, `control.ts`, `info.ts` | `/danaco-nexus/danaco-projects/danaco-code/src/commands/builtin/` (pliki o tych nazwach) |
| `types.ts (sdk)` | `/danaco-nexus/danaco-projects/danaco-code/src/sdk/types.ts` |
| `registry-data.ts` | `/danaco-nexus/danaco-projects/danaco-code/src/config/registry-data.ts` |
| `registry.test.ts` | `/danaco-nexus/danaco-projects/danaco-code/tests/config/registry.test.ts` |
| `pipeline.test.ts`, `gateway-stub.ts` | `/danaco-nexus/danaco-projects/danaco-code/tests/memory/pipeline/` (pliki o tych nazwach) |

Oznaczenia pierwowzoru. Katalog: `/danaco-nexus/danaco-projects/danaco-code/engine-2.1.323/workable`;
`579w:112367` oznacza `chunk-579w43z0.js`, wiersz 112367. Skróty pozostałych plików:
`46nq` = `chunk-46nqywa7.js`, `qxb2` = `chunk-qxb2gr8e.js`, `bqg8` = `chunk-bqg8d823.js`,
`1hbn` = `chunk-1hbnb159.js`, `2rhd` = `chunk-2rhdc6tt.js`, `k7qc` = `chunk-k7qcx7jw.js`,
`k2pw` = `chunk-k2pwmz2a.js`, `h2zx` = `chunk-h2zxan7j.js`, `ft14` = `chunk-ft147hxb.js`,
`1wht` = `chunk-1whtwrkf.js`, `8byz` = `chunk-8byzxc52.js`, `swme` = `chunk-swmet864.js`,
`sa2v` = `chunk-sa2ve8sq.js`. Nazwy zdarzeń `tengu_*` są nazwami pierwowzoru; Code CLI zapisuje
odpowiedniki jako zdarzenia dziennika sesji (`events.jsonl`) o nazwach podanych w kryteriach.

## 2. Pamięć — diagnoza, pierwowzór, kryterium

| # | funkcja | stan w kodzie Code CLI (wiersze) | korekta diagnozy audytu | pierwowzór (plik, wiersz, algorytm) | kryterium |
|---|---|---|---|---|---|
| P1 | plik projektu, lokalny, użytkownika | `keys.ts (memory):13-17` (DANACO.md, DANACO.local.md, `.danaco`, `rules`); typy `instructions.ts (memory):15` | potwierdzona; ponadto `instructions.ts (engine):22-25` bierze katalog domowy z `os.homedir()` procesu, a nie z `HOME` środowiska sesji (test w katalogu tymczasowym czyta rzeczywisty `~/.danaco/DANACO.md`), i nie przekazuje `projectRoot`, `managedDir`, `managedContent`, `additionalDirectories`, `excludedDirectories` | lista plików `sa2v:60-61`; kolejność scalania `579w:69398-69520`: Managed (plik, rules, `<managed-settings>`), User, dla każdego katalogu od korzenia do cwd Project i Local, na końcu AutoMem; `tengu_claudemd__initial_load` `579w:69529` z liczbami typów | A1 |
| P2 | AGENTS.md | `keys.ts (memory):17`, kandydaci `instructions.ts (memory):92-98` | potwierdzona | `sa2v:60` (`AGENTS.md`, `.claude/AGENTS.md`) | A1 |
| P3 | import `@ścieżka`, głębokość, wykluczenia, reguły warunkowe | `parseImports` `instructions.ts (memory):139-153`, `MAX_IMPORT_DEPTH=5` `keys.ts (memory):28`, `EXCLUDES` `:26`, `excludeMatcher` `instructions.ts (memory):196-203`, frontmatter `paths` `:156-178` | skorygowana: reguły warunkowe nie są nigdy ładowane — `loadInstructions` wywołuje `loadRulesDir` wyłącznie z `conditional=false` (`instructions.ts (memory):346, 353, 358, 365`) | reguły z `paths` ładowane leniwie przy dotknięciu pasującej ścieżki, przyczyna `path_glob_match` `579w:150427` | A5 |
| P4 | wpięcie w potok | ładowanie raz: `instructions.ts (engine):22-35`, `engine.ts:334-337`; tekst doklejany do `system` jako napis `engine.ts:246-249, 456`; `instructionsLoadedEvents` `instructions.ts (memory):470` i `contentLimits` `:402` bez użycia; hook `InstructionsLoaded` jest w `events.ts (hooks):23`, nikt go nie uruchamia | potwierdzona; skorygowany wzór limitu: kod liczy `max(min, round(okno × 0,05))` (`instructions.ts (memory):404`), pierwowzór mnoży także przez liczbę znaków na token (4, dla części modeli 3) — dla okna 1 000 000 Code CLI daje 50 000 znaków zamiast 200 000 | limit pliku `oQe` `579w:68669-68676` = `max(40000, round(okno × 0,05 × znaki_na_token))`, `znaki_na_token` `qxb2:21313-21317`; limit sumy `tRr` `579w:68677-68679` = `max(120000, limit pliku)`; unieważnienie pamięci instrukcji `ox`/`tA`/`PLn` `579w:69568-69580, 70188-70216`, przyczyny odświeżenia `Zye` `579w:8390-8407`; po kompakcji `shn("compact")` w `FHe` `579w:115178`; hook `InstructionsLoaded` `pds` `579w:153866-153878` (pola `file_path`, `memory_type`, `load_reason`, `globs`, `trigger_file_path`, `parent_file_path`); pliki zagnieżdżone `W5n` `579w:151164`, `k3n` `579w:150478`, `H5n` `579w:150380-150420` (załącznik `nested_memory`, cięcie do `oQe`, przyczyny `nested_traversal`, `include`, `path_glob_match`) | A3–A7 |
| P5 | segment pamięci T0/T1/T2 | `segmentFor` `instructions.ts (memory):423-427` bez użycia; system jako jeden napis `engine.ts:456` | potwierdzona | blok instrukcji jako osobny blok systemu z zasięgiem org: `/danaco-nexus/danaco-projects/danaco-code/docs/cache/pierwowzor-przypadki.md` §4.1; wiadomości pamięci ze znacznikiem §3.12; `tengu_memdir_loaded` `2rhd:4697` | A8 i styk 6.1 |
| P6 | pamięć automatyczna (MEMORY.md, wyciąg) | `createMemoryStore` `memory-store.ts:99`, `saveMemoryEntry` `memory-file.ts:166`, `readMemoryDirectory` `:140`, `truncateIndex` `:79` — bez użycia poza modułem; `MEMORY.DIR` (`keys.ts (memory):18`, wartość domyślna pusta) niezarejestrowana; `loadInstructions` nie ładuje typu AutoMem | potwierdzona | katalog `<konfiguracja>/projects/<klucz projektu>/memory/` `qxb2:3003-3080`; włączenie: `CLAUDE_CODE_DISABLE_AUTO_MEMORY` i ustawienie `autoMemoryEnabled` (domyślnie `true`) `qxb2:2930-2970`; MEMORY.md jako AutoMem `579w:69498-69516`; sekcja `# auto memory` `2rhd:4738-4778, 4930-4965`; wyciąg: wywołanie po turze wątku głównego bez czekania `46nq:4688-4699`, bramka `Ezt` w `qxb2` (flaga `tengu_passport_quail`, domyślnie wyłączona), przebieg `1hbn:1072-1440` (koalescencja `1hbn:1508-1520`, pominięcie po bezpośrednim zapisie `1hbn:1100-1110`, co N tur — flaga `tengu_bramble_lintel`, domyślnie 1, rozwidlenie z prefiksem tury i `maxTurns: 5` `1hbn:1377-1386`, polecenie wyciągu `zt` `1hbn:540-590`), `tengu_extract_memories_extraction` `1hbn:1306, 1404`; lint zapisu `579w:70225-70318` (`tengu_memdir_write_lint`, flaga domyślnie wyłączona) | A9, B1–B5, B8 |
| P7 | `/memory`, `/init` | `/memory` `resources.ts:46-53` wypisuje `ctx.memoryFiles`; `/init` `extra.ts:70-77` zwraca efekt `init` | skorygowana: oba hosty podają pustą listę plików (`slash.ts:49`, `runner.ts:286`), więc `/memory` zawsze odpowiada „Brak wczytanych plików pamięci.”; efekt `init` nie jest obsługiwany (`slash.ts:92` „not supported”, `runner.ts:295-326` pomija); żadne polecenie nie zapisuje przez memory-store | `/memory` — okno edycji plików instrukcji i ustawień pamięci `579w:86894-86899`; `/pause-memory` `579w:86901-86913` (wstrzymanie na sesję, przyczyny `memory_paused`/`memory_resumed` i `auto_memory_off`/`auto_memory_back_on` `579w:70205-70217`); `/init` typu `prompt` `579w:87260-87275` | A10, B6, B7 |
| P8 | reguły zarządzane (polityka) | `managedDir`, `managedContent`, ścieżka wirtualna `<managed-settings>` `instructions.ts (memory):318-350` | skorygowana: obsługa w module jest, ale `instructions.ts (engine)` nie przekazuje źródeł; warstwa polityki istnieje w uprawnieniach: `/danaco-nexus/danaco-projects/danaco-code/src/permissions/settings-sources.ts:44-73` (`DANACO_PERMISSION_MANAGED_SETTINGS_PATH`, `DANACO_MANAGED_SOURCE`) | plik zarządzany i jego rules, następnie `policySettings.claudeMd` jako `<managed-settings>` `579w:69398-69408` | A2 |

## 3. Kontekst i kompakcja — diagnoza, pierwowzór, kryterium

| # | funkcja | stan w kodzie Code CLI (wiersze) | korekta diagnozy audytu | pierwowzór (plik, wiersz, algorytm) | kryterium |
|---|---|---|---|---|---|
| K1 | autokompakcja | stała `AUTO_COMPACT_TOKENS=750000` `keys.ts (engine):38`, przekazana `engine.ts:463`, porównanie po odpowiedzi `loop.ts:195-202`, zajętość `loop.ts:111-116` (input + cache + output, bez wiadomości dołożonych po odpowiedzi) | skorygowane wiersze (nie `loop.ts:192`); sprawdzenie następuje po odpowiedzi, a nie przed żądaniem; `autocompact.ts` jest wiernym odpowiednikiem `Nae`/`g3`/`Qit`/`Mie`/`VA`/`E8`/`Pwn`, a grupa `CONTEXT` (`keys.ts (core):54-83`) nie ma żadnego wpisu w `registry-data.ts` | decyzja `T3r` `579w:113703-113770` wywoływana na początku iteracji pętli przed żądaniem `46nq:8544-8570`; zajętość `Kf`/`Pst` `579w:77405`: `usage` ostatniej odpowiedzi (input + cache_creation + cache_read + output) plus szacunek wiadomości po niej; okno efektywne `Mie` `579w:81218` = okno − min(maxOutput, 20000); próg `g3` `579w:80980` = okno efektywne − 13000, z `CLAUDE_AUTOCOMPACT_PCT_OVERRIDE` min(floor(okno efektywne × pct/100), próg); poziomy `Qit` `579w:80989`; okno z `CLAUDE_CODE_AUTO_COMPACT_WINDOW` `579w:81130` | C1, C2 |
| K2 | wyłączenie autokompakcji | `thresholdTokens <= 0` `loop.ts:197`; `CONTEXT.AUTO_COMPACT_ENABLED` `keys.ts (core):60` nieczytane przez pętlę | skorygowana: odpowiednik flagi istnieje w konfiguracji, ale nie w potoku; brak odpowiednika `DISABLE_COMPACT` | `Xf` `bqg8:20-25` (`DISABLE_COMPACT` lub `DISABLE_AUTO_COMPACT` lub `autoCompactEnabled=false`); `DISABLE_COMPACT` wyłącza też `/compact` i pluginy `579w:44092, 44164`; poziom `blocked` bez autokompakcji: komunikat „Prompt is too long” (`bB`, `qxb2:13744`) bez żądania, powód `blocking_limit` `46nq:9075-9115` | C3 |
| K3 | streszczenie (wywołanie modelu) | `compactHistory` `loop.ts:129-143`: żądanie bez `tools` (prefiks inny niż w turze), prompt `ENGINE_COMPACT_PROMPT` `keys.ts (engine):40-46`, odpowiedź bez weryfikacji, cała historia zastąpiona jedną wiadomością | potwierdzona | `tmo` `579w:112316-112580`: PreCompact `Vze` → `DNn` `579w:112821` (żądanie z prefiksem tury, `querySource: "compact"`, `maxTurns: 1`, `skipCacheWrite`; po błędzie żądanie samodzielne) → walidacja bloku `<summary>` `jze`/`sX` `579w:101818-101823` (`tengu_compact_failed` `no_summary_block`) → stan odczytanych plików `579w:112447` → załączniki `cLe` `579w:113178` → granica `zX` `579w:222734` (z `preCompactDiscoveredTools` `579w:112457`, `postTokens` i `durationMs` `579w:112478`) → wiadomość `Sde` `579w:101859` → `tengu_compact` → PostCompact `Ren`; prompt `_de`/`y2r` `579w:101700-101800` (9 sekcji, `<analysis>`/`<summary>`, „Additional Instructions”, zakaz narzędzi `Uxn`); pełna kompakcja zwraca `messagesToKeep: []` | C4 |
| K4 | zachowanie ostatnich tur, przywrócenie plików | brak | potwierdzona | ścieżka z zachowaniem rund `mLn` `579w:102414` (grupy rund API `rX` `579w:101481`, zachowana ostatnia grupa `Fe=1`, drabina przy PTL), `zpo` `579w:103259-103300` (granica z `preservedSegment` `cct` `579w:112256`, nota `Fxn` `579w:101898-101911`), routing, gdy źródło okna ≠ `auto` `579w:113870-113883` (`tengu_auto_compact_routed_reactive`); pliki `c3r` `579w:113287`: do 5 ostatnio czytanych (`oct`), każdy do 5000 tokenów (`rct`), łącznie do 50000 (`n3r`) `579w:112031-112033`, bez plików widocznych w zachowanych wiadomościach (`h3r` `579w:113548`) i bez plików pamięci (`k3r`/`S3r` `579w:113590-113604`), zdarzenia `tengu_post_compact_file_restore_success`/`_error` | C5 |
| K5 | częściowa kompakcja | brak | potwierdzona | `SWi` `579w:112583-112800`: kierunek `from` (streszcza od wskazanej wiadomości, zachowuje początek) albo `up_to` (streszcza początek, zachowuje resztę), wywołanie z selektora wiadomości (`trigger: "message_selector"`), prompt `jxn` `579w:101769`, granica z `preservedSegment`, `tengu_partial_compact` `579w:112712`, `tengu_partial_compact_failed` `579w:112663, 112679` (prompt_too_long, no_summary, api_error) | C6 |
| K6 | ponowienie po prompt_too_long | brak w pętli; `/danaco-nexus/danaco-projects/danaco-code/src/service/protocol.ts:43` zna tylko nazwę powodu; `/danaco-nexus/danaco-projects/danaco-code/src/cache/wire-errors.ts:36-40` klasyfikuje błąd | potwierdzona | w streszczeniu: pętla `579w:112367-112397`, odcięcie `RNn`/`xde` `579w:112187-112204` (luka `mze` `579w:81971`: `/prompt is too long[^0-9]*(\d+)\s*tokens?\s*>\s*(\d+)/i`; odcina najstarsze grupy rund do sumy ≥ luka, bez liczb 20 % grup, zostaje co najmniej jedna grupa; gdy pierwsza zostaje odpowiedź asystenta — wiadomość meta „[earlier conversation truncated for compaction retry]”), limit `GX=3` `579w:112182`, `tengu_compact_ptl_retry` `579w:112399`, porażka „Conversation too long. Press esc twice to go up a few messages and try again.” `579w:112205`; w turze: kompakcja reaktywna po PTL `46nq:5870-5900` (`tengu_compact_after_prompt_too_long`), `579w:102572-103328` | C7, C8 |
| K7 | wstępnie policzona kompakcja | tylko funkcje `precomputeFraction`, `precomputeThreshold`, `shouldPrecompute` `autocompact.ts:260-355` | potwierdzona | próg `Twn` `579w:80986` = min(okno efektywne − round(okno efektywne × 0,2), próg kompakcji); start w tle `579w:114657-114690` (`tengu_precomputed_compact_started`), gotowość `579w:114801`, użycie `Q3r` `579w:115065`, odrzucenie `579w:115138` z przyczynami `J3r` `579w:115122-115135` (m.in. `model_switch`, `hook_rewrite`, `covered_messages_changed`) | C9 |
| K8 | wyłącznik szybkiego zapełnienia | `thrashStep`, `afterCompaction`, `thrashMessage` `compaction.ts:114-133` bez użycia | potwierdzona | `GNr`/`Lco` `579w:81306-81320` (3 tury, 3 razy), wywołanie `579w:113864-113882`, komunikat `579w:81321-81323`, koniec tury `46nq:8571-8590` (`apiError: "autocompact_thrashing"`); wyłącznik niepowodzeń `qNn` `579w:113644-113670` (`Xwr=3`) | C10 |
| K9 | mikrokompakcja | `planMicrocompact`, `applyMicrocompact` `compaction.ts:216-263` bez użycia; `MICROCOMPACT_*` `keys.ts (core):70-72` | skorygowana: w pierwowzorze 2.1.323 czyszczenie po stronie klienta (`pUi` `579w:79584-79613`, `ims` `579w:79535`, keepRecent 5, próg 20000 `rbr` `579w:79493`) uruchamia odrzucenie `context_hint` (`1wht:540-600`, flaga `tengu_hazel_osprey` domyślnie wyłączona), a zdarzenie `tengu_time_based_microcompact` ma `trigger: "context_hint"`; `microcompact_boundary` jest tylko typem wiersza systemowego bez renderowania (`8byz:387, 13339`); czyszczenie czasowe realizuje edycja serwera (K10) | D8 |
| K10 | `context_management` / `clear_tool_uses_20250919` | `MessageCreateParams` bez pola `types.ts (sdk):97-115`; pole tylko odczytywane ze strumienia `/danaco-nexus/danaco-projects/danaco-code/src/sdk/message-accumulator.ts:41, 148`, `/danaco-nexus/danaco-projects/danaco-code/src/sdk/stream-events.ts:19` | potwierdzona | edycje `Qkn` `579w:77522` (`clear_thinking_20251015` z `keep: "all"` przy thinking, edycja narzędzi); edycja narzędzi `XSn` `579w:79946` po powrocie po bezczynności `OCe` `579w:79723-79729` (`minIdleSeconds: 3900`, `keepToolUses: 12`, `clearAtLeastTokens: 20000`, `trigger` = keep + 15), plan `y0n` `579w:79760`, wywołanie `579w:125663`; pole tylko z betą `context-management-2025-06-27` (`ft14:6722`, `579w:126336`); odrzucenie strategii `YSn` `579w:79922-79944` (model zapamiętany do końca procesu), odrzucenie pola `579w:82441` (zdjęcie bety) | D6, D7 |
| K11 | hooki PreCompact/PostCompact, zastąpienie | `PreCompact` w `events.ts (hooks):21, 42`; `PostCompact` wyłącznie w dopasowaniu matchera `/danaco-nexus/danaco-projects/danaco-code/src/service/client-hooks.ts:51-52` | skorygowana: `PostCompact` nie należy do `HookEvent`; engine nie uruchamia `PreCompact`, choć hook Danaco jest w katalogu `/danaco-nexus/danaco-projects/danaco-code/src/hooks/danaco/catalog.ts:102` i oczekuje go hook sesji (`/danaco-nexus/danaco-projects/danaco-code/src/hooks/danaco/session/session-hook/hook.ts:142`, `title.ts:301` w tym katalogu); `SessionStart` ze źródłem `compact` obsługują `/danaco-nexus/danaco-projects/danaco-code/src/hooks/danaco/work-mode/goal.ts:37` i `title.ts:28` | `Vze` `579w:153669-153735` (wyjście udanych hooków → `newCustomInstructions`, limit długości `PBe`, odmowa → `blockedBy`, wyjątek „Compaction blocked by PreCompact hook: …” `579w:112206-112217`); `Ren`/`fds` `579w:153737-153775` (komunikaty dla Operatora); `SessionStart` ze źródłem `compact` `579w:113254-113265`; zastąpienie przez punkt rozszerzenia `session.compact` `Vps` `579w:80774-80800`, `S_s` `579w:103381-103447` (PostCompact z pustym `compact_summary`, SessionStart `compact`, `tengu_compact_replaced_by_hook` `579w:103445`) | C11 |
| K12 | granica `compact_boundary` | `compactBoundary` `compaction.ts:41-53` zgodna z `zX` `579w:222734`, bez użycia | skorygowana: usługa wysyła własny wiersz `compact_boundary` z `trigger: "auto"` i `pre_tokens` (`runner.ts:426-433`), terminal wiersz informacyjny (`cli.ts:132`), `turns.ts:286-290` zeruje indeksy tur; zapis granicy w transkrypcie należy do orkiestracji sesji | `zX` (typ `system`, `subtype: "compact_boundary"`, `compactMetadata: {trigger, preTokens, userContext, messagesSummarized}`, `logicalParentUuid`), uzupełnienie `postTokens`, `durationMs`, `preCompactDiscoveredTools` `579w:112457, 112478` | C12 |
| K13 | `/compact`, `/autocompact` | `/compact` `control.ts:21-28` (efekt `compact`), `/autocompact` `extra.ts:38-48` (efekt `setAutoCompact`) | potwierdzona: terminal odpowiada „The effect "compact" is not supported in the terminal session.” (`slash.ts:92`), usługa pomija efekt (`runner.ts:295-326`) | `/compact [instrukcje]` uruchamia `tmo` z `trigger: "manual"`; `DISABLE_COMPACT` wyłącza polecenie (`h2zx:17-20`) | C13, D4, D5 |
| K14 | okno kontekstu i poziomy | `context-window.ts` bez użycia | skorygowana: terminal podaje `contextTokens: 0`, `contextLimit: 0` (`slash.ts:54-55`), więc `/context` wypisuje „0 z 0”; usługa (`runner.ts:291-292, 566-570`) liczy z `catalog.contextWindowOf` (`pricing.ts:49-52`), przy pustym katalogu okno 1 000 000 (`DANACO_MODEL_UNKNOWN_WINDOW_TOKENS`, `keys.ts (core):43`) i limit wyjścia 32000/128000 (`:45-46`) | wskaźnik `k2pw:40500-40535` („N% until auto-compact”, „N% context used”, „Context low (N% remaining) · Run /compact to compact & continue”); `/context` `h2zx:11-30`; tabela modeli `qxb2:7497-8015`; wartości domyślne `hkt=200000`, `cz=32000`, `fz=128000` `qxb2:21839-21844`, limit wyjścia `eOe` `qxb2:22045-22061` | D1–D3 |
| K15 | narzędzia po kompakcji | `turns.ts:286-290` → `engine.ts:506` → `native-link.ts:106-108` → `executor.compacted()` bez listy (`/danaco-nexus/danaco-projects/danaco-code/src/tools/native/core/executor.ts:324-328`, `definitions.ts:158-164` w tym katalogu) | skorygowana: `compacted()` jest wywoływane i zeruje stan definicji, ale bez ponownego doręczenia narzędzi użytych w zachowanych wiadomościach i bez metadanych granicy | `Nde` `579w:113171` (`preCompactDiscoveredTools` w granicy), zdjęcie zadeklarowanych narzędzi `cLe` `579w:113196-113207`, `_8i`/`b8i` `k7qc:813-829` (`tengu_declared_tools_dropped_at_compaction {dropped}`), wyzerowanie `declaredTools` `FHe` `579w:115179-115181`, migawka promptu dla zdjętych narzędzi `aQi` `swme:119-133` | D9 |

## 4. Algorytmy wzorcowe w postaci dla Code CLI

### 4.1 Zajętość, okno, progi i poziomy (C, D)

- Zajętość przed żądaniem: `used = input + cache_creation + cache_read + output` ostatniej odpowiedzi
  asystenta w historii plus szacunek (znaki/4, `estimateTokensByChars` `compaction.ts:146`)
  wiadomości dołożonych po niej (wyniki narzędzi, doręczenia, nowa wiadomość Operatora). Jedna
  funkcja `liveTokens(history, lastUsage)` w `compaction.ts` (C); `/context` (D) używa tej samej.
- Okno modelu i limit wyjścia z katalogu modeli (`model-catalog.ts`), okno autokompakcji
  `resolveAutoCompactWindow` (`autocompact.ts:158`), okno efektywne
  `effectiveAutoCompactWindow` (`autocompact.ts:288`) = okno − min(maxOutput, `DANACO_CONTEXT_OUTPUT_RESERVE_TOKENS` = 20000).
- Próg kompakcji `compactThreshold` (`autocompact.ts`) = okno efektywne −
  `DANACO_CONTEXT_COMPACT_HEADROOM_TOKENS` (13000); `DANACO_CONTEXT_AUTO_COMPACT_PCT` w (0, 100]
  daje min(floor(okno efektywne × pct/100), próg). Po integracji (7.7) okno, próg i poziom dla
  decyzji o autokompakcji i dla `/context` liczy jedna funkcja `contextReport` (`context-window.ts`).
- Poziomy `thresholdsFor`/`levelFor` (`context-window.ts:50, 75`): `warn` od progu − 20000
  (przy wyłączonej autokompakcji od okna efektywnego − 20000), `compact` od progu (tylko przy
  włączonej), `blocked` od okna efektywnego modelu − 3000 albo `DANACO_CONTEXT_BLOCKING_LIMIT_OVERRIDE`.
- Przykład (okno 200 000, maxOutput 64 000): okno efektywne 180 000, próg 167 000, ostrzeżenie
  147 000, blokada 177 000. Z `DANACO_CONTEXT_AUTO_COMPACT_PCT=50`: próg 90 000.

### 4.2 Przebieg kompakcji (C)

1. Warunki: kompakcja włączona (`DANACO_CONTEXT_COMPACT_ENABLED`), dla autokompakcji także
   `DANACO_CONTEXT_AUTO_COMPACT_ENABLED`, wyłączniki (4.5) zamknięte, co najmniej dwie grupy rund.
2. `PreCompact` `{trigger, custom_instructions}`; konteksty udanych hooków połączone pustym
   wierszem tworzą „Additional Instructions”, komunikaty idą do Operatora, odmowa kończy kompakcję
   błędem „Compaction blocked by PreCompact hook: <powód>”.
3. Punkt rozszerzenia `session.compact` `{trigger, instructions, messages}` (dopisany do
   `CORE_SITES` w `sites.ts (hooks)`): wynik z innym `messages` zastępuje kompakcję (bez żądania
   streszczenia), wynik z odmową pomija ją.
4. Żądanie streszczenia: model, `system` i `tools` tury, `messages` = historia (bez części
   zachowanej) + wiadomość user z promptem pierwowzoru, `max_tokens` = `DANACO_ENGINE_COMPACT_MAX_TOKENS`;
   przejście przez `prepare(params, "compaction")` (styk 6.2).
5. Prompt too long w odpowiedzi: odcięcie najstarszych grup rund według luki (4.4), do
   `DANACO_CONTEXT_COMPACT_PTL_RETRIES` = 3 ponowień.
6. Walidacja: brak tekstu → `no_summary`; brak bloku `<summary>` → `no_summary_block`; błąd API →
   `api_error`. Treść: usunięcie `<analysis>`, `<summary>` → „Summary:”, nota o odcięciu początku
   przy ponowieniach, nota `Fxn` przy zachowanych wiadomościach.
7. Zachowanie: przy źródle okna innym niż `auto` (zmienna, ustawienie sesji, `/autocompact`)
   zostaje dosłownie ostatnia grupa rund API (asystent z `tool_use` i odpowiadające wyniki); przy
   źródle `auto` — kompakcja pełna bez zachowanych wiadomości (pierwowzór `tmo`).
8. Załączniki: do 5 ostatnio czytanych plików (ścieżki z `file_path`/`path` wejść narzędzi odczytu
   w historii, od najnowszego), bieżąca treść z dysku obcięta do 5000 tokenów, łącznie do 50000,
   bez plików widocznych w zachowanych wiadomościach i plików instrukcji oraz pamięci; następnie
   `SessionStart` `{source: "compact"}` — jego konteksty jako `<system-reminder>`.
9. Wynik `CompactionOutcome` (6.3); historia = [user: streszczenie (+ załączniki, gdy brak
   zachowanych)], zachowane, [załączniki dołączone do ostatniej wiadomości user]; `PostCompact`
   `{trigger, compact_summary}`; zdarzenia `compacted(outcome)` i dziennik `context.compacted`.

### 4.3 Częściowa kompakcja (C)

`engine.compact({ turn, direction })`: `from` streszcza wiadomości od początku tury `turn` do końca
i zachowuje wcześniejsze; `up_to` streszcza wiadomości przed turą `turn` i zachowuje ją i późniejsze.
Granica `compactBoundary("manual", …)` z `preservedSegment`/`preservedMessages`; błędy jako
`context.compact.partial_failed {reason}`. Wywołanie z interfejsu (selektor tur `/rewind`) należy
do orkiestracji sesji.

### 4.4 Prompt too long (C)

- W streszczeniu: luka = N − M z treści błędu; grupy rund jak `rX` (odpowiedź asystenta o nowym
  `id` otwiera grupę); odcinane od początku do sumy szacunku ≥ luka, bez luki 20 % grup (co najmniej
  1); zostaje co najmniej jedna grupa; gdy pierwsza po odcięciu jest odpowiedź asystenta — wiadomość
  user „[earlier conversation truncated for compaction retry]”; zdarzenie `context.compact.ptl_retry`
  `{attempt, droppedMessages, remainingMessages}`; po 3 ponowieniach błąd o treści pierwowzoru
  „Conversation too long. Press esc twice to go up a few messages and try again.”.
- W turze: odpowiedź 400 rozpoznana przez `/danaco-nexus/danaco-projects/danaco-code/src/cache/wire-errors.ts`
  jako `prompt_too_long` → jedna kompakcja `trigger: "auto"` z zachowaniem rund i ponowienie tury;
  drugi błąd kończy turę z powodem `prompt_too_long`.

### 4.5 Wstępnie policzona kompakcja i wyłączniki (C)

- Przygotowanie: gdy `shouldPrecompute` (`autocompact.ts:345`) jest prawdą po odpowiedzi tury,
  streszczenie migawki historii liczy się w tle (bez czekania tury); przy osiągnięciu progu
  kompakcji gotowe streszczenie zastępuje wiadomości migawki, a wiadomości po migawce zostają
  dosłownie z notą `Fxn`; zmiana modelu, zastąpienie przez hook albo zmiana objętych wiadomości
  odrzuca migawkę (`context.compact.precomputed {kind: applied|failed|discarded, reason}`).
  Przygotowanie w toku przy osiągnięciu progu: kompakcja czeka na jego wynik zamiast wysyłać
  drugie żądanie.
- Szybkie zapełnienie: stan `ThrashState` po każdej kompakcji (`afterCompaction`), `nextTurn` po
  każdej turze; `thrashStep` z `DANACO_CONTEXT_THRASH_TURNS` = 3 i `DANACO_CONTEXT_THRASH_TRIPS` = 3
  → `trip`: brak kompakcji, tura kończy się komunikatem `thrashMessage` i powodem
  `rapid_refill_breaker`.
- Niepowodzenia: 3 kolejne nieudane autokompakcje (`DANACO_CONTEXT_COMPACT_FAILURE_LIMIT`) wyłączają
  autokompakcję do końca sesji (komunikat dla Operatora, dziennik `context.compact.breaker`).

### 4.6 Mikrokompakcja i `context_management` (D)

- Powrót po bezczynności: odstęp od ostatniej odpowiedzi asystenta dłuższy niż
  `DANACO_CONTEXT_TOOL_CLEARING_IDLE_SECONDS` = 3900 s (cache wygasł, czyszczenie nie psuje prefiksu).
- Edycja serwera: przy trybie `DANACO_CONTEXT_TOOL_CLEARING=on`, modelu bez odmowy i bez zdjętej
  bety żądanie po powrocie niesie `context_management: {edits: [...]}` z edycją
  `{type: "clear_tool_uses_20250919", trigger: {type: "tool_uses", value: 27}, keep: {type: "tool_uses",
  value: 12}, clear_at_least: {type: "input_tokens", value: 20000}, exclude_tools: [...]}`, przy
  włączonym thinking poprzedzoną `{type: "clear_thinking_20251015", keep: "all"}`, oraz betę
  `context-management-2025-06-27`. Tryb `shadow` liczy plan bez wysyłania; `off` wyłącza.
- Odrzucenia: 400 „<model> does not support the clear_tool_uses_20250919 context management
  strategy” → model zapisany w zbiorze odmów procesu, żądanie ponowione bez edycji; 400
  „context_management: Extra inputs are not permitted” → pole i beta zdjęte do końca sesji,
  żądanie ponowione; dziennik `context.tool_clearing.refused {model, kind}`.
- Mikrokompakcja klienta (gdy edycja serwera jest niedostępna z powodu odmowy, bety albo trybu
  `off` przy powrocie po bezczynności): `planMicrocompact` z `keepRecent` =
  `DANACO_CONTEXT_MICROCOMPACT_KEEP_RECENT` (5) i progiem `DANACO_CONTEXT_MICROCOMPACT_MIN_SAVED_TOKENS`
  (20000), `applyMicrocompact` z odnośnikiem do pliku pełnego wyniku w katalogu sesji
  (`<persisted-output>` i „Tool result saved to: <ścieżka>”) albo `[Old tool result content cleared]`;
  dziennik `context.microcompact {toolsCleared, toolsKept, keepRecent, tokensSaved, trigger: "idle"}`.

### 4.7 Pamięć (A, B)

- Ładowanie (A): kolejność Managed (plik i rules warstwy polityki, pole `danacoMd` pliku polityki
  jako `<managed-settings>` — odpowiednik `claudeMd`), User (`<HOME>/.danaco/DANACO.md`,
  `<HOME>/.danaco/rules`), dla katalogów od korzenia do cwd: Project (DANACO.md, `.danaco/DANACO.md`,
  AGENTS.md, `.danaco/AGENTS.md`, `.danaco/rules` bez `paths`) i Local (DANACO.local.md), dodatkowe
  katalogi (`/add-dir`), AutoMem.
- Przeładowanie (A): przed każdą turą porównanie `mtime` i rozmiaru wczytanych plików oraz
  kandydatów nieobecnych; zmiana → ponowne wczytanie z przyczyną `file_changed`; efekt `setCwd`
  → `cwd_changed` i hook `CwdChanged`; efekt `addDir` → `directory_added` i hook `DirectoryAdded`;
  po kompakcji (wpięcie D10) → `compact`.
- Pliki zagnieżdżone (A): wywołanie narzędzia z polem ścieżki (`file_path`, `path`, `paths`) pod cwd
  → DANACO.md i reguły z `paths` pasującym do ścieżki z katalogów między cwd a plikiem; treść raz do
  następnej kompakcji (obecność znacznika w historii), jako `<system-reminder>` dołączony do wyniku
  narzędzia, cięta do limitu pliku ze znacznikiem; hook `InstructionsLoaded` (`nested_traversal`,
  `path_glob_match`, `include`).
- Limity (A): limit pliku = max(`DANACO_MEMORY_CONTENT_LIMIT_MIN_CHARS` = 40000, round(okno ×
  `DANACO_MEMORY_CONTENT_LIMIT_WINDOW_RATIO` = 0,05 × 4)); limit sumy = max(`DANACO_MEMORY_TOTAL_LIMIT_MIN_CHARS` = 120000,
  limit pliku); przekroczenie → widok `memory` dla Operatora z trzema największymi plikami.
- Pamięć automatyczna (A ładuje, B zapisuje): katalog `DANACO_MEMORY_DIR` albo
  `<HOME>/.danaco/projects/<klucz>/memory`, klucz = bezwzględna ścieżka korzenia projektu ze
  znakami spoza `[A-Za-z0-9]` zastąpionymi `-` (funkcja `autoMemoryDirectory` w `keys.ts (memory)`);
  MEMORY.md obcięty `truncateIndex` (200 wierszy, 25000 bajtów); tryby `on`/`off`/`paused`
  z `memory-store.ts`; wyłączenie `DANACO_MEMORY_AUTO_ENABLED=false` (zmienna albo
  `{"MEMORY": {"AUTO_ENABLED": false}}` w `danaco.settings.json`).
- Wyciąg (B): po turze z wiadomości Operatora wątku głównego, w trybie `on`, przy
  `DANACO_MEMORY_EXTRACT_ENABLED=true`, co `DANACO_MEMORY_EXTRACT_EVERY_TURNS` tur; pominięty, gdy
  tura zapisała do katalogu pamięci; wyciąg w toku → koalescencja do jednego przebiegu końcowego;
  żądanie z prefiksem tury (`prepare(params, "extraction")`) i poleceniem wyciągu pierwowzoru
  (`zt`), do `DANACO_MEMORY_EXTRACT_MAX_TURNS` = 5 tur, narzędzia: odczyt plików i zapis wyłącznie
  w katalogu pamięci; zapis przez `memory.autoExtract` i `saveMemoryEntry`; komunikat dla Operatora
  o zapisanych wpisach; dziennik `memory.auto.extracted {written, durationMs}`.
- Lint zapisu (B, `DANACO_MEMORY_WRITE_LINT`, domyślnie `true`): ścieżka ze znakami
  `\p{Cc}`/`\p{Cf}` → odmowa; treść ze znakami niewidocznymi albo znacznikiem uprzęży
  (`<system-reminder>`, `<function_calls>` itp.) → odmowa przy zapisie interaktywnym, usunięcie
  przy wyciągu w tle; dziennik `memory.write_lint {caller, action, hidden_characters, harness_tags}`.

## 5. Okno i limit wyjścia rodzin modeli bez katalogu (D)

Wartości minimalne z tabeli pierwowzoru `qxb2:7497-8015` i wartości domyślnych `qxb2:21839-21844`,
stosowane, gdy `DANACO_MODEL_CATALOG_PATH` jest pusty albo model nie ma rekordu. Nazwy z
przedrostkiem `danaco-` (np. `danaco-haiku-4-5`, wartość domyślna `DANACO_ENGINE_MODEL`) są
mapowane na nazwę rodziny przez zamianę przedrostka na `claude-`.

| rodzina (nazwa kanoniczna) | okno | limit wyjścia domyślny / górny | źródło |
|---|---|---|---|
| claude-haiku-4-5 | 200 000 | 64 000 / 64 000 | `qxb2:7715-7724` |
| claude-sonnet-4-5 | 200 000 | 32 000 / 128 000 | brak rekordu w tabeli; `hkt`, `cz`, `fz` `qxb2:21839-21844` |
| claude-sonnet-4-6 | 1 000 000 | 128 000 / 128 000 | `qxb2:7971-7996` |
| claude-opus-4-1 | 200 000 | 32 000 / 32 000 | `qxb2:8006-8015` |
| claude-opus-4-8 | 1 000 000 | 128 000 / 128 000 | `qxb2:7848-7882` |
| claude-fable-5-2 | 1 000 000 | 128 000 / 128 000 | `qxb2:7582-7619` |
| inny model | 200 000 | 32 000 / 128 000 | `hkt`, `cz`, `fz` |

Pełna przebudowa katalogu modeli, model zapasowy i aliasy `[1m]` są poza zakresem.

## 6. Interfejsy styku

### 6.1 Segmenty pamięci → bloki systemu (A ↔ cache)

```ts
interface InstructionSegment { text: string; files: readonly string[]; hash: string }
interface InstructionsView {
  files(): readonly InstructionFile[];
  segments(): Readonly<Record<"T0" | "T1" | "T2", InstructionSegment | undefined>>;
  text(): string;
  cwd(): string;
  refresh(): Promise<void>;
  reload(reason: LoadReason): Promise<void>;
  compacted(): void;
  setCwd(path: string): Promise<void>;
  addDirectory(path: string): Promise<void>;
  nested(execute, history): typeof execute;
}
```

Stan po wdrożeniu A (gałąź `danacotools-memory-memory-load`): widok tworzy `openInstructions` z
`/danaco-nexus/danaco-projects/danaco-code/src/engine/instructions.ts`, członek `Engine.instructions`.
`refresh()` biegnie na początku każdej tury (`loop` w `engine.ts`): przy pierwszej turze zapisuje
zdarzenia startu, potem porównuje czas modyfikacji i rozmiar ścieżek z `instructionWatchList`
i przy zmianie przeładowuje z `file_changed`. Operacje zmieniające stan biegną w jednej kolejce.
`compacted()` czyści znaczniki plików zagnieżdżonych i przeładowuje z przyczyną `compact` (wpięcie
w reakcję po kompakcji należy do D). `nested()` opakowuje wykonanie narzędzi; plik zagnieżdżony
nie wchodzi drugi raz, gdy znacznik `Contents of <ścieżka>:` jest w historii albo wszedł w bieżącej
turze. Sekcja `# auto memory` (B) wchodzi do T2 przez `loadInstructions` albo przez rozszerzenie
`segments()`; B przeładowuje przez `reload(reason)` z przyczynami dopisanymi do `LoadReason`.

Stan po wdrożeniu B (gałąź `danacotools-memory-memory-auto`): `openInstructions` przyjmuje
`autoMemory: { active(), section() }` (`AutoMemorySegment` w
`/danaco-nexus/danaco-projects/danaco-code/src/engine/instructions.ts`). Poza trybem `on` `files()`
i `segments()` pomijają plik AutoMem, a w trybie `on` sekcja `# auto memory` otwiera segment T2
przed indeksem MEMORY.md (hash T2 liczony z tekstu segmentu). Członek `Engine.memory` (`AutoMemory`
z `/danaco-nexus/danaco-projects/danaco-code/src/memory/auto-memory.ts`) prowadzi magazyn
`memory-store` w `SessionKernel` nad dziennikiem sesji (`events.jsonl`), a zmiana trybu wywołuje
`instructions.reload` z przyczyną `auto_memory_off`, `auto_memory_back_on`, `memory_paused` albo
`memory_resumed`. Wyciąg (`/danaco-nexus/danaco-projects/danaco-code/src/memory/extract.ts`) wysyła
bazę żądania tury (`turnRequest()` w `engine.ts`: `model`, `system`, `tools`) przez
`prepare(params, { querySource: "extract_memories" })`; zamknięcie sesji czeka na przebieg w toku
najwyżej `DANACO_MEMORY_EXTRACT_DRAIN_MS` = 60000 ms (`drainer(60000)` pierwowzoru, także przy
`-p`, jak `drainPendingExtraction` w `runHeadless`), potem go przerywa. Katalog użytkownika
`<HOME>/.danaco/memory` (zakres `user` polecenia `/memory add`) ma indeks w sekcji `# auto memory`
pod nagłówkiem `## User MEMORY.md (<katalog>)`.

`segments()` dzieli pliki przez `segmentFor`: T0 = Managed i User, T1 = Project i Local, T2 =
AutoMem (i sekcja `# auto memory` od fazy 2); `text()` to segmenty w kolejności T0, T1, T2.
Orkiestracja cache (agent „placement”, rewizja `456f28f3`) składa `system` funkcją
`composeSystemPrompt({stable, dynamic, instructions}, boundaryMarker)` z
`/danaco-nexus/danaco-projects/danaco-code-worktrees/cache/src/cache/system-blocks.ts:58-62`:
instrukcje są napisem po nagłówku „Project instructions:” i plan cache rozpoznaje je jako blok
`instructions`. Styk: argument `instructions` tej funkcji przyjmuje `instructions.text()`; podział
na osobne bloki T0/T1/T2 (`segments()`, `hash` do wykrycia unieważnienia prefiksu) jest dostępny dla
planu cache bez zmiany po stronie pamięci. Do scalenia z cache A zachowuje nagłówek „Project
instructions:” w `systemPrompt` (`engine.ts:248`).

### 6.2 Żądanie kompakcji i wyciągu (C, B ↔ cache)

`LoopOptions.prepare?(params: MessageCreateParams, hint?: { querySource?: string; skipCacheWrite?: boolean })`
— kształt `PrepareHint` orkiestracji cache
(`/danaco-nexus/danaco-projects/danaco-code-worktrees/cache/src/cache/request-context.ts:33-38`);
C dodaje parametr opcjonalny (wywołania bez niego pozostają ważne). Żądanie streszczenia jest
budowane z tej samej bazy co żądanie tury (`model`, `system`, `tools`, historia) i przechodzi przez
`prepare(params, { querySource: "compact", skipCacheWrite: true })`; odpowiedź z błędem albo bez
tekstu daje drugie żądanie samodzielne (bez prefiksu tury) i dziennik `cache.compact {mode:
"fallback", reason}` — kryterium §2.14 dokumentu cache realizuje jeden mechanizm: `compactor.ts`
agenta C tego dokumentu. Wyciąg pamięci (B) używa `{ querySource: "extract_memories" }`.

### 6.3 Wynik kompakcji → transkrypt (C ↔ sesja) i sygnał (C ↔ cache, D)

```ts
interface CompactionOutcome {
  boundary: CompactBoundary;           // compactBoundary() z compaction.ts, z postTokens i durationMs
  summary: MessageParam;               // wiadomość user ze streszczeniem
  kept: readonly MessageParam[];       // wiadomości zachowane dosłownie
  attachments: readonly ContentBlockParam[];
  trigger: CompactTrigger;             // auto | manual
  preTokens: number;
  postTokens: number;
  usage: Usage | undefined;            // zużycie żądania streszczenia
  ptlAttempts: number;
  replacedByHook: boolean;
}
```

- `LoopEvents.compacted?(outcome: CompactionOutcome)` zastępuje `compacted?(beforeTokens: number)`
  (`loop.ts:39`); C aktualizuje odbiorców `cli.ts:132`, `runner.ts:426-433`, `turns.ts:286-290`.
- `TurnHost.compacted?(outcome?: CompactionOutcome)` (`turns.ts:49`) — parametr opcjonalny, aby
  wiersz `engine.ts:506` pozostał ważny w fazie 1.
- Orkiestracja sesji (rozdział 3.12 i punkt EN-2 jej dokumentu) zapisuje wpis `compact_boundary`
  z `outcome.boundary.compactMetadata` (`trigger`, `preTokens`, `messagesSummarized` — liczone
  przez C), `parentUuid: null` i `logicalParentUuid` z własnego łańcucha uuid (wiadomości
  `MessageParam` nie mają uuid, więc C pozostawia `logicalParentUuid` pusty), następnie wpis
  `user` z `isCompactSummary: true` z `outcome.summary`; wznowienie czyta wiadomości od ostatniej
  granicy.
- Kryterium sesji „an automatic compaction appends a compact_boundary row …” wymusza kompakcję
  zmienną `DANACO_ENGINE_AUTO_COMPACT_TOKENS=1`, którą C usuwa; odpowiednik po fazie 1:
  `DANACO_CONTEXT_AUTO_COMPACT_PCT=1` (próg 1 % okna efektywnego) albo `engine.compact()`.
- Orkiestracja cache wywołuje `expectDrop` toru `main` w reakcji na `compacted` (miejsce: funkcja
  reakcji po kompakcji, 7.3, wiersz D10).

### 6.4 Narzędzia natywne po kompakcji (D)

`native-link.ts`: `compacted(redeliver: readonly string[]): string[]` zwraca listę zresetowanych
definicji (`executor.compacted(redeliver)`). Lista `redeliver` = nazwy narzędzi natywnych z bloków
`tool_use` w `outcome.kept`. Kopia `/danaco-nexus/danaco-projects/danaco-code/src/tools/native/`
pozostaje bez zmian (interfejs `executor.compacted(redeliver)` już istnieje).

Stan po wdrożeniu D (gałąź `danacotools-memory-memory-context`):

| element | miejsce | działanie |
|---|---|---|
| katalog modeli | `loadModelCatalog(env)` w `/danaco-nexus/danaco-projects/danaco-code/src/core/model-catalog.ts` | jedyne wczytanie pliku `DANACO_MODEL_CATALOG_PATH`; wynik `{catalog, error}` trafia do instrukcji (opcja `window` widoku `openInstructions`), kompaktora i wyceny usługi (`loadCostMeter`); tabela `FAMILY_LIMITS` z części 5 i okno modelu nieznanego 200 000 |
| okno modelu | `catalogWindowInfo(catalog, model, config)` w `/danaco-nexus/danaco-projects/danaco-code/src/core/context-window.ts` | `ModelWindowInfo` dla progu autokompakcji i raportu; model spoza katalogu i tabeli rodzin jest nierozpoznany (źródło `unknown-model`) |
| raport zajętości | `contextReport({usedTokens, model, setting, compactEnabled}, config)` i `contextIndicator` w tym samym pliku | poziom, progi, okno i źródło autokompakcji, tekst wskaźnika pierwowzoru (`jJ`) |
| sesja | `Engine.context(): SessionContext`, `Engine.setAutoCompact(tokens): string` w `engine.ts` | `/context`, `get_context_usage`, wskaźnik terminala po turze; okno `/autocompact` (źródło `settings`, zakres `DANACO_CONTEXT_WINDOW_MIN_TOKENS`–`DANACO_CONTEXT_WINDOW_MAX_TOKENS`) czyta także kompaktor |
| czyszczenie wyników | `createContextManagement` w `/danaco-nexus/danaco-projects/danaco-code/src/engine/context-management.ts` | `beforeRequest(model)` przed żądaniem tury, `decorate(params, hint)` po planie cache (pomija źródła `compact` i `extract_memories`), `send(params, open)` z ponowieniem po odrzuceniu, `compacted()` |
| reakcja po kompakcji | funkcja `afterCompaction` w `engine.ts` (miejsce `compacted` gospodarza `TurnDriver`) | `native.compacted(redeliver)`, dziennik `context.tools_dropped_at_compaction {dropped, tools}`, `instructions.compacted()`, `contextManagement.compacted()`; orkiestracja cache dopisuje tu `expectDrop` |
| narzędzia natywne | `NativeLink.definitions()`, `NativeLink.compacted(redeliver)` w `native-link.ts` | lista narzędzi z doręczoną definicją do `preCompactDiscoveredTools` granicy i ponowne doręczenie z powodem `compaction` |

Zachowanie edycji serwera po powrocie: pole `context_management` towarzyszy każdemu żądaniu tury od
powrotu po bezczynności do następnej kompakcji, jak plan pierwowzoru liczony od ostatniego powrotu
w historii. Wyniki narzędzi natywnych Code CLI wchodzą do rozmowy jako zdarzenia doręczenia (bloki
tekstu wiadomości użytkownika), a blok `tool_result` niesie potwierdzenie przyjęcia; edycja serwera
i mikrokompakcja obejmują bloki `tool_result`, więc treść doręczeń zostaje bez zmian.

### 6.5 Scalenie końcowe z gałęziami cache i sesji

Miejsca zmieniane także przez inne orkiestracje (numery rewizji `587b6432`) i reguła rozstrzygnięcia
konfliktu przy scaleniu końcowym do `danacotools-engine`:

| miejsce | cache (`pipeline-wiring.md`) | sesja (`resume.md`) | ta orkiestracja | reguła |
|---|---|---|---|---|
| `engine.ts:246-249`, `:456` (`systemPrompt`, `system:`) | `composeSystemPrompt` z markerem granicy (agent „placement”) | — | `instructions.text()` (A) | wersja cache z argumentem `instructions: instructions.text()` |
| `engine.ts:459`, `:461` (`send`, `prepare`) | `cacheRequest.send`, `cacheRequest.prepare` | — | opakowanie `context_management` (D) | złożenie: `send` z `context-management.ts` wywołuje `cacheRequest.send`; `prepare` = `cacheRequest.prepare` z podpowiedzią z 6.2 |
| `engine.ts:462-466` (`compaction`) | opcja po `:467` (agent „resilience”) | — | opcje `compactor.ts` (C) | wersja tej orkiestracji; opcje cache dopisane obok |
| `engine.ts:486-507` (gospodarz `TurnDriver`), `:506` | — | EN-2: zapis transkryptu po `compacted` | reakcja po kompakcji (D10), wejście ręcznej kompakcji (C) | jedna funkcja reakcji (7.3) wywołuje kolejno: narzędzia natywne, instrukcje, zapis transkryptu, `expectDrop` |
| `engine.ts:123-155`, `:536-588` (interfejs i obiekt `Engine`) | — | EN-5: `restored`, `continueInterrupted`, `rewind`, `record` | `instructions`, `compact`, `memory`, `setAutoCompact`, `context` | suma członków |
| `loop.ts:129-143` (`compactHistory`), `:145-180` (`requestTurn`) | wspólny prefiks, powrót, `expectDrop`, ponowienie po 400 (agent „resilience”) | brak zmian | usunięcie `compactHistory` na rzecz `compactor.ts` (C) | `compactor.ts` realizuje §2.14 i §2.15 cache (6.2, 6.3); `requestTurn` w wersji cache |
| `turns.ts:286-290` | — | zdarzenie `compacted(preTokens)` | `compacted(outcome)` (C) | sygnatura z `outcome`; sesja czyta `outcome.preTokens` i `outcome.boundary` |
| zużycie odpowiedzi streszczenia (`drain` w `compact-run.ts`) | `events.request(sent)` z `settledUsage` i `cacheSession.settle` | — | port `RequestBase.settle` = `recordUsage` (7.7) | `settle` w `engine.ts` wywołuje zapis cache (`recordUsage` z `settledUsage` i `cacheSession.settle`), aby zużycie streszczenia nie było liczone podwójnie ani pominięte |

## 7. Podział wdrożenia

### 7.1 Fazy

| faza | agenci | warunek startu | powód kolejności |
|---|---|---|---|
| 1 | A „memory-load”, C „compact-core” — równolegle | gałąź `danacotools-memory` z tym dokumentem | brak zależności kodu między A i C |
| 2 | B „memory-auto”, D „compact-context” — równolegle | scalone A i C | B używa `autoMemoryDirectory`, `InstructionsView.reload` i miejsca T2 z A; D używa `engine.compact`, `CompactionOutcome`, `liveTokens` z C oraz `instructions.compacted()` z A |

W fazie 1 A i C wczytują katalog modeli do wyznaczenia okna istniejącym API
(`ModelCatalog.load`, `catalogDefaults`, `resolveCoreConfig` z
`/danaco-nexus/danaco-projects/danaco-code/src/core/index.ts`) we własnych modułach; D w fazie 2
zastępuje oba miejsca jedną funkcją `loadModelCatalog(env)` (kryterium D2).

### 7.2 Ścieżki (rozłączne w obrębie fazy)

Pliki istniejące podane są nazwą skróconą z części 1, nowe pliki i testy — ścieżką bezwzględną.

| agent | pliki własne | pliki współdzielone (tylko miejsca z 7.3) | testy |
|---|---|---|---|
| A | `instructions.ts (engine)`, `instructions.ts (memory)`, `keys.ts (memory)` (funkcja `autoMemoryDirectory`), `/danaco-nexus/danaco-projects/danaco-code/src/memory/nested.ts` (nowy, pliki zagnieżdżone) | `engine.ts`, `slash.ts`, `runner.ts`, `pipeline.test.ts` (blok A), `gateway-stub.ts` (dopisanie na końcu) | `/danaco-nexus/danaco-projects/danaco-code/tests/memory/pipeline/memory-load.test.ts`, `/danaco-nexus/danaco-projects/danaco-code/tests/memory/instructions.test.ts`, `/danaco-nexus/danaco-projects/danaco-code/tests/engine/instructions.test.ts` |
| C | `loop.ts`, `turns.ts` (zdarzenie `compacted`, wejście ręcznej kompakcji), `keys.ts (engine)`, `autocompact.ts`, `compaction.ts`, `keys.ts (core)`, `events.ts (hooks)`, `sites.ts (hooks)`, `/danaco-nexus/danaco-projects/danaco-code/src/engine/compactor.ts` (nowy, przebieg 4.2–4.5), `registry-data.ts` i `registry.test.ts` (faza 1) | `engine.ts`, `cli.ts:132`, `runner.ts:426-433`, `/danaco-nexus/danaco-projects/danaco-code/src/service/protocol.ts` (`CompactMetadata` 277-282), `pipeline.test.ts` (blok C) | `/danaco-nexus/danaco-projects/danaco-code/tests/memory/pipeline/compact-core.test.ts`, `/danaco-nexus/danaco-projects/danaco-code/tests/core/compaction.test.ts`, `/danaco-nexus/danaco-projects/danaco-code/tests/core/autocompact.test.ts`, `/danaco-nexus/danaco-projects/danaco-code/tests/engine/loop.test.ts`, `/danaco-nexus/danaco-projects/danaco-code/tests/engine/turns.test.ts` |
| B | `memory-store.ts`, `memory-file.ts`, `/danaco-nexus/danaco-projects/danaco-code/src/memory/extract.ts` (nowy, wyciąg), `/danaco-nexus/danaco-projects/danaco-code/src/memory/lint.ts` (nowy), `resources.ts` (`/memory`), `extra.ts:70-77` (`/init`); po A: `instructions.ts (engine)` w zakresie sekcji `# auto memory`, `instructions.ts (memory)` w zakresie typu `LoadReason` | `engine.ts`, `slash.ts`, `runner.ts`, `types.ts (commands)`, `pipeline.test.ts` (blok B), `gateway-stub.ts` (dopisanie na końcu) | `/danaco-nexus/danaco-projects/danaco-code/tests/memory/pipeline/memory-auto.test.ts`, `/danaco-nexus/danaco-projects/danaco-code/tests/memory/memory-store.test.ts`, `/danaco-nexus/danaco-projects/danaco-code/tests/memory/memory-file.test.ts` |
| D | `context-window.ts`, `model-catalog.ts`, `pricing.ts`, `native-link.ts`, `/danaco-nexus/danaco-projects/danaco-code/src/engine/context-management.ts` (nowy, 4.6), `types.ts (sdk)` (pole `context_management`), `control.ts:21-28`, `extra.ts:38-48`, `info.ts:98-114`, `registry-data.ts` i `registry.test.ts` (faza 2); po C: lista kroków przed żądaniem w `/danaco-nexus/danaco-projects/danaco-code/src/engine/compactor.ts` (mikrokompakcja przed sprawdzeniem progu, jak w pierwowzorze) | `engine.ts`, `slash.ts`, `runner.ts`, `types.ts (commands)`, `pipeline.test.ts` (blok D) | `/danaco-nexus/danaco-projects/danaco-code/tests/memory/pipeline/compact-context.test.ts`, `/danaco-nexus/danaco-projects/danaco-code/tests/core/context-window.test.ts`, `/danaco-nexus/danaco-projects/danaco-code/tests/core/model-catalog.test.ts` |

Blok `test.todo` danego agenta w `pipeline.test.ts` usuwa ten agent po przeniesieniu kryteriów do
własnego pliku testu; bloki rozdzielają testy bazowe, więc usunięcia w równoległych gałęziach nie
sąsiadują. `gateway-stub.ts` rozszerza się wyłącznie przez dopisanie funkcji przed listą `export`
i dopisanie nazw na końcu tej listy: w fazie 1 tylko A, w fazie 2 tylko B; C i D umieszczają
funkcje pomocnicze we własnych plikach testów.

### 7.3 Miejsca w plikach współdzielonych

Kotwica to wiersz rewizji `587b6432` podany treścią; zmiana jest jednym zwartym fragmentem przy
kotwicy, bez przeformatowania innych wierszy. W fazie 2 kotwice odnajduje się po treści po scaleniu
fazy 1.

| plik | miejsce (kotwica) | agent, faza | zmiana |
|---|---|---|---|
| `engine.ts` | `import { describeWithheld, loadSystemInstructions } from "./instructions.ts";` (86) | A, 1 | import API instrukcji |
| `engine.ts` | wiersze 334-337 (`const loadedInstructions = …` do `options.emit?.(…)`) | A, 1 | `const instructions = await openInstructions({...})` z `HOME` środowiska sesji, polityką, oknem modelu, hookiem `InstructionsLoaded` i dziennikiem |
| `engine.ts` | funkcja `systemPrompt` (242-249) i wiersz `system:` (456) | A, 1 | tekst z `instructions.text()` w kolejności segmentów |
| `engine.ts` | `instructions,` w `connectOperator` (516) | A, 1 | `instructions: instructions.text()` |
| `engine.ts` | po `plugins: InitPluginView[];` (137) i po zamknięciu gettera `plugins` (551) | A, 1 | członek `instructions: InstructionsView` |
| `engine.ts` | `import { runLoop } from "./loop.ts";` (47) | C, 1 | importy kompakcji |
| `engine.ts` | blok `compaction: { … }` (462-466) | C, 1 | opcje kompakcji z `compactor.ts` (model, okno, hooki, dziennik) |
| `engine.ts` | po `background: () => native.background(),` (505) | C, 1 | metoda hosta ręcznej kompakcji dla `TurnDriver` |
| `engine.ts` | po `setModel(model: string): void;` (151) i po zamknięciu `setModel(next) {…}` (559) | C, 1 | `compact(request, events, signal): Promise<CompactionOutcome \| undefined>` |
| `engine.ts` | po `import type { ClassifierModelPort } from "../permissions/types.ts";` (92) | B, 2 | importy pamięci automatycznej |
| `engine.ts` | po `hooks.bind(session);` (388) | B, 2 | utworzenie środowiska pamięci automatycznej (memory-store, katalog, wyciąg) |
| `engine.ts` | po `await native.turnEnded(turn).catch(…)` (484) | B, 2 | uruchomienie wyciągu bez `await` |
| `engine.ts` | po `turns(): readonly TurnRecord[];` (148) i po `turns: () => driver.turns(),` (579) | B, 2 | członek `memory` |
| `engine.ts` | `compacted: () => native.compacted(),` (506) | D, 2 | jedna funkcja reakcji po kompakcji: `native.compacted(redeliver)`, `instructions.compacted()`, wyzerowanie stanu mikrokompakcji; w tej funkcji orkiestracja cache dopisuje `expectDrop` |
| `engine.ts` | `send: (params, abort) => client.messages.stream(params, { signal: abort }),` (459) | D, 2 | opakowanie z `context-management.ts` (pole, beta, ponowienie po odrzuceniu) |
| `engine.ts` | po `reloadSkills(): string;` (154) i po zamknięciu `reloadSkills() {…}` (569) | D, 2 | `setAutoCompact(window)`, `context(): ContextView` |
| `loop.ts` | całość poza `requestTurn` (145-180) | C, 1 | jedno wywołanie kroków `compactor.ts` przed każdym żądaniem (próg, kompakcja, wyłączniki), PTL w turze, zdarzenie `compacted(outcome)`; usunięcie `compactHistory`, `compactIfNeeded`, `contextTokens`; `requestTurn` pozostaje bez zmian (miejsce orkiestracji cache) |
| `slash.ts` | `engine: Pick<Engine, …>` (27) | A, 1 | rozpisanie na jeden człon na wiersz i dodanie `"instructions"`; w fazie 2 B dopisuje `"memory"` po ostatnim członie, D swoje człony po `"setModel"` |
| `slash.ts` | `memoryFiles: [],` (49) | A, 1 | ścieżki z `instructions.files()` |
| `slash.ts` | `contextTokens: 0,` i `contextLimit: 0,` (54-55) | D, 2 | wartości z `context()` |
| `slash.ts` | gałąź `addDir` w `applyPermissionEffect` (68-70) i po gałęzi `operatorTool` (81) | A, 1 | przeładowanie po `addDir`; obsługa `setCwd` |
| `slash.ts` | po wierszu `if (effect.kind === "sendPrompt") …` (86) | D, 2 | `compact`, `setAutoCompact` |
| `slash.ts` | po zamknięciu bloku `reload` (91) | B, 2 | `memory` |
| `runner.ts` | `memoryFiles: [],` (286) | A, 1 | ścieżki z `instructions.files()` |
| `runner.ts` | gałąź `addDir` (310-312) i przed `} else if (effect.kind === "quit") {` (313) | A, 1 | przeładowanie; `setCwd` |
| `runner.ts` | `contextTokens`, `contextLimit` (291-292), `contextUsage` (566-570) | D, 2 | wartości z `context()` |
| `runner.ts` | między `context.endSession();` (314) a `} else if (effect.kind === "sendPrompt") {` (315) | D, 2 | `compact` (jako tura w kolejce usługi), `setAutoCompact` |
| `runner.ts` | przed zamykającym `}` łańcucha efektów (325) | B, 2 | `memory` |
| `runner.ts` | `compacted(beforeTokens) { … }` (426-433) | C, 1 | wiersz `compact_boundary` z `outcome.boundary` (`trigger`, `pre_tokens`, `post_tokens`, `duration_ms`) |
| `cli.ts` | `compacted: (before: number) => …` (132) | C, 1 | wiersz z `outcome.preTokens` i `outcome.postTokens` |
| `types.ts (commands)` | `\| { kind: "compact" }` (17) | D, 2 | `\| { kind: "compact"; instructions: string }` |
| `types.ts (commands)` | po ostatnim wariancie `operatorTool` (47) | B, 2 | wariant `memory` |

### 7.4 Zmienne środowiska i rejestr

Rejestr (`registry-data.ts`, licznik w `registry.test.ts:20-21`, obecnie 643) zmienia w fazie 1
wyłącznie C (zmienne A i C), w fazie 2 wyłącznie D (zmienne B i D). Nowe człony grup agent definiuje
we własnym module przez `defineGroup` z nazwą istniejącej grupy (praktyka repozytorium: sześć
definicji grupy `WORK`, cztery `API_GATEWAY`).

| zmienna | rodzaj, domyślna | odpowiednik pierwowzoru | rejestruje | używa |
|---|---|---|---|---|
| `DANACO_CONTEXT_AUTO_COMPACT_WINDOW` | opcjonalna (np. `200k`) | `CLAUDE_CODE_AUTO_COMPACT_WINDOW` | C | C, D |
| `DANACO_CONTEXT_AUTO_COMPACT_PCT` | opcjonalna (1–100) | `CLAUDE_AUTOCOMPACT_PCT_OVERRIDE` | C | C, D |
| `DANACO_CONTEXT_AUTO_COMPACT_ENABLED` | boolean, `true` | ustawienie `autoCompactEnabled`, `DISABLE_AUTO_COMPACT` | C | C, D |
| `DANACO_CONTEXT_COMPACT_ENABLED` | boolean, `true` (nowa) | `DISABLE_COMPACT` (wyłącza także `/compact`) | C | C, D |
| `DANACO_CONTEXT_BLOCKING_LIMIT_OVERRIDE` | opcjonalna | `CLAUDE_CODE_BLOCKING_LIMIT_OVERRIDE` | C | C, D |
| `DANACO_CONTEXT_OUTPUT_RESERVE_TOKENS`, `DANACO_CONTEXT_COMPACT_HEADROOM_TOKENS`, `DANACO_CONTEXT_WARN_GAP_TOKENS`, `DANACO_CONTEXT_BLOCKED_GAP_TOKENS`, `DANACO_CONTEXT_WINDOW_MIN_TOKENS`, `DANACO_CONTEXT_WINDOW_MAX_TOKENS`, `DANACO_CONTEXT_PRECOMPUTE_BUFFER_FRACTION`, `DANACO_CONTEXT_PRECOMPUTE_ARM_TOKENS`, `DANACO_CONTEXT_THRASH_TURNS`, `DANACO_CONTEXT_THRASH_TRIPS`, `DANACO_CONTEXT_DISABLE_1M_CONTEXT`, `DANACO_CONTEXT_STANDARD_WINDOW_TOKENS`, `DANACO_CONTEXT_DISABLED_1M_WINDOW_TOKENS`, `DANACO_CONTEXT_LONG_WINDOW_TOKENS`, `DANACO_CONTEXT_DISABLE_UNKNOWN_MODEL_WINDOW_ENFORCEMENT`, `DANACO_CONTEXT_BARE_THOUSANDS_MIN`, `DANACO_CONTEXT_BARE_THOUSANDS_MAX`, `DANACO_CONTEXT_WINDOW_ENV_PREVIEW_CHARS` | istniejące człony `keys.ts (core):54-83` z dotychczasowymi wartościami domyślnymi | stałe `Mco`, `g3`, `Qit`, `LOe`, `Dco` i parser okna | C | C, D |
| `DANACO_CONTEXT_COMPACT_PTL_RETRIES` | number, 3 (nowa) | `GX` | C | C |
| `DANACO_CONTEXT_COMPACT_FAILURE_LIMIT` | number, 3 (nowa) | `Xwr` | C | C |
| `DANACO_CONTEXT_COMPACT_RESTORE_FILES`, `DANACO_CONTEXT_COMPACT_RESTORE_FILE_TOKENS`, `DANACO_CONTEXT_COMPACT_RESTORE_TOTAL_TOKENS` | 5, 5000, 50000 (nowe) | `oct`, `rct`, `n3r` | C | C |
| `DANACO_ENGINE_AUTO_COMPACT_TOKENS` | usunięta | — | C (usunięcie wpisu) | — |
| `DANACO_ENGINE_COMPACT_PROMPT` | istniejąca; nowy opis: zastępuje treść główną promptu streszczenia | parametr `n` funkcji `_de` | C (opis) | C |
| `DANACO_MEMORY_DIR` | istniejący człon, pusta = katalog domyślny z 4.7 | katalog pamięci automatycznej | C (faza 1, zmienna A) | A, B |
| `DANACO_MEMORY_PATH_MAX_BYTES`, `DANACO_MEMORY_PATH_MAX_SEGMENTS` | istniejące człony 1024, 20 | ograniczenia ścieżki wpisu | D (faza 2, zmienne B) | B |
| `DANACO_MEMORY_EXTRACT_ENABLED` | boolean, `true` (nowa) | flaga `tengu_passport_quail` | D (faza 2) | B |
| `DANACO_MEMORY_EXTRACT_EVERY_TURNS` | number, 1 (nowa) | flaga `tengu_bramble_lintel` | D (faza 2) | B |
| `DANACO_MEMORY_EXTRACT_MAX_TURNS` | number, 5 (nowa) | `maxTurns: 5` | D (faza 2) | B |
| `DANACO_MEMORY_WRITE_LINT` | boolean, `true` (nowa) | flaga `tengu_memdir_write_lint` | D (faza 2) | B |
| `DANACO_CONTEXT_TOOL_CLEARING` | string `on`/`shadow`/`off`, `on` (nowa) | flaga `tengu_jiggly_blossom` | D | D |
| `DANACO_CONTEXT_TOOL_CLEARING_IDLE_SECONDS`, `DANACO_CONTEXT_TOOL_CLEARING_KEEP`, `DANACO_CONTEXT_TOOL_CLEARING_CLEAR_AT_LEAST_TOKENS` | 3900, 12, 20000 (nowe) | `OCe` | D | D |
| `DANACO_CONTEXT_MICROCOMPACT_KEEP_RECENT`, `DANACO_CONTEXT_MICROCOMPACT_MIN_SAVED_TOKENS`, `DANACO_CONTEXT_MICROCOMPACT_IMAGE_TOKENS` | istniejące człony 5, 20000, 2000 | keepRecent, `rbr`, tokeny obrazu | D | D |
| `DANACO_MODEL_CATALOG_PATH`, `DANACO_MODEL_UNKNOWN_WINDOW_TOKENS`, `DANACO_MODEL_OUTPUT_DEFAULT_TOKENS`, `DANACO_MODEL_OUTPUT_UPPER_TOKENS` | istniejące człony `keys.ts (core):38-52`; `UNKNOWN_WINDOW_TOKENS` zmienia wartość domyślną z 1 000 000 na 200 000 (`hkt`) | `hkt`, `cz`, `fz` | D | D |

Wartości domyślne `true` dla `DANACO_MEMORY_EXTRACT_ENABLED`, `DANACO_MEMORY_WRITE_LINT` i `on` dla
`DANACO_CONTEXT_TOOL_CLEARING` odbiegają od pierwowzoru, w którym odpowiadające flagi serwerowe są
domyślnie wyłączone; Code CLI nie ma flag zdalnych, a funkcja wyłączona domyślnie byłaby kodem
niewykonywanym w potoku. Ustawienie w `danaco.settings.json` jest tą samą zmienną
(`{"CONTEXT": {"AUTO_COMPACT_ENABLED": false}}` → `DANACO_CONTEXT_AUTO_COMPACT_ENABLED`), zgodnie
z `/danaco-nexus/danaco-projects/danaco-code/src/config/settings.ts:27-44`.

### 7.5 Kryteria odbioru

Każde kryterium sprawdza test potoku: sesja `createEngine` na zaślepce bramy (część 8), żądania
z `gateway.requests`, hooki z `hookCalls`, dziennik z `journal()`. Liczby w treści są wartościami
oczekiwanymi testu.

A „memory-load” (faza 1)

| id | kryterium |
|---|---|
| A1 | Pliki `<HOME>/.danaco/DANACO.md`, `<cwd>/../DANACO.md`, `<cwd>/DANACO.md`, `<cwd>/AGENTS.md`, `<cwd>/.danaco/rules/a.md` (bez `paths`) i `<cwd>/DANACO.local.md` występują w `system` żądania w kolejności User, katalog nadrzędny, cwd (Project, AGENTS.md, rules), Local; `HOME` pochodzi ze środowiska sesji; reguła z `paths` nie występuje. |
| A2 | Plik `DANACO.md` i `.danaco/rules/r.md` w katalogu pliku `DANACO_PERMISSION_MANAGED_SETTINGS_PATH` oraz pole `danacoMd` tego pliku są w `system` przed plikami User, mimo `DANACO_MEMORY_EXCLUDES` pasującego do ich ścieżek. |
| A3 | Zmiana treści `DANACO.md` po pierwszej turze: drugie żądanie ma nową treść, `hookCalls` zawiera `InstructionsLoaded` z `load_reason: "file_changed"` i `file_path` pliku; plik utworzony między turami wchodzi tak samo. |
| A4 | Efekt `setCwd` (terminal `runSlash` i usługa) zmienia łańcuch i daje `cwd_changed` oraz hook `CwdChanged {old_cwd, new_cwd}`; efekt `addDir` dodaje pliki katalogu z `directory_added` i hookiem `DirectoryAdded`. |
| A5 | Odpowiedź modelu z `tool_use` z `file_path` w `<cwd>/pkg/src/x.ts`: następne żądanie zawiera `<system-reminder>` z treścią `<cwd>/pkg/DANACO.md` i reguły z `paths: ["pkg/src/**"]`; kolejne wywołanie w tym katalogu nie dodaje ich drugi raz; hook `InstructionsLoaded` z `nested_traversal` i `path_glob_match`; plik dłuższy niż limit jest ucięty ze znacznikiem. |
| A6 | Przy oknie 200000 limit pliku wynosi 40000 znaków, przy 1000000 — 200000; plik 45000 znaków przy oknie 200000 daje widok `memory` dla Operatora i zdarzenie dziennika `memory.instructions_limit {filesOverLimit, totalOverLimit}`; `<managed-settings>` i AutoMem nie są liczone. |
| A7 | Dla każdego pliku: zdarzenie dziennika `memory.instructions_loaded` (`instructionsLoadedEvents`) i hook `InstructionsLoaded {file_path, memory_type, load_reason, globs, parent_file_path}`; plik importowany ma `include` i `parent_file_path`. |
| A8 | `engine.instructions.segments()` zwraca T0 (User, Managed), T1 (Project, Local), T2 (AutoMem); tekst `system` zawiera segmenty w kolejności T0, T1, T2. |
| A9 | `<DANACO_MEMORY_DIR>/MEMORY.md` z 250 wierszami trafia do `system` obcięty do 200 wierszy z ostrzeżeniem `truncateIndex`; przy `DANACO_MEMORY_AUTO_ENABLED=false` brak indeksu; katalog domyślny wyznacza `autoMemoryDirectory` (4.7). |
| A10 | `/memory` w terminalu (`runSlash`) i w usłudze wypisuje ścieżki wczytanych plików. |

C „compact-core” (faza 1)

| id | kryterium |
|---|---|
| C1 | `DANACO_CONTEXT_AUTO_COMPACT_WINDOW=200k`, model z limitem wyjścia ≥ 20000 (okno efektywne 180000, próg 167000): odpowiedź z zajętością 166999 nie wywołuje kompakcji, 167000 wywołuje ją przed następnym żądaniem; `DANACO_CONTEXT_AUTO_COMPACT_PCT=50` przesuwa próg na 90000; w `loop.ts` i `keys.ts (engine)` nie ma `AUTO_COMPACT_TOKENS`. |
| C2 | Tura z narzędziem: zajętość po odpowiedzi z `tool_use` ponad progiem → żądanie streszczenia przed żądaniem z wynikiem narzędzia; żądanie po kompakcji niesie historię po kompakcji. |
| C3 | `DANACO_CONTEXT_AUTO_COMPACT_ENABLED=false`: brak streszczenia; zajętość na poziomie `blocked` kończy turę bez żądania z komunikatem „Prompt is too long” i powodem `blocking_limit`; `DANACO_CONTEXT_COMPACT_ENABLED=false` wyłącza także `engine.compact` (odmowa z komunikatem). |
| C4 | Żądanie streszczenia ma `model`, `system` i `tools` identyczne z poprzednim żądaniem tury; ostatnia wiadomość user zawiera prompt pierwowzoru (sekcje 1–9, `<summary>`, „Do NOT call any tools”); odpowiedź bez `<summary>` kończy kompakcję błędem `no_summary_block` bez zmiany historii; odpowiedź 500 albo bez tekstu daje drugie żądanie samodzielne i dziennik `cache.compact {mode: "fallback"}` (6.2). |
| C5 | Przy oknie ze zmiennej (źródło `env`) ostatnia grupa rund zostaje dosłownie, a streszczenie niesie notę `Fxn`; plik odczytany narzędziem przed kompakcją (niewidoczny w zachowanych) wraca z bieżącą treścią z dysku; z siedmiu plików wracają najnowsze w limicie 5 plików i 50000 tokenów. |
| C6 | `engine.compact({ turn: 2, direction: "from" })` i `"up_to"` dają historię z zachowaną właściwą częścią i granicę z `preservedSegment`; błąd streszczenia daje `context.compact.partial_failed` z przyczyną. |
| C7 | Odpowiedź streszczenia „prompt is too long: 210000 tokens > 200000 maximum” → kolejne żądanie streszczenia ma mniej wiadomości (odcięte najstarsze grupy), `context.compact.ptl_retry {attempt: 1}`; czwarty PTL kończy kompakcję błędem „Conversation too long. …”. |
| C8 | PTL w żądaniu tury → jedno żądanie streszczenia i ponowienie tury z historią po kompakcji; drugi PTL kończy turę z powodem `prompt_too_long`. |
| C9 | Zajętość między progiem przygotowania a progiem kompakcji: żądanie streszczenia startuje w tle, `send` kończy się bez czekania na nie; po przekroczeniu progu kompakcji nie ma drugiego żądania streszczenia, wiadomości po migawce są zachowane, `context.compact.precomputed {kind: "applied"}`; zmiana modelu daje `discarded`. |
| C10 | Trzy kompakcje, po każdej zajętość wraca nad próg w mniej niż 3 tury: czwarta tura kończy się `thrashMessage` i powodem `rapid_refill_breaker` bez żądania streszczenia; trzy kolejne nieudane streszczenia wyłączają autokompakcję do końca sesji. |
| C11 | `hookCalls` w kolejności `PreCompact {trigger: "auto"}`, żądanie streszczenia, `PostCompact {compact_summary}`, `SessionStart {source: "compact"}`; kontekst hooka PreCompact jest w prompcie streszczenia jako „Additional Instructions”; odmowa PreCompact → brak żądania streszczenia i komunikat „Compaction blocked by PreCompact hook: …”; wynik `session.compact` z `messages` → brak żądania streszczenia, historia = podane wiadomości, `PostCompact` z pustym `compact_summary`, `context.compact.replaced_by_hook`. |
| C12 | `compacted(outcome)` niesie `boundary` z `compactBoundary` (`trigger`, `preTokens`, `messagesSummarized`, `postTokens`, `durationMs`); terminal wypisuje wiersz z liczbami; usługa wysyła `compact_boundary` z `pre_tokens`, `post_tokens`, `duration_ms`; dziennik `context.compacted` (`contextCompactedEvent`). |
| C13 | `engine.compact({ instructions: "skup się na testach" })` wykonuje kompakcję ręczną w kolejce tur (`TurnDriver`) z `trigger: "manual"` i instrukcjami w „Additional Instructions”. |

Stan wdrożenia C (gałąź `danacotools-memory-memory-compact`, test
`/danaco-nexus/danaco-projects/danaco-code/tests/memory/pipeline/compact-core.test.ts`, 18 testów
dla C1–C13, blok `test.todo` C usunięty z `pipeline.test.ts`):

| element | stan po wdrożeniu |
|---|---|
| pliki nowe | `src/engine/compactor.ts` (zajętość, próg, wyłączniki, streszczenie w tle, kompakcja po PTL, ręczna i częściowa), `src/engine/compact-run.ts` (jeden przebieg: `session.compact`, PreCompact, żądanie wspólne z powrotem, ponowienia PTL, walidacja, pliki, SessionStart, PostCompact, granica), `src/engine/compact-prompt.ts` (teksty `_de`, `jxn`, `h_s`, `Sde`, `Fxn` pierwowzoru; wynik `summaryPrompt` i `partialSummaryPrompt` porównany przy wdrożeniu z `579w:101510-101798` dla pięciu przypadków: równy co do znaku) |
| usunięte | `compactHistory`, `compactIfNeeded`, `contextTokens`, `CompactionOptions` (`loop.ts`), `AUTO_COMPACT_TOKENS` (`keys.ts (engine)`), wpis rejestru `DANACO_ENGINE_AUTO_COMPACT_TOKENS`; `DANACO_ENGINE_COMPACT_PROMPT` ma wartość domyślną pustą (treść pierwowzoru) |
| `loop.ts` | `LoopOptions` rozszerza `RequestBase {model, system, tools, history, send, prepare?(params, hint?: PrepareHint), signal}`; `LoopCompaction {started, before, observed, continued, overflow}`, `CompactStep {outcome?, stop?: {end, notice}}`; `LoopEnd` dodatkowo `blocking_limit`, `rapid_refill_breaker`, `prompt_too_long`; `LoopResult.notice`; `requestTurn` bez zmian, PTL obsługuje `requestWithOverflow` |
| `CompactionOutcome` (korekta 6.3) | `summary: MessageParam \| undefined` (brak przy zastąpieniu przez hook, wtedy `kept` to wiadomości hooka); pole `keptRange {from, to, at}`, z którego `TurnDriver` przelicza `TurnRecord.index`; typ w `compact-run.ts`, ponowny eksport z `compactor.ts` |
| `CompactMetadata` | pola opcjonalne `postTokens`, `durationMs`, `preservedSegment {anchorIndex, headIndex, tailIndex}` (pozycje w historii po kompakcji, bo `MessageParam` nie ma uuid), `precomputed` |
| kompakcja na żądanie | `Engine.compact(request: CompactRequest {instructions?, turn?, direction?}, events, signal)` → `TurnDriver.compact` (kolejka tur) → `TurnHost.compact(request, index, signal)` → `Compactor.manual` |
| usługa | `endOf` (`runner.ts`) daje `error_during_execution` z treścią `notice`; wiersz `compact_boundary` niesie `trigger`, `pre_tokens`, `post_tokens`, `duration_ms` |
| dziennik sesji | `context.compacted`, `context.compact.failed {trigger, reason, message}`, `context.compact.partial_failed {reason, direction, message}`, `context.compact.ptl_retry`, `context.compact.precomputed {kind: started\|applied\|failed\|discarded}`, `context.compact.breaker {kind: rapid_refill\|failures}`, `context.compact.replaced_by_hook`, `context.compact.skipped`, `context.compact.after_prompt_too_long`, `context.blocked`, `context.window_notice {notice}` (wartość `DANACO_CONTEXT_AUTO_COMPACT_WINDOW` spoza zakresu; ten sam tekst `windowVariableNotice` dostaje Operator), `cache.compact {mode, reason?}` |
| korekta C1 | zajętość przed żądaniem obejmuje szacunek nowej wiadomości (`Kf`); test podaje `usage` 166998 i 166999 z wiadomością „abcd” (1 token), co daje zajętość 166999 i 167000, i wyłącza streszczenie w tle zmienną `DANACO_CONTEXT_PRECOMPUTE_BUFFER_FRACTION=0` (przy 166998 próg przygotowania 144000 jest przekroczony) |
| korekta C4 | równość prefiksu `messages` dotyczy kompakcji pełnej (źródło okna `auto`); przy oknie ze zmiennej żądanie streszczenia obejmuje historię bez ostatniej grupy rund |
| korekta C7 | odcięcie grupy złożonej z jednej wiadomości nie zmniejsza liczby wiadomości, bo na początek trafia „[earlier conversation truncated for compaction retry]”; test sprawdza brak najstarszych tur w kolejnych żądaniach; każda próba to żądanie wspólne i samodzielne, jak `DNn` |
| korekta C11 | kolejność pierwowzoru: przebieg pełny `session.compact`, PreCompact, żądanie streszczenia, SessionStart `compact`, PostCompact (`cLe` przed `Ren` w `tmo`); zastąpienie przez hook `session.compact`, PostCompact z pustym `compact_summary`, SessionStart (`S_s`) |
| dla D | okno i limit wyjścia `Compactor` czyta z `ModelCatalog.load` (miejsce zastąpienia przez `loadModelCatalog`); ustawienie okna sesji (`/autocompact`) wchodzi jako argument `setting` w `#facts` (obecnie `undefined`); reakcja `compacted` w `engine.ts` bez zmian (`native.compacted()`) |

B „memory-auto” (faza 2)

| id | kryterium |
|---|---|
| B1 | Tryb `on`: `system` zawiera sekcję `# auto memory` ze ścieżką katalogu, typami `user`, `feedback`, `project`, `reference` i formatem frontmatter; tryby `paused` i `off`: brak sekcji i indeksu, zapis odrzucony. |
| B2 | `/memory add --scope project\|user\|session <tekst>`: project → plik w katalogu pamięci projektu i wskaźnik w MEMORY.md; user → `<HOME>/.danaco/memory`; session → wyłącznie `memory-store`, bez pliku. |
| B3 | Po turze `send` kończy się przed końcem wyciągu (wyciąg w toku po powrocie `send`); żądanie wyciągu ma `system` i `tools` tury i polecenie `zt`; odpowiedź z zapisem tworzy plik tematyczny i wskaźnik w MEMORY.md; `memory.auto.extracted {written: 1}`. |
| B4 | Druga tura w trakcie wyciągu → jeden dodatkowy wyciąg po zakończeniu pierwszego; tura z zapisem narzędzia w katalogu pamięci → brak wyciągu; `DANACO_MEMORY_EXTRACT_EVERY_TURNS=2` → wyciąg co drugą turę. |
| B5 | Zapis wpisu ze znakiem U+200B w ścieżce → odmowa; treść z `<system-reminder>` przy `/memory add` → odmowa, w wyciągu → zapis bez znacznika; `memory.write_lint {caller, action}`; treść z kluczem o przedrostku `sk-` → `content_secret`. |
| B6 | `/memory` pokazuje pliki instrukcji i wpisy pamięci; `forget <id>`, `off`, `pause`, `resume`, `on` działają w terminalu i usłudze przez `memory-store` (`memory.remove`, `memory.setMode`); zmiana trybu przeładowuje instrukcje z przyczyną `auto_memory_off`, `memory_paused`, `memory_resumed`, `auto_memory_back_on`. |
| B7 | `/init` ma rodzaj `prompt` i wysyła do modelu polecenie utworzenia DANACO.md; plik zapisany w tej turze jest w `system` następnej tury (`file_changed`). |
| B8 | `{"MEMORY": {"AUTO_ENABLED": false}}` w `<cwd>/.danaco/danaco.settings.json` oraz `DANACO_MEMORY_AUTO_ENABLED=false` dają tryb `off`: brak sekcji, indeksu i wyciągu. |

D „compact-context” (faza 2)

| id | kryterium |
|---|---|
| D1 | Bez `DANACO_MODEL_CATALOG_PATH`: okno i limit wyjścia zgodne z tabelą części 5 dla `danaco-haiku-4-5`, `claude-sonnet-4-5`, `claude-opus-4-8`, `claude-fable-5-2` i modelu nieznanego. |
| D2 | Jedna funkcja `loadModelCatalog(env)` w `model-catalog.ts` zasila instrukcje (A6), kompakcję (C1) i `pricing.ts`; brak innych miejsc wczytujących katalog. |
| D3 | `/context` w terminalu i usłudze oraz `get_context_usage` zwracają zajętość (`liveTokens`), okno, próg, poziom `ok`/`warn`/`compact`/`blocked` i tekst wskaźnika „N% until auto-compact” / „N% context used” / „Context low (N% remaining) · Run /compact to compact & continue” (bez „/compact” przy `DANACO_CONTEXT_COMPACT_ENABLED=false`); terminal nie podaje już 0/0. |
| D4 | `/compact skup się na testach` w terminalu i usłudze wywołuje `engine.compact` z instrukcjami; usługa wysyła `compact_boundary` z `trigger: "manual"`; przy `DANACO_CONTEXT_COMPACT_ENABLED=false` komunikat o wyłączeniu bez żądania. |
| D5 | `/autocompact 150000` ustawia okno autokompakcji sesji (źródło `settings`), kolejne sprawdzenie progu go używa; ustawiona `DANACO_CONTEXT_AUTO_COMPACT_WINDOW` ma pierwszeństwo (komunikat). |
| D6 | Dwie tury z odstępem zegara powyżej 3900 s: drugie żądanie ma `context_management.edits` z `clear_tool_uses_20250919` (`keep` 12, `trigger` 27, `clear_at_least` 20000) i betę `context-management-2025-06-27`; tryb `off` — brak pola; tryb `shadow` — brak pola i zapis planu w dzienniku. |
| D7 | Odpowiedź `clearingRefused(model)` → ponowienie bez edycji w tej samej turze i brak edycji w kolejnych; `contextManagementRejected()` → ponowienie bez pola i bety, brak ich do końca sesji; `context.tool_clearing.refused`. |
| D8 | Przy odmowie edycji i powrocie po bezczynności wyniki narzędzi starsze niż 5 ostatnich wywołań o łącznym szacunku ≥ 20000 tokenów są w żądaniu zastąpione odnośnikiem do pliku w katalogu sesji albo `[Old tool result content cleared]`; `context.microcompact`. |
| D9 | Po kompakcji z zachowaną rundą zawierającą wywołanie narzędzia natywnego `executor.compacted([nazwa])` doręcza jego definicję z powodem `compaction`; granica ma `preCompactDiscoveredTools`; dziennik `context.tools_dropped_at_compaction {dropped}`; wywołanie innego narzędzia doręcza definicję z powodem `first_call`. |
| D10 | Reakcje po kompakcji wykonuje jedna funkcja w `engine.ts` (miejsce 7.3): po kompakcji plik zagnieżdżony z A5 jest dołączany ponownie, a `InstructionsLoaded` ma `load_reason: "compact"`. |

### 7.6 Obowiązki wspólne

- Każdy agent: `tsc -p tsconfig.json` bez błędów, `bun test` zielony poza testem z części 1,
  testy potoku na zaślepce bez żądań do prawdziwej bramy, katalogi w `tmpdir`, uruchomienie
  Code CLI według części 8 z wynikiem w opisie rewizji.
- Moduły `autocompact.ts`, `compaction.ts`, `context-window.ts` i `memory-store.ts` są jedynym
  mechanizmem; po fazie 2 nie zostaje kod równoległy (`compactHistory`, `compactIfNeeded`,
  `contextTokens` w `loop.ts`, tymczasowe wczytania katalogu modeli z fazy 1).
- Wyciąg pamięci i przygotowanie streszczenia działają w tle (obietnica bez `await` z obsługą
  błędów i zapisem do dziennika), bez wstrzymywania `send` i bez wpływu na kolejkę tur Operatora.

### 7.7 Integracja i test całościowy

Gałęzie `danacotools-memory-memory-load`, `-memory-auto`, `-memory-compact` i `-memory-context`
są scalone do `danacotools-memory` (rewizja scalenia etapu D `774bbda8`). Zmiany integracyjne:

| zmiana | miejsce | powód |
|---|---|---|
| jedna funkcja okna, progu i poziomu | `contextReport` (`context-window.ts`) wołane przez `SessionCompactor#facts` (`compactor.ts`) i `/context`; usunięte `contextLevel`, `modelContextLevel`, `autoCompactThreshold`, `effectiveModelWindow` (`autocompact.ts`) | dwie równoległe implementacje poziomu zajętości |
| usunięty kod bez użycia w potoku | `shouldCompact`, `compactionPlan`, `classifyMessage`, `isCompactBoundary`, `toolResultIds`, `microcompact` (`compaction.ts`); magazyn `contextWindowStore` z typami bloków T0/T1/T2, `usagePercent`, `usedTokensOf`, `blockTokens`, pole `precomputeAt` (`context-window.ts`); klucze `CONTEXT.WINDOW_TOKENS` i `CONTEXT.COMPACT_TRIGGER_RATIO` (`keys.ts (core)`) | segmenty T0/T1/T2 daje `instructions.segments()`, decyzję podejmuje `compactor.ts`, mikrokompakcję `context-management.ts` |
| zapis sesji po nieudanej kompakcji ręcznej | `TurnDriver.compact` (`turns.ts`): `saved()` w `finally` | zdarzenie `context.compact.partial_failed` mogło nie trafić do `events.jsonl` (niestabilny test C6) |
| zużycie streszczeń w dzienniku kosztów | port `RequestBase.settle(message, requestId)` (`loop.ts`), wywołanie w `drain` (`compact-run.ts`), w sesji `recordUsage` (`engine.ts`) | odpowiedzi streszczenia (także liczonego w tle) nie dawały `usage.settled` |
| klucz katalogu pamięci | `autoMemoryDirectory` (`keys.ts (memory)`): kanoniczny korzeń repozytorium git katalogu startowego (dla dodatkowego drzewa roboczego repozytorium główne wskazane przez `commondir`, gdy jego plik `gitdir` wskazuje to drzewo), poza repozytorium sam katalog | pierwowzór `Li` (`chunk-6xfvfh95.js:790`), `defaultKey` (`qxb2:3093-3098`) |
| frontmatter wpisu pamięci | `serializeMemoryFile` (`memory-file.ts`) i format w sekcji `# auto memory` (`auto-prompt.ts`): `metadata:` z `node_type: memory` i `type`, treść po pustym wierszu; parser czyta oba układy | pierwowzór `ACo` i `sa` (`2rhd:3602-3633`) |
| opisy rejestru | `DANACO_MEMORY_CONTENT_LIMIT_MIN_CHARS`, `_WINDOW_RATIO` (mnożnik znaków na token 4 albo 3), `DANACO_MEMORY_DIR` (klucz z korzenia git) | uzgodnienie z kodem |

Test całościowy `/danaco-nexus/danaco-projects/danaco-code-worktrees/memory/tests/memory/pipeline/end-to-end.test.ts`
prowadzi jedną sesję wznowioną po dwóch godzinach (zapis `history.json` z ośmioma wynikami narzędzia
Read po 30000 znaków, opcja `restored` zaślepki): odrzucenie pola `context_management` z ponowieniem
bez pola i bety oraz mikrokompakcją trzech wyników, odczyt `notes.txt` narzędziem natywnym, wyciąg
pamięci w tle (`send` kończy się przed zapisem wpisu), zmiana DANACO.md (`file_changed`), `/cd sub`
(`CwdChanged`), poziomy `ok`, `warn`, `compact` w `/context`, autokompakcja przed żądaniem tury
czwartej przy oknie ze zmiennej (dwa żądania streszczenia z `prompt is too long`, ponowienie
z odciętą najstarszą rundą, zachowana ostatnia runda, `notes.txt` w nowej treści i `sub/plan.md`
z dysku, kontekst PreCompact w „Additional Instructions”), przeładowanie instrukcji z `compact`,
`/compact` w terminalu i w usłudze (`compact_boundary` z `trigger: "manual"`), `get_context_usage`,
kolejność hooków `session.compact`, PreCompact, SessionStart, PostCompact dla trzech kompakcji oraz
trzy zdarzenia `usage.settled` streszczeń. Drugi test: `DANACO_CONTEXT_COMPACT_ENABLED=false`
(odpowiednik `DISABLE_COMPACT`) daje poziom `blocked`, koniec tury `blocking_limit` bez żądania
i odmowę `/compact` w terminalu i usłudze.

Ograniczenie: wyniki narzędzi Code CLI wchodzą do rozmowy jako doręczenia (tekst wiadomości
użytkownika), a blok `tool_result` niesie potwierdzenie przyjęcia; edycja `clear_tool_uses_20250919`
i mikrokompakcja obejmują wyłącznie bloki `tool_result`, dlatego test pokazuje mikrokompakcję na
historii wznowionej. Objęcie doręczeń wymaga decyzji Operatora.

## 8. Szkielet testu potoku i uruchomienie Code CLI

Pliki: `/danaco-nexus/danaco-projects/danaco-code/tests/memory/pipeline/gateway-stub.ts` i
`/danaco-nexus/danaco-projects/danaco-code/tests/memory/pipeline/pipeline.test.ts`.

| element zaślepki | działanie |
|---|---|
| `startGatewayStub(script)` | serwer `Bun.serve` na `127.0.0.1:0`; każde żądanie (bez żądań asystentów nadzorujących z `# Asystent ` w `system`) trafia do `requests` z numerem, ścieżką, nagłówkami i treścią; odpowiedź ze scenariusza: strumień SSE z `usage` (`message_start`, `message_delta`) albo błąd HTTP z treścią `{type: "error", error: {type, message}}` |
| `replyWithUsage(text, tokens, cacheRead)` | odpowiedź, której zajętość kontekstu (input + cache + output) wynosi `tokens` |
| `promptTooLong(actual, limit)` | 400 „prompt is too long: N tokens > M maximum” |
| `clearingRefused(model)`, `contextManagementRejected()` | 400 odrzucenia strategii i pola `context_management` |
| `systemText`, `lastUserText`, `messagesOf`, `contextManagementOf`, `betasOf`, `textOf` | odczyt zarejestrowanego żądania |
| `recordingHooks(calls, script)` | `EngineHooks` bez hooków Danaco; każde `run(target, payload)` trafia do `calls`, wynik łańcucha ze scenariusza (`contexts`, `action: "deny"`, `input` dla zastąpienia) |
| `startPipelineSession(script, {env, project, home, hooks})` | `createEngine` z katalogami tymczasowymi: projekt (`cwd`), `HOME`, `DANACO_ENGINE_SESSIONS_ROOT`, `DANACO_MEMORY_DIR`; `journal()` czyta `events.jsonl` sesji; `close()` zamyka sesję, serwer i usuwa katalog |

Testy bazowe szkieletu (zaliczone w rewizji analizy): prompt systemowy z DANACO.md i `usage`
w dzienniku; hook `Stop` w `hookCalls`; błąd 400 bez rozpoznanej przyczyny kończy turę po jednym
żądaniu; treść `promptTooLong` zgodna z wyrażeniem pierwowzoru. Kryteria 7.5 są blokami
`test.todo` (A1–A10, B1–B8, C1–C13, D1–D10).

Uruchomienie Code CLI na zaślepce (sprawdzone w rewizji analizy: odpowiedź „done 1”,
`[completed, 1 turn(s), tokens in 10 out 1, cache read 0]`, kod wyjścia 0, żądanie z DANACO.md
w `system`). Polecenie uruchamiające zaślepkę działa jako zadanie w tle, adres zapisuje do pliku:

```sh
cd /danaco-nexus/danaco-projects/danaco-code-worktrees/memory-<id>
mkdir -p "$TMPDIR/memory-cli/home" "$TMPDIR/memory-cli/project"
printf 'Zasada projektu: odpowiadaj krótko.\n' > "$TMPDIR/memory-cli/project/DANACO.md"
bun -e 'import { startGatewayStub } from "./tests/memory/pipeline/gateway-stub.ts";
const g = startGatewayStub(() => undefined); await Bun.write(process.env.TMPDIR + "/memory-cli/url", g.url);'
```

```sh
cd "$TMPDIR/memory-cli/project" && env -i PATH="$PATH" HOME="$TMPDIR/memory-cli/home" TMPDIR="$TMPDIR" \
  DANACO_AUTH_API_KEY=test-key DANACO_AUTH_API_URL="$(cat "$TMPDIR/memory-cli/url")" \
  DANACO_ENGINE_SESSIONS_ROOT="$TMPDIR/memory-cli/sessions" DANACO_MEMORY_DIR="$TMPDIR/memory-cli/memory" \
  bun /danaco-nexus/danaco-projects/danaco-code-worktrees/memory-<id>/src/cli.ts -p "pierwsza wiadomość"
```

Scenariusz zaślepki agent dobiera do kryterium (np. `promptTooLong` w drugim żądaniu dla C8);
po sprawdzeniu zadanie w tle zatrzymuje się, a katalog `$TMPDIR/memory-cli` jest usuwany.

## 9. Poza zakresem

- Pełna przebudowa katalogu modeli, model zapasowy, aliasy `[1m]` i wybór okna 1M z betą.
- Kształt żądania kompakcji ze znacznikami `cache_control`, bloki systemu ze `scope`, `expectDrop`
  i księga cache — orkiestracja cache (styk 6.1, 6.2, 6.3).
- Format transkryptu, zapis granicy, `/resume`, `/fork`, `/rewind` i selektor tur dla częściowej
  kompakcji — orkiestracja sesji (styk 6.3, 4.3).
- Mechanizm `context_hint` (beta `context-hint-2026-04-09`, odrzucenie 422/424) — w pierwowzorze
  za flagą domyślnie wyłączoną; Code CLI realizuje czyszczenie czasowe według 4.6.
- Pamięć zespołowa i konta (`memory-service`, `CLAUDE_MEMORY_STORES`), dobór trafnych wpisów
  `memdir_relevance` i wyszukiwanie `/danaco-nexus/danaco-projects/danaco-code/src/memory/search.ts`.
- Zmiana katalogu roboczego narzędzi po `setCwd` — A przeładowuje wyłącznie instrukcje.
