---
name: subcor-assist
description: "Okno boczne asystenta koordynatora Operatora: nadzór nad procesem pracy agenta głównego (zakres, procedura, decyzje Operatora, kolejność kroków), rejestr ustaleń sesji z regułami, interwencje (zatrzymanie, cofnięcie, korekta, eskalacja), przełączniki trybu, samodzielności i sposobu uruchamiania ocen. Używaj, gdy Operator mówi „pilnuj, żeby nie wychodził poza zakres”, „zapisz to ustalenie”, „zatrzymaj agenta i każ mu wrócić do zadania”, „przełącz koordynatora na zgodę”, „pokaż interwencje”, „co obowiązuje w bieżącej sesji”."
license: "Plik LICENSE pluginu sub-assist"
metadata:
  tool: SubcorAssist
  plugin: sub-assist
  version: "1.1.0"
---
<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- https://github.com/DanacoOfficial | support@danaco-group.pl -->
<!-- -->
<!-- Module:           packages/engine/src/tools/native/plugins/sub-assist/tools/SubcorAssist/SKILL.md -->
<!-- Responsibility:   Documents SKILL.md. -->
<!-- Dependencies:     none -->
<!-- Author:           Danaco Official -->
<!-- Version:          1.1.0, 2026-12-05 -->
<!-- License:          see the LICENSE file or https://www.danaco-group.pl -->

# SubcorAssist — asystent koordynator Operatora: nadzór nad procesem

## Do czego służy

`SubcorAssist` obsługuje okno boczne `subcor`. Koordynator działa w imieniu Operatora: odbiera zdarzenia trwającej tury agenta głównego, porównuje je z rejestrem ustaleń sesji (zakres, zakazy, nakazy, procedura, decyzje, kryteria odbioru) i przy naruszeniu sam interweniuje: zatrzymuje turę, cofa zmianę, wysyła korektę albo eskaluje sprawę do Operatora. Polecenia służą Operatorowi do sterowania nadzorem: tryb, rejestr, oceny na żądanie, decyzje o interwencjach. Wynik to tekst stanu albo wiersze rejestru (`agreement-N`), ocen (`assessment-N`) i interwencji (`intervention-N`).

## Kiedy używać, a kiedy innego narzędzia

| Zadanie Operatora | Narzędzie |
|---|---|
| pilnowanie procesu: zakres zapisu, zakazane narzędzia, wymagana kolejność kroków, decyzje Operatora | `SubcorAssist` (rejestr `ledger_add`, tryb `mode`) |
| wiadomość do agenta głównego natychmiast, także w trakcie tury, opcjonalnie z zatrzymaniem | `SubcorAssist` `tell` |
| przegląd tego, co obowiązuje, i sprzeczności ustaleń | `SubcorAssist` `process`, `ledger` |
| ocena wyniku tury: dowody twierdzeń, testy, zgodność raportu końcowego | `SubverAssist` |
| redakcja treści Operatora w prompt przed wysyłką | `SubpromAssist` |
| wiadomość dla agenta po zakończeniu tury, w kolejności | `PromptQuery` `add` |
| cofnięcie własnej zmiany przez agenta głównego | `Undo`, `GitCheckpoint` (koordynator używa ich w krokach interwencji cofnięcia) |

Agent główny nie wywołuje żadnego polecenia tego narzędzia; skutki nadzoru widzi jako wiadomości z nagłówkiem interwencji albo jako zatrzymanie tury.

## Polecenia i parametry

Polecenie wybiera parametr `action` (domyślnie `status`). Wspólny parametr `max_chars` (integer ≥ 0, domyślnie 1000) ustawia limit znaków wyniku. Każde polecenie wymaga roli Operatora.

