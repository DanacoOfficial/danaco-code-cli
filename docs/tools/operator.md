<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- https://github.com/DanacoOfficial | support@danaco-group.pl -->
<!-- -->
<!-- Module:           docs/tools/operator.md -->
<!-- Responsibility:   Documents operator.md. -->
<!-- Dependencies:     none -->
<!-- Author:           Danaco Official -->
<!-- Version:          1.1.0, 2026-12-05 -->
<!-- License:          see the LICENSE file or https://www.danaco-group.pl -->

<!--
Dokument:         Funkcje Operatora w Danaco Code CLI
Odpowiedzialność: Dokument opisuje moduł Operatora, polecenia Operatora oraz kontrakt okien w protokole usługi.
Zależności:       Moduły src/operator, src/commands/builtin/operator.ts oraz src/service/operator.ts.
Autor:            Danaco Official — Danaco Agent
Wersja:           1.1.0
Licencja:         własnościowa (© Danaco Holding Group Sp. z o.o.)
-->

# Funkcje Operatora w Danaco Code CLI

Dokument opisuje moduł `src/operator`, polecenia Operatora w `src/commands/builtin/operator.ts` oraz kontrakt okien w protokole usługi (`src/service/operator.ts`).

## 1. Rola Operatora

Rolę Operatora rdzenia narzędzi natywnych (`native.operator`, `native.assistants.submit`) nadaje wyłącznie kod wejścia Code CLI. Funkcja `attestOperatorChannel(kanał)` z `src/operator/signals.ts` zwraca obiekt atestacji zapisany w zbiorze procesu; `OperatorSession.call` i `OperatorSession.assistant` odrzucają każdy inny obiekt wyjątkiem `OPERATOR_REQUIRED`. Obiekt odtworzony z tekstu albo JSON nie należy do zbioru, więc treść wiadomości ani wejście narzędzia nie dają roli.

| Kanał | Miejsce atestacji | Wejście |
|---|---|---|
| `terminal` | `src/cli.ts`, `operatorHost(…, "terminal")` | wiersz polecenia `/…` wpisany w terminalu |
| `service-control` | `src/service/start.ts`, `operatorHost(…, "service-control")` | żądanie sterujące `operator_*` klienta oraz polecenie `/…` w wierszu wejścia `user` bez pól `isSynthetic`, `origin` i z `parent_tool_use_id: null` |

`OperatorSession.call` przyjmuje wyłącznie narzędzia z wykazu `OPERATOR_TOOLS`: `PromptQuery`, `SessionAttach`, `SessionRewind`, `SessionCheckpoint`, `SessionWorkspace`, `MediaVoice`, `AgentDebug`. Narzędzia `SubpromAssist`, `SubcorAssist`, `SubverAssist` wywołuje `OperatorSession.assistant` przez bramkę okien `native.assistants`.

## 2. Polecenia Operatora

Każde polecenie zwraca efekt `{ kind: "operatorTool", tool, input, window? }`; host wykonuje go wywołaniem z rolą Operatora i wypisuje potwierdzenie `work-N`. Wynik nadchodzi zdarzeniem.

| Polecenie | Narzędzie | Przykład |
|---|---|---|
| `/queue` | `PromptQuery` | `/queue add Uruchom testy`, `/queue move prompt-2 1`, `/queue pause` |
| `/subprom` | `SubpromAssist` | `/subprom open`, `/subprom compose niech poprawi test`, `/subprom approve queue` |
| `/subcor` | `SubcorAssist` | `/subcor mode on_demand consent`, `/subcor trigger periodic 15` |
| `/subver` | `SubverAssist` | `/subver trigger turn_end`, `/subver assess Czy testy przeszły?` |
| `/checkpoint` | `SessionCheckpoint` | `/checkpoint create przed zmianą`, `/checkpoint restore point-3 plan-1` |
| `/retry` | `SessionRewind` (`retry`) | `/retry zrób to bez nowej zależności`, `/retry run plan-7` |
| `/rewind-change` | `SessionRewind` (`change`) | `/rewind-change 3 nowa treść polecenia`, `/rewind-change run plan-9` |
| `/workspace` | `SessionWorkspace` | `/workspace add /repo/drugi drugi write` |
| `/attach` | `SessionAttach` | `/attach add /tmp/a.png /tmp/b.pdf` |
| `/voice` | `MediaVoice` | `/voice speak Dzień dobry`, `/voice stop` |
| `/debug` | `AgentDebug` | `/debug start /repo znajdź przyczynę błędu` |

