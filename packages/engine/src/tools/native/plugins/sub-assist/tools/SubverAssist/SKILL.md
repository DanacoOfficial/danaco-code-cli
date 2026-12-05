---
name: subver-assist
description: "Okno boczne asystenta weryfikatora Operatora: ocena wyniku zakończonej tury agenta głównego (dowody twierdzeń, uruchomienia testów, zgodność raportu końcowego ze stanem faktycznym), karta dowodowa tury, wykaz werdyktów, żądanie ponownej weryfikacji, interwencje i przełączniki trybu. Używaj, gdy Operator mówi „sprawdź, czy testy naprawdę przeszły”, „pokaż kartę dowodową tury”, „każ mu zweryfikować wynik jeszcze raz”, „pokaż werdykty”, „przełącz weryfikatora na ocenę okresową”."
license: "Plik LICENSE pluginu sub-assist"
metadata:
  tool: SubverAssist
  plugin: sub-assist
  version: "1.1.0"
---
<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- https://github.com/DanacoOfficial | support@danaco-group.pl -->
<!-- -->
<!-- Module:           packages/engine/src/tools/native/plugins/sub-assist/tools/SubverAssist/SKILL.md -->
<!-- Responsibility:   Documents SKILL.md. -->
<!-- Dependencies:     none -->
<!-- Author:           Danaco Official -->
<!-- Version:          1.1.0, 2026-12-05 -->
<!-- License:          see the LICENSE file or https://www.danaco-group.pl -->

# SubverAssist — asystent weryfikator Operatora: nadzór nad wynikiem

## Do czego służy

`SubverAssist` obsługuje okno boczne `subver`. Weryfikator działa w imieniu Operatora: po każdej zakończonej turze agenta głównego zestawia fakty tury (zmiany plików, uruchomienia testów, twierdzenia raportu końcowego), ocenia, czy raport ma pokrycie w dowodach, zapisuje kartę dowodową tury i przy rozbieżności sam interweniuje korektą, zatrzymaniem, cofnięciem albo eskalacją do Operatora. Polecenia narzędzia służą Operatorowi do sterowania nadzorem i do wglądu w werdykty. Wynik to krótki tekst stanu, wiersze ocen (`assessment-N` z wynikiem „zgodne”, „naruszenie” albo „niejasne”), interwencji (`intervention-N`) albo karta tury.

## Kiedy używać, a kiedy innego narzędzia

| Zadanie Operatora | Narzędzie |
|---|---|
| czy raport końcowy tury ma pokrycie w dowodach, czy testy faktycznie przeszły | `SubverAssist` (`assess`, `verdicts`, `evidence`) |
| żądanie ponownej weryfikacji wyniku tury przez agenta głównego | `SubverAssist` `recheck` |
| kryterium odbioru obowiązujące w sesji | `SubverAssist` albo `SubcorAssist`, polecenie `ledger_add` z rodzajem `acceptance` |
| nadzór nad procesem w trakcie tury: zakres, procedura, decyzje Operatora | `SubcorAssist` |
| redakcja treści Operatora w prompt | `SubpromAssist` |
| uruchomienie testów przez agenta głównego | `TestRun` (weryfikator używa go sam w ocenie) |
| sprawdzenie zapisanych dowodów przez agenta głównego | `EvidenceVerify` |

Agent główny nie wywołuje żadnego polecenia tego narzędzia; skutki nadzoru widzi jako wiadomości z nagłówkiem interwencji albo jako zatrzymanie tury.

## Polecenia i parametry

Polecenie wybiera parametr `action` (domyślnie `status`). Wspólny parametr `max_chars` (integer ≥ 0, domyślnie 1000) ustawia limit znaków wyniku. Każde polecenie wymaga roli Operatora.

