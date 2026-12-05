---
name: subprom-assist
description: "Okno boczne asystenta promptu Operatora: wierna redakcja treści Operatora w propozycję promptu zadaniowego, pytania asystenta, wersje propozycji oraz zatwierdzenie z wysyłką do kolejki albo od razu do agenta głównego. Używaj, gdy Operator mówi „zredaguj mi z tego prompt”, „popraw propozycję”, „zatwierdź i wyślij do kolejki”, „wyślij od razu do agenta”, „odrzuć propozycję”, oraz przy budowie okna bocznego i obsłudze jego przycisków."
license: "Plik LICENSE pluginu sub-assist"
metadata:
  tool: SubpromAssist
  plugin: sub-assist
  version: "1.1.0"
---
<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- https://github.com/DanacoOfficial | support@danaco-group.pl -->
<!-- -->
<!-- Module:           packages/engine/src/tools/native/plugins/sub-assist/tools/SubpromAssist/SKILL.md -->
<!-- Responsibility:   Documents SKILL.md. -->
<!-- Dependencies:     none -->
<!-- Author:           Danaco Official -->
<!-- Version:          1.1.0, 2026-12-05 -->
<!-- License:          see the LICENSE file or https://www.danaco-group.pl -->

# SubpromAssist — asystent promptu Operatora w oknie bocznym

## Do czego służy

`SubpromAssist` obsługuje okno boczne `subprom`: Operator podaje treść, którą chce skierować do agenta głównego, a asystent (osobny model o stałym limicie odpowiedzi) redaguje ją wiernie w propozycję promptu zadaniowego. Operator decyduje przyciskiem: zatwierdza z wysyłką, prosi o poprawkę, podaje własne brzmienie albo odrzuca. Wynik polecenia to opis propozycji: identyfikator `proposal-N`, stan, numer wersji, pozycje do potwierdzenia, dostępne przyciski i treść promptu. Każde polecenie wymaga roli Operatora.

## Kiedy używać, a kiedy innego narzędzia

| Zadanie Operatora | Narzędzie |
|---|---|
| zamiana luźnej albo podyktowanej treści w precyzyjny prompt dla agenta głównego | `SubpromAssist` `compose`, potem `approve` |
| wstawienie gotowej treści do kolejki bez redakcji | `PromptQuery` `add` |
| wiadomość do agenta głównego natychmiast, z opcjonalnym zatrzymaniem tury | `SubcorAssist` `tell` |
| nadzór nad procesem pracy agenta głównego: zakres, procedura, decyzje | `SubcorAssist` |
| ocena wyniku tury: dowody, testy, raport końcowy | `SubverAssist` |

Agent główny nie wywołuje żadnego z tych poleceń; treść od Operatora dociera do niego jako wiadomość Operatora.

## Polecenia i parametry

Polecenie wybiera parametr `action` (domyślnie `status`). Parametr `proposal_id` (`proposal-N`) pominięty oznacza jedyną propozycję otwartą (w redakcji, czekającą na Operatora, gotową albo z błędem); `question_id` (`question-N`) pominięty oznacza jedyne pytanie bez odpowiedzi. Wspólny parametr `max_chars` (integer ≥ 0, domyślnie 1000) ustawia limit znaków wyniku.

| Polecenie | Przycisk okna | Parametry wymagane | Parametry opcjonalne | Skutek |
|---|---|---|---|---|
| `status` | — | — | — | stan okna, model asystenta, liczniki propozycji, pytania bez odpowiedzi |
| `open` | — | — | — | otwiera okno; wynik jak `status` |
| `close` | — | — | — | zamyka okno; stan i propozycje pozostają |
| `compose` | wysłanie treści | `content` | — | tworzy propozycję i uruchamia redakcję |
| `revise` | „Popraw”, „Ponów redakcję” | — | `proposal_id`, `remarks` | nowa wersja według uwag; `remarks` wymagany dla propozycji gotowej, opcjonalny po błędzie redakcji |
| `edit` | „Zmień” | `content` | `proposal_id`, `handoff` | własne brzmienie Operatora jako nowa wersja |
| `approve` | „Zatwierdź” | `target` | `proposal_id`, `position` | zatwierdza i wysyła jedną czynnością |
| `reject` | „Odrzuć” | — | `proposal_id`, `reason` | zamyka propozycję bez wysyłki |
| `answer` | „Odpowiedz” | `answer` | `question_id` | odpowiedź na pytanie asystenta; po ostatniej odpowiedzi redakcja wznawia się sama |
| `list` | — | — | `scope` | wiersz na propozycję |
| `show` | — | — | `proposal_id`, `version` | opis propozycji z treścią wskazanej wersji |
| `events` | — | — | `after` | zdarzenia okna od wskazanego numeru |

