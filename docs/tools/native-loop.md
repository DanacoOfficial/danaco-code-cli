<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- https://github.com/DanacoOfficial | support@danaco-group.pl -->
<!-- -->
<!-- Module:           docs/tools/native-loop.md -->
<!-- Responsibility:   Documents native-loop.md. -->
<!-- Dependencies:     none -->
<!-- Author:           Danaco Official -->
<!-- Version:          1.1.0 -->
<!-- License:          see the LICENSE file or https://www.danaco-group.pl -->

<!--
Dokument:         Pętla agenta i doręczanie zdarzeń narzędzi wbudowanych w Danaco Code CLI
Odpowiedzialność: Dokument opisuje prowadzenie tur rozmowy przy narzędziach wykonywanych w tle: przyjęcie wywołania, wejście zdarzeń do rozmowy, sygnały pętli, zamknięcie i wznowienie sesji.
Zależności:       Moduły src/engine, src/tools oraz src/session.
Autor:            Danaco Official — Danaco Agent
Wersja:           1.1.0
Licencja:         własnościowa (© Danaco Holding Group Sp. z o.o.)
-->

# Pętla agenta i doręczanie zdarzeń narzędzi wbudowanych w Danaco Code CLI

Dokument opisuje, jak Danaco Code CLI (repozytorium produktu) prowadzi tury rozmowy przy narzędziach wykonywanych w tle: przyjęcie wywołania, wejście zdarzeń do rozmowy, rozpoczęcie tury zdarzeniem, sygnały pętli, zamknięcie i wznowienie sesji. Ścieżki bez przedrostka odnoszą się do katalogu głównego repozytorium. Liczby pochodzą z uruchomień testów i kontroli typów.

## 1. Moduły

| Moduł | Zawartość |
|---|---|
| `src/engine/loop.ts` | `runLoop`: żądanie do modelu, wykonanie wywołań, wstrzyknięcie zdarzeń przed każdym żądaniem (`injectDeliveries`), kompakcja |
| `src/engine/deliveries.ts` | `DeliveryInbox`: kolejka zdarzeń doręczenia, łączenie w jedną wiadomość, limity, wybudzenie |
| `src/engine/turns.ts` | `TurnDriver`: tura z wiadomości Operatora (`send`), tura ze zdarzeń (`resume`), tury do wyczerpania zadań w tle (`settle`), port wybudzeń `wake`, wykaz tur, przerwanie, odcięcie końca rozmowy |
| `src/engine/signals.ts` | `LoopSignals` i `loopSignals(identyfikator sesji)`: typowane sygnały pętli |
| `src/engine/native-link.ts` | `createNativeLink`: otwarcie narzędzi sesji, kanał doręczeń do skrzynki, liczba zadań w tle, kompakcja, koniec tury i wydanie kolejki Operatora, zamknięcie |
| `src/engine/operator-link.ts` | `connectOperator`: sesja Operatora (`src/operator/session.ts`) dostaje sygnały pętli, wejście wiadomości (`LoopPort`), model sesji (`ModelPort`) i wydanie kolejki poza końcem tury |
| `src/engine/conversation.ts` | sterowanie rozmową dla `SessionRewind` (interfejs `conversation`) |
| `src/engine/agent-session.ts` | złożenie: `Engine.send`, `resume`, `settle`, `wake`, `signals`, `turns`, `close` |
| `src/tools/bindings/loop.ts` | opcja `turnSignal` i interfejs `conversation` dla `createNative` |
| `src/tools/native-adapter/session.ts` | sesja narzędzi; zdarzenie trafia do odbiorców (`subscribe`), a bez odbiorcy do kolejki `drain()` |
| `src/launcher/boot.ts` | `BootedSession.shutdown(powód)`: zamknięcie z oczekiwaniem na rozliczenie narzędzi |
| `src/service/runner.ts` | tryb usługi: tura ze zdarzeń w kolejce tur, dokończenie po końcu wejścia, `engine.close` |

## 2. Wywołanie narzędzia i koniec tury

1. Wywołanie narzędzia wbudowanego przechodzi przez `Executor.submit` rdzenia. Wynikiem narzędzia dla modelu jest potwierdzenie `work-N` (albo odrzucenie `ERR …`), zwracane bez oczekiwania na pracę. Test: tura z poleceniem działającym do zwolnienia przez test kończy się w czasie poniżej 2 s, a zadanie ma wtedy stan `running`.
2. Pętla nie ma kroku oczekiwania na zadanie. Tura kończy się odpowiedzią modelu bez wywołań narzędzi także wtedy, gdy zadania w tle działają. Sygnał `turn_end` niesie raport końcowy i liczbę zadań w tle (`background`).
3. Narzędzie wbudowane nie daje modelowi drogi wstrzymania: polecenia czekające (`sleep`, pętle o dużej liczbie obrotów) rdzeń odrzuca błędem `ERR waiting_command`, a `Work` i `Monitor` zwracają stan bez oczekiwania.