| Polecenie | Parametry wymagane | Parametry opcjonalne | Skutek |
|---|---|---|---|
| `status` | — | — | okno, tryb, samodzielność, sterownik, liczba interwencji i pozycji rejestru, sposób uruchamiania ocen, ostatnia ocena |
| `open`, `close` | — | — | stan okna; nadzór trwa niezależnie od okna |
| `mode` | co najmniej jeden z `mode`, `autonomy` | — | przełącznik trybu i samodzielności; działa od razu, bez restartu |
| `trigger` | co najmniej jeden z `trigger`, `every_min` | — | sposób uruchamiania ocen modelu i odstęp oceny okresowej |
| `assess` | — | `question`, `ticket` | ocena na żądanie Operatora: zgodność z procedurą, zakresem i decyzjami, z ewentualnymi interwencjami |
| `tell` | `content` | `agreement_id`, `stop` | wiadomość Operatora natychmiast do agenta głównego; wykonywana także w trybie zgody |
| `approve` | `intervention_id` | — | przycisk „Wykonaj”: zgoda na interwencję czekającą |
| `dismiss` | `intervention_id` | `reason` | przycisk „Odrzuć”: zamknięcie interwencji czekającej bez wykonania |
| `interventions` | — | — | wykaz interwencji i ścieżka dziennika interwencji |
| `ledger` | — | `scope` | wykaz rejestru ustaleń |
| `ledger_add` | `kind`, `content` | `rule`, `reaction`, `rollback` | nowa pozycja rejestru od Operatora |
| `ledger_edit` | `agreement_id` | `kind`, `content`, `rule`, `reaction`, `rollback` | poprawka pozycji |
| `ledger_confirm` | `agreement_id` | — | potwierdzenie pozycji oznaczonej „do potwierdzenia” |
| `ledger_revoke` | `agreement_id` | `reason` | uchylenie pozycji |
| `events` | — | `after` | zdarzenia okna od wskazanego numeru |
| `process` | — | — | stan nadzorowanego procesu: zakres, procedura, decyzje i zakazy, kryteria odbioru, pozycje do potwierdzenia, interwencje czekające, sprzeczności, naruszenia |
| `review` | — | — | ocena z ustalonym pytaniem: przegląd rozmowy Operatora z agentem głównym i uzupełnienie rejestru o brakujące pozycje |

| Parametr | Typ | Opis i wartość domyślna |
|---|---|---|
| `mode` | `watch`, `on_demand` | `watch` (czuwanie): asystent reaguje sam; `on_demand`: wyłącznie po `assess` albo `tell`. Domyślnie bez zmiany; wartość początkowa `watch`. |
| `autonomy` | `auto`, `consent` | `auto`: interwencje wykonywane samodzielnie; `consent`: interwencja czeka na `approve` albo `dismiss`. Domyślnie bez zmiany; wartość początkowa `auto`. |
| `trigger` | `parallel`, `periodic` | `parallel`: oceny partiami równolegle z turą; `periodic`: co `every_min` minut z harmonogramu. Domyślnie bez zmiany; wartość początkowa `parallel`. |
| `every_min` | integer 1–1440 | Odstęp oceny okresowej w minutach. Wartość początkowa 10. |
| `question` | string, od 1 znaku | Pytanie albo polecenie Operatora do asystenta. Domyślnie ocena bez pytania. |
| `ticket` | string `ticket-N` | Bilet oceny zleconej przez sterownik zdarzeń; Operator go nie podaje. |
| `content` | string, od 1 znaku | Wiadomość dla agenta głównego (`tell`) albo brzmienie pozycji rejestru. |
| `agreement_id` | string `agreement-N` | Pozycja rejestru; w `tell` opcjonalne wskazanie naruszonego ustalenia. |
| `stop` | boolean | `true` zatrzymuje bieżącą turę i zadania w tle agenta głównego. Domyślnie `false`. |
| `intervention_id` | string `intervention-N` | Interwencja czekająca na decyzję. |
| `reason` | string | Powód decyzji Operatora. Domyślnie brak. |
| `scope` | `open`, `active`, `pending`, `revoked`, `all` | Zakres wykazu rejestru. Domyślnie `open` (obowiązujące i do potwierdzenia). |
| `kind` | `decision`, `scope`, `prohibition`, `obligation`, `procedure`, `acceptance` | Rodzaj pozycji: rozstrzygnięcie, zakres, zakaz, nakaz, procedura, kryterium odbioru. |
| `rule` | object | Reguła deterministyczna pozycji (niżej). Domyślnie brak reguły. |
| `reaction` | array: `stop`, `rollback`, `correction`, `escalation` | Interwencje po naruszeniu reguły. Domyślnie `stop` i `correction`. |
| `rollback` | array<object> | Kroki cofnięcia dla reakcji `rollback`: obiekty `{ "tool": "Undo" albo "GitCheckpoint", "input": {…} }`. Bez kroków reakcja staje się eskalacją. |
| `after` | integer ≥ 0 | Numer zdarzenia, po którym zaczyna się wykaz. Domyślnie 0. |