Parametry są pozycyjne; ostatni parametr tekstowy przyjmuje resztę wiersza. Brak parametru wymaganego zgłasza narzędzie.

## 3. Kontrakt okien w protokole usługi

Żądania sterujące klienta (`control_request`, pole `request.subtype`):

| `subtype` | Pola | Odpowiedź |
|---|---|---|
| `operator_contract` | brak | `windows` (okno, narzędzie, tytuł, rodzaj), `switches` (wartości przełączników `mode`, `autonomy`, `trigger`, zakres `every_min`), `tools`, `requests`, `event_row` |
| `operator_tool` | `tool`, `input` | `receipt` (potwierdzenie `work-N` albo odmowa) |
| `operator_assistant` | `window` (`subprom`, `subcor`, `subver`), `input` | `receipt` |
| `operator_attach` | `action`: `drop` (`paths`, `note`), `paste` (`name`, `content_base64`, `note`), `upload` (`uploads[]` z polami `upload`, `name`, `size`; `note`), `remove` (`attachment_ids`, `plan_id`) | `receipt` |
| `operator_upload_chunk` | `upload`, `data_base64`, `last` | bez treści |
| `operator_voice_frame` | `stream`, `frame` (`audio` z polami `seq`, `rate`, `data`; `end`; `interrupt`) | `delivered` |

Wiersz zdarzenia wysyłany do klienta: `{ "type": "system", "subtype": "operator_event", "channel": …, "event": …, "uuid": …, "session_id": … }`.

| `channel` | `event` |
|---|---|
| `assistant` | `WindowEvent` okna bocznego: `seq`, `at`, `window`, `type`, `subject_id`, `work_id`, `data` |
| `attach` | `AttachEvent`: `progress`, `stored`, `duplicate`, `rejected`, `done` |
| `voice` | `VoiceEvent`: `state`, `transcript`, `reply`, `audio`, `interrupted`, `error` |

## 4. Kontrakt z pętlą agenta

Sesja Operatora (`operatorSessions.for(katalogSesji)`, `src/operator/session.ts`) przyjmuje sygnały pętli agenta głównego we wspólnym typie `LoopSignal` (`turn_start`, `operator_message`, `tool_call`, `tool_result`, `agent_text`, `delivery`, `turn_end`). Źródło sygnałów podłącza `session.listen(źródło)`; źródłem jest obiekt z metodą `onAny(odbiorca)`.

| Sygnał | Skutek w sesji Operatora |
|---|---|
| `turn_start`, `operator_message`, `agent_text` | zdarzenie `MainEvent` tego samego rodzaju w strumieniu asystentów nadzorujących (`sub_assist_main_stream`) |
| `tool_call` | zdarzenie `tool_call` z polami `tool`, `call_id`, `input`, `command` (pole `action` wejścia), `side_effects` (z `connect({ sideEffects })`) i `paths` (pola `file_path`, `path`, `notebook_path`, `paths` wejścia) |
| `tool_result`, `delivery` | zdarzenie `tool_result` z treścią wyniku |
| `turn_end` | zdarzenie `turn_end` z raportem; przy `end: "completed"` raport jest odpowiedzią dla `media_voice_agent` |