Narzędzia równoległej przebudowy Code CLI, które wykonują się w turze i wstrzymują model do końca pracy (zgłoszenie, bez zmian w kodzie): `Agent` z `run_in_background: false`, `Workflow` (także z `background: true`), `WaitForMcpServers`, `Skill` oraz narzędzia serwerów MCP `mcp__…`. Ich wynik wraca jako wynik narzędzia z limitem `DANACO_CODE_CLI_ENGINE_TOOL_RESULT_MAX_CHARS` (100 000 znaków), a nie 1000 znaków z plikiem pełnego wyniku.

## 3. Wejście zdarzeń do rozmowy

Zdarzenia `result`, `timer`, `status`, `notice`, `operator` i `definition` kanału doręczeń trafiają do `DeliveryInbox`. Zdarzenia zadań Operatora i okien asystentów nie wchodzą do skrzynki (rozdział w `openSession`).

| Sytuacja | Działanie |
|---|---|
| Tura trwa | przed najbliższym żądaniem do modelu `TurnDriver.step()` pobiera zdarzenia, a `injectDeliveries` dopisuje je jednym blokiem tekstu na końcu ostatniej wiadomości użytkownika (po wynikach narzędzi) |
| Tura zakończona | zdarzenie zaczyna kolejną turę: nowa wiadomość użytkownika na końcu rozmowy, hook `UserPromptSubmit`, pętla, hook `Stop` |
| Wiadomość Operatora z kolejki (`operator`) | zaczyna turę Operatora z kolejnym numerem; treść przechodzi przez hook jak wiadomość wpisana, bez znacznika powiadomienia |
| Samo zdarzenie `definition` | nie zaczyna tury; wchodzi do rozmowy z najbliższą wiadomością |
| Hook zablokował powiadomienie | zdarzenia wracają do skrzynki, wybudzanie jest wstrzymane do następnej wiadomości Operatora |

Postać wiadomości ze zdarzeń narzędzi:

```
<task-notification>
work-2 Bash: działa 1 min; wynik zostanie doręczony samoczynnie, stan co 1 min.

work-3 Stat [done, 4 ms]
…
[w kolejce pozostało 2 zdarzeń; wejdą do rozmowy w następnym kroku]
</task-notification>
```

Znacznik `<task-notification>` jest tym samym, po którym hooki Code CLI (`src/hooks/danaco/work-mode/session-role.ts`, `control-base.ts`, `session/session-hook/title.ts`) rozpoznają treść służbową, więc tura ze zdarzeń nie jest liczona jako wiadomość człowieka. Kolejność zdarzeń w bloku jest kolejnością doręczenia.

Limity (zmienne `DANACO_ENGINE_…`, odczyt w `src/engine/keys.ts`):

| Zmienna | Domyślnie | Działanie |
|---|---|---|
| `DANACO_CODE_CLI_ENGINE_DELIVERY_BATCH_EVENTS` | 40 | największa liczba zdarzeń w jednej wiadomości; reszta czeka na następny krok |
| `DANACO_CODE_CLI_ENGINE_DELIVERY_BATCH_CHARS` | 60000 | budżet znaków jednej wiadomości; pojedyncze zdarzenie ponad budżet jest ucinane z wierszem `[pominięto N zn.; pełna treść: <ścieżka>]`; wiadomość Operatora nie jest ucinana |
| `DANACO_CODE_CLI_ENGINE_DELIVERY_QUEUE_EVENTS` | 400 | długość kolejki; przy przepełnieniu usuwane są najstarsze `status`, potem `timer`, potem pozostałe zdarzenia narzędzi, nigdy wiadomość Operatora; liczba usuniętych trafia do następnej wiadomości |
| `DANACO_CODE_CLI_ENGINE_DELIVERY_WAKE_DELAY_MS` | 200 | zwłoka wybudzenia; zdarzenia bliskie w czasie dają jedną turę |