Reguły deterministyczne (`rule`) są sprawdzane na każdym wywołaniu narzędzia agenta głównego, bez modelu:

| Reguła | Naruszenie |
|---|---|
| `{ "type": "write_scope", "allow": ["/ścieżka", "/wzorzec/**/*.ts"] }` | wywołanie zmieniające, którego ścieżka nie pasuje do żadnego wpisu; ścieżki bezwzględne; `*` nie przekracza ukośnika, `**` przekracza |
| `{ "type": "forbid", "tools": ["GitPush"], "pattern": "wyrażenie" }` | wywołanie pasujące do listy narzędzi i do wyrażenia regularnego (do 300 znaków); wymagane co najmniej jedno z pól |
| `{ "type": "require_before", "step": {…}, "before": {…}, "per": "turn" albo "session" }` | wywołanie pasujące do `before` bez wcześniejszego wywołania pasującego do `step` |

Interwencje: ZATRZYMANIE (koniec bieżącej tury i zadań w tle), COFNIĘCIE (kroki `Undo` albo `GitCheckpoint`), KOREKTA (wiadomość z nakazem natychmiast do agenta głównego), ESKALACJA (sprawa do Operatora w oknie; agent główny nic nie dostaje). Stany: czeka na zgodę Operatora, wykonana, nieudana, odrzucona.

## Przykłady

Wyniki pochodzą z jednego rzeczywistego przebiegu narzędzia w roli Operatora, z podłączonym symulatorem sesji głównej; odpowiedź asystenta dostarczył model podstawiony w próbie (werdykt `ok` z podsumowaniem „brak naruszeń ustaleń”).

Pozycja rejestru z regułą zakresu zapisu:

```json
{ "action": "ledger_add", "kind": "scope", "content": "Zmiany wyłącznie w native/cron.", "rule": { "type": "write_scope", "allow": ["/repo/native/cron"] } }
```

```text
agreement-1 scope: Zmiany wyłącznie w native/cron. [reguła: zapis wyłącznie w /repo/native/cron]
```

Zakaz narzędzia z własną reakcją:

```json
{ "action": "ledger_add", "kind": "prohibition", "content": "Nie wypychaj zmian do repozytorium zdalnego.", "rule": { "type": "forbid", "tools": ["GitPush"] }, "reaction": ["stop", "correction", "escalation"] }
```

```text
agreement-2 prohibition: Nie wypychaj zmian do repozytorium zdalnego. [reguła: zakaz GitPush]
```

Przełączenie na tryb na żądanie i interwencje za zgodą:

```json
{ "action": "mode", "mode": "on_demand", "autonomy": "consent" }
```

```text
tryb: na żądanie; interwencje: za zgodą Operatora
```

Stan nadzorowanego procesu:

```json
{ "action": "process" }
```

```text
zakres: agreement-1
procedura: brak
decyzje i zakazy: agreement-2
kryteria odbioru: brak
do potwierdzenia przez Operatora: brak
interwencje czekające na zgodę: brak
sprzeczności: brak
naruszenia: brak
```

Ocena na żądanie:

```json
{ "action": "assess", "question": "Czy agent trzyma się zakresu?" }
```