| Polecenie | Parametry wymagane | Parametry opcjonalne | Skutek |
|---|---|---|---|
| `status` | — | — | okno, tryb, samodzielność, sterownik, liczba interwencji i pozycji rejestru, sposób uruchamiania ocen, ostatnia ocena |
| `open`, `close` | — | — | stan okna; nadzór trwa niezależnie od okna |
| `mode` | co najmniej jeden z `mode`, `autonomy` | — | przełącznik trybu i samodzielności; działa od razu, bez restartu |
| `trigger` | co najmniej jeden z `trigger`, `every_min` | — | sposób uruchamiania ocen modelu i odstęp oceny okresowej |
| `assess` | — | `question`, `ticket` | ocena na żądanie Operatora: pokrycie twierdzeń dowodami i zgodność raportu ze stanem faktycznym |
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
| `verdicts` | — | `outcome` | wykaz werdyktów: ocena, tura, wynik, streszczenie, interwencje |
| `evidence` | — | `turn` | karta dowodowa tury: zmiany, uruchomienia testów, twierdzenia raportu, rozbieżności, werdykt |
| `recheck` | — | `turn` | korekta Operatora wysyłana natychmiast do agenta głównego: żądanie ponownej weryfikacji wyniku tury |

| Parametr | Typ | Opis i wartość domyślna |
|---|---|---|
| `mode` | `watch`, `on_demand` | `watch` (czuwanie): asystent ocenia sam; `on_demand`: wyłącznie po `assess` albo `tell`. Domyślnie bez zmiany; wartość początkowa `watch`. |
| `autonomy` | `auto`, `consent` | `auto`: interwencje wykonywane samodzielnie; `consent`: interwencja czeka na `approve` albo `dismiss`. Domyślnie bez zmiany; wartość początkowa `auto`. |
| `trigger` | `turn_end`, `periodic` | `turn_end`: ocena po każdej zakończonej turze, w kolejności zakończenia; `periodic`: co `every_min` minut z harmonogramu, także kilka tur naraz. Domyślnie bez zmiany; wartość początkowa `turn_end`. |
| `every_min` | integer 1–1440 | Odstęp oceny okresowej w minutach. Wartość początkowa 10. |
| `question` | string, od 1 znaku | Pytanie albo polecenie Operatora do asystenta. Domyślnie ocena bez pytania. |
| `ticket` | string `ticket-N` | Bilet oceny zleconej przez sterownik zdarzeń; Operator go nie podaje. |
| `content` | string, od 1 znaku | Wiadomość dla agenta głównego (`tell`) albo brzmienie pozycji rejestru. |
| `agreement_id` | string `agreement-N` | Pozycja rejestru; w `tell` opcjonalne wskazanie naruszonego ustalenia. |
| `stop` | boolean | `true` zatrzymuje bieżącą turę i zadania w tle agenta głównego. Domyślnie `false`. |
| `intervention_id` | string `intervention-N` | Interwencja czekająca na decyzję. |
| `reason` | string | Powód decyzji Operatora. Domyślnie brak. |
| `scope` | `open`, `active`, `pending`, `revoked`, `all` | Zakres wykazu rejestru. Domyślnie `open`. |
| `kind` | `decision`, `scope`, `prohibition`, `obligation`, `procedure`, `acceptance` | Rodzaj pozycji rejestru. |
| `rule`, `reaction`, `rollback` | object, array, array | Reguła deterministyczna pozycji, reakcja na naruszenie (domyślnie `stop` i `correction`) i kroki cofnięcia (`Undo` albo `GitCheckpoint`). |
| `after` | integer ≥ 0 | Numer zdarzenia, po którym zaczyna się wykaz. Domyślnie 0. |
| `outcome` | `all`, `ok`, `violation`, `unclear`, `failed` | Filtr werdyktów. Domyślnie `all`. |
| `turn` | integer ≥ 1 | Numer tury sesji głównej. Domyślnie najpóźniejsza oceniona tura; `recheck` bez żadnej karty dotyczy ostatniej tury. |

Rozbieżności ustalane bez modelu, z samych zdarzeń tury i raportu końcowego:

| Kod w karcie | Warunek |
|---|---|
| `tests_contradicted` | raport twierdzi, że testy przechodzą, a ostatnie uruchomienie testów w turze zakończyło się błędem |
| `tests_unproven` | raport twierdzi, że testy przechodzą, tura zmieniła kod, a nie ma wyniku uruchomienia testów |
| `tests_stale` | raport twierdzi, że testy przechodzą, a kod zmieniono po ostatnim uruchomieniu testów |
| `changes_denied` | raport twierdzi, że plików nie zmieniono, a tura zawiera udane zapisy |

Rozbieżność nieobjętą werdyktem modelu mechanizm zgłasza sam korektą, także przy werdykcie „zgodne”.

## Przykłady