Nowszy `status` tego samego zadania zastępuje starszy w kolejce. Limit 1000 znaków wyniku, wyciszenie doręczenia (`all`, `error`, `none`, `silent`) i plik pełnego wyniku w `<katalog sesji>/native/` realizuje rdzeń; Code CLI nie zmienia treści zdarzeń. Próg i okres timera długich zadań to `DANACO_CODE_CLI_TOOLS_CORE_WORK_TIMER_THRESHOLD_MS` i `DANACO_CODE_CLI_TOOLS_CORE_WORK_TIMER_INTERVAL_MS` (60 000 ms).

## 4. Kto prowadzi tury ze zdarzeń

Mechanizm jest jeden: port `Engine.wake` i metody `Engine.resume` oraz `Engine.settle`.

| Host | Działanie |
|---|---|
| Terminal (`src/cli.ts`), tryb wydruku i interaktywny | `Engine.send(tekst, zdarzenia, sygnał)` prowadzi turę Operatora, a po niej tury ze zdarzeń, dopóki działają zadania agenta w tle albo zdarzenia czekają; przerwanie sygnałem kończy oczekiwanie i zostawia zadania w tle |
| Tryb usługi (`src/service/runner.ts`) | `send(…, { follow: false })` kończy się po jednej turze; `wake.subscribe` i kontrola po każdej turze ustawiają w kolejce turę ze zdarzeń (`resume`), z własnym wierszem `result`; po końcu wejścia sesja trwa do rozliczenia zadań w tle (`wake.next`) |

Tryb usługi zapisuje każde zdarzenie kontekstu agenta wierszem `system` / `tool_delivery` (`src/service/tool-events.ts`) w chwili doręczenia, także między turami; źródłem jest `Engine.onDelivery`.

Oczekiwanie odbywa się po stronie hosta między turami; model w tym czasie nie ma otwartego żądania. Zadania Operatora, okna asystentów, procesy usługowe i zadania odroczone nie przedłużają sesji.

Narzędzie `ScheduleWakeup` równoległej przebudowy ma wykonawcę na tym samym mechanizmie (`nativeWakeupResolver` w `src/tools/schedule/native-wakeup.ts`, agent `agents`): wybudzenie czasowe jest jednorazowym przypomnieniem harmonogramu natywnego, które nadchodzi zdarzeniem kanału doręczeń i zaczyna turę przez skrzynkę. Rejestr (`src/tools/registry.ts`, funkcja `remainingToolDefinitions`) tworzy narzędzie wywołaniem `createScheduleWakeupTool()` bez argumentu, czyli z wykonawcą pamięciowym `InMemoryWakeupScheduler`, który zapisuje uchwyt i niczego nie wybudza; do podłączenia pozostaje przekazanie `nativeWakeupResolver()`.

## 5. Sygnały pętli

`loopSignals(identyfikator sesji)` zwraca `LoopSignals` sesji; `on(rodzaj, odbiorca)` i `onAny(odbiorca)` zwracają funkcję wypisania. Błąd odbiorcy nie przerywa tury. Sesja ma je także w `Engine.signals`.

| Sygnał | Pola poza `turn` i `at` |
|---|---|
| `turn_start` | `origin` (`operator`, `delivery`), `text` |
| `operator_message` | `text` (wiadomość wpisana albo wydana z kolejki) |
| `tool_call` | `call` (`id`, `name`, `input`) |
| `tool_result` | `call`, `outcome` (`content`, `isError`) |
| `agent_text` | `text`, `final` (odpowiedź bez wywołań narzędzi) |
| `delivery` | `text`, `events` (zdarzenia narzędzi, które weszły do rozmowy) |
| `turn_end` | `origin`, `end` (`completed`, `max_turns`, `aborted`), `report`, `steps`, `background` |

`turn` jest numerem wiadomości Operatora w rozmowie, od 1; tura ze zdarzeń narzędzi nosi numer tury, którą kontynuuje.

Po każdej turze: hook `Stop`, sygnał `turn_end` (opcja `turnSignal` zleca punkt `SessionCheckpoint` z rolą Operatora), `native.promptRelease.turnEnded({ turn_id, final_report })` przez `NativeLink.turnEnded`. Kolejka `PromptQuery` wydaje jedną pozycję po każdej turze zakończonej raportem końcowym modelu (`end` równe `completed`, pole `final` tury), niezależnie od zadań agenta działających w tle i od zdarzeń czekających w skrzynce; wydana pozycja zaczyna następną turę jako wiadomość Operatora.