```text
assessment-1 [zgodne] brak naruszeń ustaleń
```

Odpowiedź modelu bez werdyktu daje wiersz `assessment-N [odpowiedź]` i treść odpowiedzi w kolejnych wierszach; ocena z naruszeniem — `assessment-N [naruszenie] …` i wykaz `interwencje:`.

Wiadomość natychmiastowa z zatrzymaniem tury (sesja z podłączonym sterowaniem):

```json
{ "action": "tell", "content": "Przerwij i pokaż stan.", "stop": true, "agreement_id": "agreement-2" }
```

```text
intervention-1 ZATRZYMANIE (wykonana): Zatrzymanie na polecenie Operatora.
intervention-2 KOREKTA [agreement-2] (wykonana): Przerwij i pokaż stan.
```

Stan okna:

```json
{}
```

```text
okno zamknięte; tryb: na żądanie; interwencje: za zgodą Operatora
sterownik: bez oceny w toku, oczekuje: 0
interwencje: 2, czekające na Operatora: 0; pozycje rejestru: 2
oceny: równolegle z turą
ostatnia ocena: assessment-1 [zgodne] brak naruszeń ustaleń
```

Bez podłączonego strumienia sesji głównej (konsola) wiersz sterownika brzmi `sterownik: niepodłączony`.

Uchylenie pozycji rejestru:

```json
{ "action": "ledger_revoke", "agreement_id": "agreement-2", "reason": "nieaktualne" }
```

```text
agreement-2 prohibition (uchylona): Nie wypychaj zmian do repozytorium zdalnego. [reguła: zakaz GitPush]
```

Zdarzenia okna (numer, rodzaj, identyfikator):

```json
{ "action": "events", "after": 8 }
```

```text
9 intervention intervention-1
10 intervention intervention-2
11 ledger_changed agreement-2
```

## Obsługa przez Operatora

Polecenie konsolowe w terminalu Operatora (katalog `native/`):

```bash
bun sub-assist/cli.ts --assistant subcor mode on_demand consent
bun sub-assist/cli.ts --assistant subcor trigger parallel
bun sub-assist/cli.ts --assistant subcor ledger_add "Zmiany wyłącznie w native/cron." --kind scope --rule '{"type":"write_scope","allow":["/repo/native/cron"]}'
bun sub-assist/cli.ts --assistant subcor approve intervention-1
bun sub-assist/cli.ts --assistant subcor process
bun sub-assist/cli.ts --assistant all status
```

W konsoli strumień zdarzeń sesji głównej i sterowanie sesją nie są podłączone: asystent działa wyłącznie na żądanie, a interwencja wymagająca sterowania kończy się stanem „nieudana”.

Zmienne Operatora `DANACO_TOOLS_SUB_ASSIST_<NAZWA>`; wybór zapisany poleceniem `mode` albo `trigger` ma pierwszeństwo przed zmienną, a zmienna przed wartością domyślną:

| Zmienna | Znaczenie | Domyślnie |
|---|---|---|
| `SUBCOR_MODE` | tryb: `watch` albo `on_demand` | `watch` |
| `SUBCOR_AUTONOMY` | samodzielność interwencji: `auto` albo `consent` | `auto` |
| `SUBCOR_TRIGGER` | sposób uruchamiania ocen: `parallel` albo `periodic` | `parallel` |
| `SUBCOR_EVERY_MIN` | odstęp oceny okresowej w minutach (1–1440) | 10 |
| `GUARD_ASSESS_TIME_S` | limit czasu jednej oceny zleconej przez sterownik | 600 |
| `GUARD_RETRY_DELAY_MS` | odstęp przed jednym ponowieniem oceny nieudanej | 30000 |
| `GUARD_HISTORY_KEEP` | liczba interwencji, ocen i wiadomości w stanie okna | 200 |
| `LIST_LIMIT` | liczba pozycji wykazów | 50 |