Punkt automatyczny `SessionCheckpoint` (opcja `turnSignal`), wydanie pozycji kolejki (`native.promptRelease.turnEnded`) i interfejs `conversation` narzędzia `SessionRewind` podłącza połączenie obszaru `loop`. Sesja Operatora zgłasza zmianę kolejki poleceniem Operatora odbiorcom `session.onQueueChange(odbiorca)`; argument `idle` oznacza brak trwającej tury. Kolejka wydaje jedną pozycję po każdej turze zakończonej raportem końcowym modelu, także gdy zadania agenta działają w tle; zmiana kolejki przy bezczynnym modelu wydaje pozycję w ramach ostatniej tury zakończonej raportem, o ile ta tura jeszcze niczego nie wydała.

Połączenia podawane wywołaniem `session.connect({ … })`:

| Pole | Znaczenie | Interfejsy udostępniane po podłączeniu |
|---|---|---|
| `loop` (`LoopPort`) | `message(text, origin)`: w trakcie tury wstrzyknięcie, między turami nowa tura; `stopTurn(reason)`; `context()`: rozmowa po kompakcji, katalog roboczy, zadania, instrukcje projektu | `sub_assist_main_stream`, `sub_assist_main_control`, `sub_assist_main_context`, `media_voice_agent` |
| `model` (`ModelPort`) | `stream(params, signal)` klienta bramy sesji, `sessionModel()`, `maxTokens()` | `sub_assist_model`, `media_model` |
| `native` | funkcja zwracająca narzędzia natywne sesji | wywołania z rolą Operatora |
| `voiceClient` | klient okienkowy przyjmuje strumień głosu | `media_voice_client` |
| `sideEffects` | skutki uboczne narzędzia według rejestru Code CLI | pole `side_effects` zdarzeń |

Interfejsy `sub_assist_window`, `attach_source` i `attach_window` są udostępniane zawsze. Zatrzymanie zadań w tle agenta głównego (`MainControl.stopBackground`) wykonuje sesja Operatora na wykonawcy narzędzi natywnych; zadania Operatora i okien asystentów pozostają.

Klient modelu asystentów (`assistantModel`, `src/operator/models.ts`) wysyła żądanie przez `ModelPort.stream` z modelem i limitem tokenów z żądania asystenta; żądanie o modelu albo limicie spoza profili asystentów kończy się `ModelFailure` (`model_mismatch`, `token_limit`). Asystenci nie korzystają z prymitywu podagenta. Odczyt obrazu modelem sesji (`sessionModel`) wysyła blok `image` w base64; rodzaj `audio` jest odrzucany, bo typy żądania bramy Code CLI nie mają bloku dźwięku.

Sześć plików sterujących asystentów jest importowanych jako tekst w `src/operator/assistant-files.ts` (`ASSISTANT_FILES`); `unpackAssistantFiles(katalog)` zapisuje je w układzie profili.

Zdarzenia zadań Operatora z kanału doręczeń sesja narzędzi przekazuje wywołaniem `operatorSessions.get(katalogSesji)?.operatorEvent(event)`; wynik `SessionAttach add` wraca wtedy do agenta jako zdarzenie `operator` z treścią „Operator załączył plik”.

Blokadę końca tury agenta debugowania w pętli Code CLI daje `runLockedLoop(options, lock)` (`src/operator/debug-lock.ts`).

## 5. Testy

`bun test tests/operator tests/service/operator.test.ts` — 24 testy w 5 plikach: `tests/operator/session.test.ts`, `assistants.test.ts`, `commands.test.ts`, `debug-lock.test.ts` oraz `tests/service/operator.test.ts`; symulowana sesja i zaślepki pętli oraz modelu w `tests/operator/support.ts`.

<!--
(c) 2026 Danaco Official [Danaco Holding Group Sp. z o.o.]. Wszelkie prawa zastrzeżone.
Oprogramowanie własnościowe i poufne. Wsparcie: support@danaco-group.pl
Danaco Code 1.1.0 — koniec pliku.
-->

<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- Support: support@danaco-group.pl -->