| Parametr | Typ | Opis i wartość domyślna |
|---|---|---|
| `content` | string, od 1 znaku | Treść Operatora: materiał do redakcji (`compose`) albo nowe brzmienie propozycji (`edit`); najwyżej 100000 znaków (limit Operatora). |
| `proposal_id` | string `proposal-N` | Propozycja. Domyślnie jedyna propozycja otwarta. |
| `remarks` | string, od 1 znaku | Uwagi Operatora do propozycji. |
| `handoff` | boolean | `true` oddaje nową wersję asystentowi do ponownej redakcji. Domyślnie `false`. |
| `target` | `queue`, `main` | Cel wysyłki: `queue` dodaje pozycję kolejki `PromptQuery` (agent dostanie ją po zakończonej turze); `main` wysyła od razu do agenta głównego. |
| `position` | integer ≥ 1 | Miejsce w kolejce, wyłącznie z `target: "queue"`. Domyślnie koniec kolejki. |
| `reason` | string | Powód odrzucenia. Domyślnie brak. |
| `question_id` | string `question-N` | Pytanie. Domyślnie jedyne pytanie bez odpowiedzi. |
| `answer` | string, od 1 znaku | Odpowiedź Operatora. |
| `scope` | `all`, `open`, `closed` | Zakres wykazu: wszystkie, otwarte albo wysłane i odrzucone. Domyślnie `all`. |
| `version` | integer ≥ 1 | Numer wersji do pokazania. Domyślnie ostatnia. |
| `after` | integer ≥ 0 | Numer ostatniego znanego zdarzenia. Domyślnie 0. |

Stany propozycji i dostępne czynności:

| Stan w wyniku | Znaczenie | Dostępne polecenia |
|---|---|---|
| w redakcji | trwa tura asystenta | brak; polecenia zmieniające zwracają `ERR proposal_busy` |
| czeka na Operatora | asystent zadał pytania | `answer`, `edit`, `reject` |
| gotowa do decyzji | propozycja czeka na decyzję | `approve`, `revise`, `edit`, `reject` |
| błąd redakcji | tura nie powiodła się; treść Operatora zachowana | `revise` (ponowienie), `edit`, `reject` |
| wysłana, odrzucona | stan końcowy | `show`, `list` |

## Przykłady

Wyniki pochodzą z rzeczywistego przebiegu narzędzia w roli Operatora; odpowiedzi asystenta dostarczył model podstawiony w próbie.

Treść do redakcji; asystent zadaje pytanie:

```json
{ "action": "compose", "content": "niech poprawi ten test w kronie i nie rusza schedulera" }
```

```text
proposal-1 [czeka na Operatora]
pytania asystenta:
question-1: Który plik testu masz na myśli?
  1) native/cron/tests/schedule.test.ts
  2) native/cron/tests/cli.test.ts
przyciski: Odpowiedz | Zmień | Odrzuć
```

Odpowiedź wznawia redakcję:

```json
{ "action": "answer", "answer": "schedule.test.ts" }
```

```text
proposal-1 [gotowa do decyzji] wersja 1 z 1 (asystent)
do potwierdzenia:
- „w kronie” → program cron: zapis fonetyczny
przyciski: Zatwierdź → do kolejki | Zatwierdź → od razu do agenta głównego | Popraw | Zmień | Odrzuć
---
Popraw test harmonogramu w pliku native/cron/tests/schedule.test.ts. Nie zmieniaj pliku native/cron/scheduler.ts.
```

Poprawka według uwag:

```json
{ "action": "revise", "remarks": "dopisz, że ma pokazać wynik testów" }
```

```text
proposal-1 [gotowa do decyzji] wersja 2 z 2 (asystent)
przyciski: Zatwierdź → do kolejki | Zatwierdź → od razu do agenta głównego | Popraw | Zmień | Odrzuć
---
Popraw test harmonogramu w pliku native/cron/tests/schedule.test.ts. Nie zmieniaj pliku native/cron/scheduler.ts. Na końcu pokaż wynik testów.
```

Zatwierdzenie z wysyłką na początek kolejki:

```json
{ "action": "approve", "target": "queue", "position": 1 }
```

```text
proposal-1 [wysłana] wersja 2 z 2 (asystent)
wysłano do kolejki: prompt-1 nr 1 (wersja 2)
---
Popraw test harmonogramu w pliku native/cron/tests/schedule.test.ts. Nie zmieniaj pliku native/cron/scheduler.ts. Na końcu pokaż wynik testów.
```

Stan okna:

```json
{ "action": "status" }
```

```text
okno: otwarte; model: claude-haiku-5-5
propozycje: w redakcji 0, czeka na Operatora 1, gotowe 0, wysłane 0, odrzucone 0, błędy 0
pytania bez odpowiedzi:
proposal-1 question-1: Który plik testu masz na myśli?
  1) native/cron/tests/schedule.test.ts
  2) native/cron/tests/cli.test.ts
```

To samo polecenie wywołane przez agenta głównego:

```text
ERR operator_required: Polecenie status wymaga roli Operatora. Asystenci boczni obsługują wyłącznie Operatora; agent nie steruje nimi, nie zmienia ich trybu i nie czyta ich stanu.
```

## Obsługa przez Operatora

Polecenie konsolowe w terminalu Operatora (katalog `native/`; okno `subprom` jest domyślne):