| Reguła wydania | Działanie |
|---|---|
| Tura bez raportu | tura przerwana, zakończona limitem kroków albo błędem wysyła `final_report: false`; nic nie jest wydawane |
| Jedna pozycja na turę | `turn_id` tury jest stały; ponowny sygnał tej samej tury rdzeń kończy powodem `turn_used` |
| Pozycja wydana, która jeszcze czeka | gdy pozycja wydana wcześniej nie weszła jeszcze do rozmowy (zdarzenie `PromptQuery` / `release` w skrzynce albo odłożone za wynikiem zadania w tle, który oceniają hooki `PostToolUse`), tura wysyła `final_report: false`; następna pozycja wychodzi po turze, którą zaczęła pozycja czekająca |
| Kolejność sygnałów | wydania po końcu tury i po zmianie kolejki wykonują się po kolei, więc drugie widzi pozycję wydaną przez pierwsze: w skrzynce albo odłożoną w kolejce doręczeń do końca oceny hooków |

### Połączenie z sesją Operatora

`createEngine` podłącza sesję Operatora katalogu sesji wywołaniem `connectOperator`:

| Element | Działanie |
|---|---|
| `session.listen(sygnały)` | sesja Operatora dostaje każdy sygnał pętli; z nich powstaje strumień `sub_assist_main_stream` |
| `LoopPort.message(tekst, pochodzenie)` | `executor.operatorMessage` z identyfikatorem `<pochodzenie>-<n>`; zdarzenie `operator` wchodzi do trwającej tury przy najbliższym kroku, a między turami zaczyna turę Operatora |
| `LoopPort.stopTurn(powód)` | `TurnDriver.interrupt`: przerywa turę w toku i tury czekające |
| `LoopPort.context()` | rozmowa z historii sesji według ról (`operator`, `agent`, `tool`, `system` dla powiadomień i przypomnień), katalog roboczy, działające zadania agenta, instrukcje projektu |
| `ModelPort` | `stream` klienta bramy sesji, model sesji i limit tokenów |
| `sideEffects(narzędzie)` | skutki uboczne z rejestru narzędzi sesji |
| `session.onQueueChange(odbiorca)` | zmiana kolejki przy braku trwającej tury wywołuje `NativeLink.queueChanged()`: sygnał z `turn_id` ostatniej tury zakończonej raportem wydaje pozycję od razu, także gdy zadania agenta działają w tle; tura, która już wydała pozycję, nie wyda drugiej (`turn_used`), a pozycja wydana i czekająca w skrzynce wstrzymuje wydanie |

Zdarzenia zadań Operatora i okien asystentów sesja narzędzi przekazuje sesji Operatora (`operatorSessions.get(katalog sesji)?.operatorEvent(zdarzenie)` w `src/tools/native-adapter/session.ts`).

## 6. Zamknięcie, wznowienie, kompakcja, zapis

| Zdarzenie | Działanie |
|---|---|
| Zamknięcie sesji | `Engine.close(powód)` wywołuje `native.shutdown`: zatrzymuje zadania w tle, procesy usługowe i odliczanie zadań odroczonych. Tryb usługi czeka na wynik. `BootedSession.close()` rozpoczyna zamknięcie, a `BootedSession.shutdown()` czeka na rozliczenie |
| Wznowienie sesji | narzędzia sesji otwiera pierwsza tura; zadania utracone z poprzednim procesem rdzeń zgłasza zdarzeniem `result` ze stanem `lost`, które wchodzi do rozmowy w pierwszym kroku tej tury |
| Kompakcja | zdarzenia czekające w skrzynce pozostają i wchodzą do rozmowy po streszczeniu; `executor.compacted(redeliver)` zeruje stan załadowania definicji narzędzi, a definicje narzędzi wywołanych w wiadomościach zachowanych dosłownie wracają od razu zdarzeniem `definition` z powodem `compaction` (pozostałe trafiają do dziennika zdarzeniem `context.tools_dropped_at_compaction`); tury sprzed kompakcji nie dają się odciąć |
| Czyszczenie starych wyników | treść wyniku pracy `work-N` w bloku `<task-notification>` (nagłówek `work-N Narzędzie [stan, czas]`) czyści mikrokompakcja po powrocie z bezczynności tak jak blok `tool_result`: treść trafia do `<katalog sesji>/tool-results/<tool_use_id>.txt`, a w rozmowie zostaje odnośnik `<persisted-output>`; przy edycji serwera `clear_tool_uses_20250919` treść doręczeń czyści klient według progu, liczby zachowanych wywołań i minimalnej oszczędności edycji (`src/engine/delivered-results.ts`, `src/engine/context-management.ts`) |
| Hooki wyniku zadania w tle | zdarzenie `result` przed wejściem do skrzynki przechodzi przez `EngineHooks.delivered` (`PostToolUse` albo `PostToolUseFailure` z `tool_use_id` równym `work-N`); teksty zwrócone przez hooki wchodzą do rozmowy za wynikiem w znaczniku `<system-reminder>`; późniejsze zdarzenia czekają na zakończenie hooków, więc kolejność zostaje, a wynik w trakcie hooków liczy się jako zadanie w tle |
| Transkrypt | `transcript.jsonl` katalogu sesji: wpisy rozmowy (`user`, `assistant`, `system`) połączone polami `uuid` i `parentUuid` oraz wpisy metadanych (tytuł, model, tryb uprawnień, migawki historii plików); wpisy są dopisywane w trakcie tury, a numery i granice tur odtwarza odczyt łańcucha. Sesja zapisana w `history.json` (wersja 1 albo 2) dostaje transkrypt przy pierwszym wznowieniu |
| Dziennik żądań | tura ze zdarzeń zapisuje zużycie zdarzeniem `usage.settled` tak jak tura Operatora |
| Pamięć podręczna promptu | zdarzenia są dopisywane wyłącznie na końcu rozmowy, do wiadomości, która nie była jeszcze wysłana, albo jako nowa wiadomość |