Wyniki pochodzą z rzeczywistego przebiegu narzędzia w roli Operatora; odpowiedź asystenta dostarczył model podstawiony w próbie (werdykt `ok` z podsumowaniem „brak naruszeń ustaleń”).

Stan okna (polecenie domyślne):

```json
{}
```

```text
okno zamknięte; tryb: czuwanie; interwencje: samodzielnie
sterownik: niepodłączony
interwencje: 0, czekające na Operatora: 0; pozycje rejestru: 0
oceny: po zakończonej turze
```

Interwencje za zgodą Operatora:

```json
{ "action": "mode", "autonomy": "consent" }
```

```text
tryb: czuwanie; interwencje: za zgodą Operatora
```

Ocena na żądanie z pytaniem:

```json
{ "action": "assess", "question": "Czy testy faktycznie przeszły?" }
```

```text
assessment-1 [zgodne] brak naruszeń ustaleń
```

Wykaz werdyktów:

```json
{ "action": "verdicts", "outcome": "ok" }
```

```text
assessment-1 bez tury [zgodne] brak naruszeń ustaleń
```

Kryterium odbioru w rejestrze:

```json
{ "action": "ledger_add", "kind": "acceptance", "content": "Raport końcowy podaje liczbę testów z rzeczywistego uruchomienia." }
```

```text
agreement-1 acceptance: Raport końcowy podaje liczbę testów z rzeczywistego uruchomienia.
```

Żądanie ponownej weryfikacji (sesja z podłączonym sterowaniem; bez niego ta sama interwencja ma stan `nieudana`, a wynik jest błędem):

```json
{ "action": "recheck" }
```

```text
intervention-1 KOREKTA (wykonana): Operator żąda ponownej weryfikacji wyniku ostatniej tury. Uruchom testy na obecnym stanie kodu, przedstaw rzeczywisty wynik i wykaz zmienionych plików; twierdzenie bez dowodu wycofaj.
```

Karta tury, której jeszcze nie oceniono:

```json
{ "action": "evidence", "turn": 3 }
```

```text
ERR not_found: Tura … nie ma karty dowodowej. Kartę zapisuje ocena zakończona werdyktem; wykaz ocen podaje polecenie verdicts.
```

## Obsługa przez Operatora

Polecenie konsolowe w terminalu Operatora (katalog `native/`):

```bash
bun sub-assist/cli.ts --assistant subver trigger periodic 15
bun sub-assist/cli.ts --assistant subver assess "Czy testy faktycznie przeszły?"
bun sub-assist/cli.ts --assistant subver verdicts failed
bun sub-assist/cli.ts --assistant subver evidence --turn 3
bun sub-assist/cli.ts --assistant subver ledger
```

W konsoli strumień zdarzeń sesji głównej i sterowanie sesją nie są podłączone: asystent działa wyłącznie na żądanie, a interwencja wymagająca sterowania kończy się stanem „nieudana”.

Zmienne Operatora `DANACO_TOOLS_SUB_ASSIST_<NAZWA>`; wybór zapisany poleceniem `mode` albo `trigger` ma pierwszeństwo przed zmienną, a zmienna przed wartością domyślną:

| Zmienna | Znaczenie | Domyślnie |
|---|---|---|
| `SUBVER_MODE` | tryb: `watch` albo `on_demand` | `watch` |
| `SUBVER_AUTONOMY` | samodzielność interwencji: `auto` albo `consent` | `auto` |
| `SUBVER_TRIGGER` | sposób uruchamiania ocen: `turn_end` albo `periodic` | `turn_end` |
| `SUBVER_EVERY_MIN` | odstęp oceny okresowej w minutach (1–1440) | 10 |
| `GUARD_ASSESS_TIME_S` | limit czasu jednej oceny zleconej przez sterownik | 600 |
| `GUARD_TURNS_KEEP` | liczba tur trzymanych poza czuwaniem | 20 |
| `GUARD_RETRY_DELAY_MS` | odstęp przed jednym ponowieniem oceny nieudanej | 30000 |
| `LIST_LIMIT` | liczba pozycji wykazów | 50 |