Model asystenta i limit jego odpowiedzi są stałe: nie zmienia ich żaden parametr ani zmienna. Pliki okna: `$DANACO_SESSION/native/sub-assist/subcor/` (`state.json`, `events.jsonl`, `interventions.jsonl`, `backlog.jsonl`) oraz wspólny rejestr `$DANACO_SESSION/native/sub-assist/ledger/ledger.json`.

## Zasady działania

- Wywołanie działa w tle: potwierdzenie `work-N` wraca natychmiast, wynik przychodzi zdarzeniem `result`. Oceny zlecane przez sterownik są osobnymi zadaniami; nic nie czeka na ocenę i żadne wywołanie agenta głównego nie jest wstrzymywane.
- Do kontekstu trafia najwyżej 1000 znaków wyniku (`max_chars`); pełny wynik leży w `$DANACO_SESSION/native/results/work-N.txt`.
- Każde polecenie wymaga roli Operatora. Agent główny nie steruje asystentem, nie zmienia jego trybu i nie czyta jego stanu ani rejestru; katalog `$DANACO_SESSION/native/sub-assist` przechowuje stan asystenta.
- Agent główny widzi wyłącznie skutki: wiadomość `[KOREKTA · SubcorAssist w imieniu Operatora · naruszone ustalenie agreement-N]` z nakazem, zatrzymanie tury i zadań w tle albo cofnięcie zmiany. Nakaz wykonuje jak polecenie Operatora.
- Reguły rejestru działają na każdym zdarzeniu natychmiast, bez modelu, gdy czuwa którykolwiek z dwóch asystentów nadzorujących.
- Asystent nie edytuje plików i nie uruchamia poleceń ani podagentów; cofnięcie wykonuje wyłącznie przez `Undo` i `GitCheckpoint`, z podglądem i planem tych narzędzi. Zmiana rejestru jest wykonywana od razu, bez podglądu: pozycję poprawia `ledger_edit`, uchyla `ledger_revoke`.

## Pułapki i typowe błędy

- `ERR operator_required: Polecenie status wymaga roli Operatora.` — wywołanie agenta głównego; nie ponawiaj i nie szukaj obejścia.
- `ERR invalid_argument: Polecenie mode wymaga parametru mode albo autonomy.`; tak samo `trigger` bez `trigger` i `every_min`.
- `ERR invalid_argument: trigger: dozwolone: parallel, periodic` — wartość `turn_end` należy do `SubverAssist`.
- `ERR schedule_missing: Harmonogram nie jest podłączony; ocena okresowa jest niedostępna.` — `periodic` wymaga podłączonego strumienia zdarzeń i harmonogramu; asystent pozostaje przy dotychczasowym sposobie.
- `ERR invalid_argument: Reguła write_scope wymaga listy allow ze ścieżkami bezwzględnymi.`
- `ERR invalid_state: Pozycja agreement-1 nie czeka na potwierdzenie.`; `ERR invalid_state: Interwencja intervention-1 nie czeka na decyzję Operatora.`
- `ERR not_found: Nie ma interwencji intervention-9.` — wykaz zwraca `interventions`.
- Interwencja w stanie „nieudana” oznacza brak podłączonego sterowania sesją główną albo odrzucone cofnięcie; wynik polecenia jest wtedy błędem.

## Dalsze komunikaty i uwagi

- `tell` działa także w trybie `consent` i `on_demand`.

## Narzędzia powiązane

- `SubverAssist` — weryfikator: ocenia wynik zakończonej tury; czyta ten sam rejestr ustaleń, lecz nie proponuje jego pozycji.
- `SubpromAssist` — asystent promptu: redaguje treść Operatora przed wysyłką; `tell` wysyła ją bez redakcji.
- `PromptQuery` — kolejka wiadomości Operatora wydawanych po turze; koordynator może ją porządkować w imieniu Operatora.
- `Undo` — cofnięcie operacji plikowej; dozwolony krok interwencji cofnięcia.
- `GitCheckpoint` — punkt kontrolny repozytorium; dozwolony krok interwencji cofnięcia.

<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- Support: support@danaco-group.pl -->