```bash
bun sub-assist/cli.ts compose "niech poprawi ten test w kronie i nie rusza schedulera"
bun sub-assist/cli.ts answer "schedule.test.ts"
bun sub-assist/cli.ts revise "dopisz, że ma pokazać wynik testów"
bun sub-assist/cli.ts edit "Popraw test harmonogramu." --handoff
bun sub-assist/cli.ts approve queue --position 1
bun sub-assist/cli.ts approve main
bun sub-assist/cli.ts reject "nieaktualne"
```

Opcje: `--session KATALOG`, `--proposal proposal-N`, `--question question-N`, `--position N`, `--version N`, `--after N`, `--handoff`, `--queue-command POLECENIE` (własny skrypt kolejki zamiast kolejki sesji; bez opcji `approve queue` dodaje pozycję do kolejki sesji); argument `-` czyta treść ze standardowego wejścia. Kody wyjścia: 0 sukces, 1 błąd polecenia, 2 błędne użycie albo brak terminala.

Zmienne Operatora `DANACO_TOOLS_SUB_ASSIST_<NAZWA>`: `CONTENT_MAX` (100000 znaków treści), `PROPOSALS_MAX` (500 propozycji w sesji), `MAIN_CONTEXT_CHARS` (240000), `SIDE_CHARS` (120000), `TOOL_ROUNDS` (8 rund sprawdzeń w turze), `TURN_TIME_S` (300), `LIST_LIMIT` (50), `CLI_QUEUE_COMMAND` (polecenie kolejki dla konsoli). Model asystenta i limit jego odpowiedzi są stałe: nie zmienia ich żaden parametr ani zmienna.

Pliki okna: `$DANACO_SESSION/native/sub-assist/subprom/` — `state.json`, `events.jsonl`, `proposals/proposal-N.vK.md` (pełna treść wersji), `sent/proposal-N.txt` (treść wysłana). Stan przetrwa restart; propozycja przerwana zakończeniem procesu przechodzi w stan błędu i daje się ponowić poleceniem `revise`.

## Zasady działania

- Wywołanie działa w tle: potwierdzenie `work-N` wraca natychmiast, wynik przychodzi zdarzeniem `result`. Pytanie asystenta kończy zadanie; odpowiedź Operatora jest osobnym wywołaniem i nic na nią nie czeka.
- Do kontekstu trafia najwyżej 1000 znaków wyniku (`max_chars`); pełny wynik leży w `$DANACO_SESSION/native/results/work-N.txt`.
- Każde polecenie wymaga roli Operatora, którą nadaje wyłącznie Code CLI czynności Operatora w oknie albo konsoli. Zdarzenia tych zadań należą do okna i nie trafiają do kontekstu agenta głównego.
- Prompt dociera do agenta głównego wyłącznie poleceniem `approve`: jako pozycja kolejki wydawana po turze albo natychmiast jako wiadomość Operatora. Agent główny widzi tylko tę zatwierdzoną treść, dosłownie.
- Asystent ma narzędzia wyłącznie do odczytu i wyszukiwania; nie edytuje plików, nie uruchamia poleceń ani podagentów.
- Katalog stanu `$DANACO_SESSION/native/sub-assist` przechowuje stan asystenta. Narzędzie nie zmienia plików projektu, więc nie ma podglądu ani `Undo`; wersje propozycji są zachowywane.

## Pułapki i typowe błędy

- `ERR operator_required` — wywołanie agenta głównego; nie ponawiaj i nie szukaj obejścia przez pliki stanu ani terminal.
- `ERR not_ready: Propozycja proposal-1 nie jest gotowa do zatwierdzenia.` — najpierw `answer` albo zakończenie redakcji.
- `ERR invalid_argument: Polecenie revise dla propozycji gotowej wymaga parametru remarks.`
- `ERR invalid_argument: Parametr position dotyczy wyłącznie wysyłki do kolejki.`
- `ERR invalid_argument: Nie ma propozycji otwartej. Wykaz zwraca polecenie list.` oraz niejednoznaczne wskazanie przy kilku otwartych — podaj `proposal_id`; dotyczy także `show` propozycji wysłanej albo odrzuconej.
- `ERR not_found` (nieznana propozycja, wersja, pytanie), `ERR invalid_state`, `ERR proposal_busy` (trwa redakcja albo wysyłka).
- `ERR queue_missing`, `ERR queue_failed`, `ERR main_agent_missing` — cel wysyłki niedostępny; propozycja pozostaje gotowa do decyzji.
- Błędy modelu asystenta mają kody z przedrostkiem `assistant_` (`assistant_unavailable`, `assistant_limit`, `assistant_format`, `assistant_tool_rounds`, `assistant_stopped`); propozycja przechodzi w stan błędu z zachowaną treścią.

## Narzędzia powiązane

- `PromptQuery` — kolejka wiadomości Operatora; `approve` z celem `queue` dodaje do niej pozycję, wydawaną agentowi po zakończonej turze.
- `SubcorAssist` — koordynator: nadzoruje proces pracy agenta głównego; jego `tell` wysyła treść Operatora bez redakcji.
- `SubverAssist` — weryfikator: ocenia wynik tury agenta głównego; nie redaguje promptów.

<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- Support: support@danaco-group.pl -->