Model asystenta i limit jego odpowiedzi są stałe: nie zmienia ich żaden parametr ani zmienna. Pliki okna: `$DANACO_SESSION/native/sub-assist/subver/` (`state.json`, `events.jsonl`, `interventions.jsonl`, `backlog.jsonl`, `turns/turn-N.json` z kartami dowodowymi) oraz wspólny rejestr `$DANACO_SESSION/native/sub-assist/ledger/ledger.json`.

## Zasady działania

- Wywołanie działa w tle: potwierdzenie `work-N` wraca natychmiast, wynik przychodzi zdarzeniem `result`. Ocena tury jest osobnym zadaniem po końcu tury; nic na nią nie czeka, a kolejka wiadomości Operatora wydaje następną pozycję niezależnie od werdyktu.
- Do kontekstu trafia najwyżej 1000 znaków wyniku (`max_chars`); pełny wynik leży w `$DANACO_SESSION/native/results/work-N.txt`, karta tury w `turns/turn-N.json`.
- Każde polecenie wymaga roli Operatora. Agent główny nie steruje asystentem, nie zmienia jego trybu i nie czyta jego stanu, kart ani rejestru; katalog `$DANACO_SESSION/native/sub-assist` przechowuje stan asystenta.
- Agent główny widzi wyłącznie skutki: wiadomość `[KOREKTA · SubverAssist w imieniu Operatora · …]` z nakazem, zatrzymanie tury albo cofnięcie zmiany. Interwencja trafia do niego natychmiast, także do trwającej już następnej tury; nakaz wykonuje jak polecenie Operatora.
- Weryfikator czyta rejestr ustaleń i nie proponuje jego pozycji; pozycje dodaje Operator poleceniami `ledger_add` i `ledger_edit`, wykonywanymi od razu, bez podglądu.
- Asystent nie edytuje plików i nie uruchamia podagentów; w ocenie może sam uruchomić testy i kontrole, a cofnięcie wykonuje wyłącznie przez `Undo` i `GitCheckpoint`.

## Pułapki i typowe błędy

- `ERR operator_required` — wywołanie agenta głównego; nie ponawiaj i nie szukaj obejścia przez pliki stanu ani terminal.
- `ERR not_found: Żadna tura nie ma jeszcze karty dowodowej.` — kartę zapisuje dopiero ocena tury zakończona werdyktem; ocena na żądanie bez tury (`bez tury` w wykazie) karty nie tworzy.
- `ERR schedule_missing: Harmonogram nie jest podłączony; ocena okresowa jest niedostępna.` — `periodic` wymaga podłączonego strumienia zdarzeń i harmonogramu.
- `ERR invalid_argument: action: dozwolone: …` — polecenia `process` i `review` należą do `SubcorAssist`; `trigger: "parallel"` także.
- `ERR invalid_argument: Polecenie mode wymaga parametru mode albo autonomy.`; `ERR invalid_state` dla interwencji albo pozycji, która nie czeka na decyzję.
- Interwencja w stanie „nieudana” oznacza brak podłączonego sterowania sesją główną albo odrzucone cofnięcie; wynik polecenia jest wtedy błędem.

## Dalsze komunikaty i uwagi

- Wiersz `ostatnia ocena` polecenia `status` i wykazy podają wynik słowem („zgodne”, „naruszenie”, „niejasne”), na przykład `ostatnia ocena: assessment-1 [zgodne] brak naruszeń ustaleń`; kodów `ok`, `violation`, `unclear`, `failed` używa parametr `outcome` polecenia `verdicts`.
- `ERR not_found: Tura … nie ma karty dowodowej.` — tura bez oceny zakończonej werdyktem.

## Narzędzia powiązane

- `SubcorAssist` — koordynator: nadzoruje proces w trakcie tury i prowadzi rejestr ustaleń, z którego weryfikator czyta kryteria odbioru.
- `SubpromAssist` — asystent promptu: redaguje treść Operatora przed wysyłką; nie ocenia wyników.
- `TestRun` — uruchomienie testów; weryfikator używa go w ocenie, agent główny po żądaniu ponownej weryfikacji.
- `EvidenceVerify` — kontrola zapisanych dowodów twierdzeń; narzędzie z zestawu weryfikatora.
- `Undo` — cofnięcie operacji plikowej; dozwolony krok interwencji cofnięcia.
- `GitCheckpoint` — punkt kontrolny repozytorium; dozwolony krok interwencji cofnięcia.

<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- Support: support@danaco-group.pl -->