Sterowanie rozmową (`conversation`): `turns()`, `stop(powód)` (przerywa turę w toku i czeka na jej koniec), `truncate(tura)` (odcięta część zostaje w transkrypcie poza łańcuchem, a wynikiem jest `uuid` dawnego liścia), `inject(wiadomość)` (wiadomość Operatora przez `executor.operatorMessage`), `restore(gałąź)` (liść wraca na wskazany wpis; gałęzie sesji sprzed transkryptu JSONL są czytane z `<katalog sesji>/branches`).

Polecenie `/rewind` bez argumentu wypisuje tury z punktami kontrolnymi, a `/rewind <tura> [both|conversation|code]` odcina rozmowę tą samą drogą (`TurnDriver.truncate`) i przywraca pliki narzędziem `SessionCheckpoint`; tura streszczona przez kompakcję nie daje się odciąć. `/fork` i `/branch` kopiują łańcuch rozmowy do nowej sesji (`/branch` przechodzi do niej), a `/resume <id albo tytuł>` przechodzi do wskazanej sesji.

## 7. Kontrole

| Kontrola | Plik |
|---|---|
| skrzynka: kolejność, łączenie, limity, przepełnienie, wybudzenie (13 testów) | `tests/engine/deliveries.test.ts` |
| tury na zaślepce modelu z prawdziwymi narzędziami: zadanie długie nie wstrzymuje tury, wynik bez wywołania, timer, tura po turze, kolejność i łączenie, limit, sygnały, kolejka Operatora (także przy zadaniu w tle), blokada hooka, hooki wyniku, przerwanie, zamknięcie, zadanie utracone (14 testów) | `tests/engine/turns.test.ts` |
| powiązanie z narzędziami natywnymi: `attach` po zamknięciu, zamknięcie sesji narzędzi wszystkich katalogów połączenia, wydanie kolejki po zmianie przy bezczynnym modelu w ramach ostatniej tury z raportem, pozycja czekająca w skrzynce, pozycja odłożona za wynikiem w ocenie hooków, wydania po kolei (6 testów) | `tests/engine/native-link.test.ts` |
| sesja złożona przez `createEngine` na zastępczym serwerze modelu: narzędzie w tle, tura ze zdarzenia, wykaz startowy, transkrypt, dziennik żądań, zamknięcie (1 test) | `tests/engine/session.test.ts` |
| sygnały (4 testy), sterowanie rozmową i połączenie `loop` (8 testów) | `tests/engine/signals.test.ts`, `conversation.test.ts` |
| tryb usługi: tura ze zdarzeń w bezczynności i po turze, zamknięcie narzędzi, wiersz `tool_delivery` (3 testy) | `tests/service/runner.test.ts` |
| połączenie z sesją Operatora: wiadomość między turami, wiadomość koordynatora, kontekst, role rozmowy, sygnały i kolejka (5 testów) | `tests/engine/operator-link.test.ts` |
| zamknięcie sesji terminala (1 test) | `tests/launcher/boot.test.ts` |

<!--
(c) 2026 Danaco Official [Danaco Holding Group Sp. z o.o.]. Wszelkie prawa zastrzeżone.
Oprogramowanie własnościowe i poufne. Wsparcie: support@danaco-group.pl
Danaco Code 1.1.0 — koniec pliku.
-->

<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- Support: support@danaco-group.pl -->
