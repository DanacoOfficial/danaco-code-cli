---
name: session-cost
description: "Koszt sesji w USD według modelu, agenta, narzędzia i polecenia: tokeny, oszczędność z pamięci podręcznej, szacunek kosztu wyników narzędzi, pozostały budżet, limity Operatora, tempo wydatku i oś czasu. Używaj, gdy pada „ile kosztowała ta sesja”, „ile zostało budżetu”, „który agent zużył najwięcej”, „które narzędzie zajmuje najwięcej kontekstu”, „kiedy skończy się limit”, „zapisz zestawienie kosztów do csv”."
license: "Plik LICENSE pluginu session"
metadata:
  tool: SessionCost
  plugin: session
  version: "1.1.0"
---
<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- https://github.com/DanacoOfficial | support@danaco-group.pl -->
<!-- -->
<!-- Module:           packages/engine/src/tools/native/plugins/session/tools/SessionCost/SKILL.md -->
<!-- Responsibility:   Documents SKILL.md. -->
<!-- Dependencies:     none -->
<!-- Author:           Danaco Official -->
<!-- Version:          1.1.0, 2026-12-05 -->
<!-- License:          see the LICENSE file or https://www.danaco-group.pl -->


# SessionCost — koszt sesji, budżet i limity

## Do czego służy

`SessionCost` zestawia koszt bieżącej sesji: żądania do modeli z ich tokenami oraz wywołania narzędzi z liczbą znaków doręczonych do kontekstu. Zwraca kwoty w USD według modelu, agenta, narzędzia albo polecenia, oszczędność z pamięci podręcznej i z ucinania wyników, stan budżetu i limitów Operatora oraz prognozę wyczerpania. Wynik to kilka zwięzłych wierszy albo dane strukturalne; polecenie `export` zapisuje pełne zestawienie do pliku w katalogu sesji.

## Kiedy używać, a kiedy innego narzędzia

| Zadanie | Narzędzie |
|---|---|
| koszt sesji, tokeny, pozostały budżet w kilku wierszach | `SessionCost` (`summary`) |
| ranking modeli, agentów, narzędzi albo poleceń według kosztu, tokenów lub liczby wywołań | `SessionCost` (`breakdown`) |
| stan limitów Operatora i prognoza wyczerpania | `SessionCost` (`budget`) |
| kiedy wydatek był największy | `SessionCost` (`timeline`) |
| sam wiersz wydatku i limitu obok stanu zadań | `Status` (sekcja `budget`) |
| czas i liczba znaków na narzędzie bez kwot | `Report` (`stats`) |
| wykaz agentów, ich stan i wyniki | `AgentList` |
| odmowy i anomalie dziennika | `SessionAudit` |

## Polecenia i parametry

Polecenie wybiera parametr `action` (domyślnie `summary`). Żaden parametr nie jest wymagany.

| Polecenie | Działanie | Parametry własne |
|---|---|---|
| `summary` | koszt, tokeny, budżet i najdroższe pozycje w kilku wierszach | filtry `since`, `until`, `model`, `agent`, `tool` |
| `breakdown` | pełny podział według wybranego wymiaru | `by`, `sort`, `top` oraz filtry jak w `summary` |
| `budget` | limity Operatora ze stanem, wydatkiem i prognozą dla całej sesji; nie przyjmuje filtrów | — |
| `timeline` | koszt w przedziałach czasu ze wskazaniem szczytu | `bucket_min` oraz filtry `since`, `until`, `model`, `agent` |
| `export` | zapis pełnego zestawienia do pliku w katalogu sesji | `file_format` oraz filtry jak w `summary` |

| Parametr | Typ | Wymagany | Opis i wartość domyślna |
|---|---|---|---|
| `action` | string | nie | Jedno z poleceń tabeli wyżej. Domyślnie `summary`. |
| `since` | string | nie | Początek okresu: czas ISO 8601 (`2026-11-19T10:00:00Z`) albo liczba minut wstecz z przyrostkiem `m` (`30m`); 1–40 znaków. Domyślnie początek sesji. |
| `until` | string | nie | Koniec okresu w tej samej postaci. Domyślnie chwila bieżąca. |
| `model` | string | nie | Zawęża zużycie do jednego modelu; 1–120 znaków. Domyślnie wszystkie modele. |
| `agent` | string | nie | Zawęża zużycie do jednego agenta: `main` albo identyfikator agenta w tle; 1–120 znaków. Domyślnie wszyscy. |
| `tool` | string | nie | Zawęża pomiary do jednego narzędzia; 1–64 znaków. Domyślnie wszystkie. |
| `format` | `text`, `json` | nie | `json` zwraca dane strukturalne z kwotami bez zaokrągleń. Domyślnie `text`. |
| `by` | `model`, `agent`, `tool`, `command` | nie | Wymiar podziału w `breakdown`; `command` to narzędzie z poleceniem. Domyślnie `model`. |
| `sort` | `cost`, `tokens`, `calls` | nie | Kolejność malejąca w `breakdown`. Domyślnie `cost`. |
| `top` | integer | nie | Największa liczba wierszy w `breakdown`, 1–200. Domyślnie 8. |
| `bucket_min` | integer | nie | Długość przedziału `timeline` w minutach, 1–1440. Wynik pokazuje najwyżej 24 ostatnie przedziały (wcześniejsze zgłasza wiersz `pominięto N wcześniejszych przedziałów`); okres bez zużycia daje `brak wpisów zużycia w okresie`. Domyślnie 10. |
| `file_format` | `json`, `csv` | nie | Format pliku polecenia `export`. Domyślnie `json`. |
| `max_chars` | integer | nie | Limit znaków wyniku w kontekście. Domyślnie 1000. |

Jak liczone są kwoty:

| Pozycja | Reguła |
|---|---|
| żądanie do modelu | koszt podany we wpisie zużycia albo wyliczenie z cennika Operatora (USD za milion tokenów wejścia, wyjścia, odczytu i zapisu pamięci podręcznej) |
| model bez ceny | żądanie nie jest wliczane, nazwa modelu trafia do wiersza `uwagi` |
| narzędzie | szacunek: znaki doręczone do kontekstu podzielone przez 4 znaki na token i pomnożone przez cenę wejścia modelu kontekstu (jednokrotne wczytanie wyniku) |
| oszczędność z ucinania | ta sama miara dla znaków pominiętych |
| stan limitu | `ok`, `ostrzeżenie` od 80% limitu, `przekroczony` od 100% |

Ustawienia Operatora (zmienne `DANACO_TOOLS_SESSION_*`): `COST_PRICES` (cennik JSON, klucz `*` albo wzorzec z gwiazdką), `COST_BUDGET_USD` (budżet sesji), `COST_LIMITS` (JSON z kluczami `session`, `model`, `agent`, `tool`), `COST_WARN_RATIO` (domyślnie 0.8), `COST_CHARS_PER_TOKEN` (domyślnie 4), `COST_CONTEXT_MODEL`. Zużycie modeli pochodzi z usługi usage Code CLI, a bez niej z pliku `$DANACO_SESSION/native/session/usage.jsonl`.

## Przykłady

Wyniki pochodzą z sesji z cennikiem `model-a` i `fast-*`, budżetem 10 USD, limitem agenta `agent-2` 0.5 USD i narzędzia `Bash` 0.01 USD; model `nowy` nie ma ceny.

Podsumowanie sesji:

```json
{}
```

```text
koszt $4.50 (4 żądań) | budżet $10.00, pozostało $5.50 (55.0%), stan ok
tokeny: wejście 320.0k, wyjście 114.0k, pamięć odczyt 1.0M, zapis 100.0k | oszczędność z pamięci podręcznej $8.80
modele: model-a $4.10; fast-1 $0.4000; nowy $0.00
agenci: main $4.10; agent-2 $0.4000
narzędzia (szac., cena wejścia model-a): TaskGet $0.0002/1 wyw.; Bash $0.0000/1 wyw. | ucięcie wyników oszczędziło $0.00
tempo $5.40/h; budżet wystarczy na 1 h 1 min
limity: agent agent-2: ostrzeżenie, $0.4000 z $0.5000, pozostało $0.1000
uwagi: brak cennika dla: nowy (koszt tych żądań nie jest wliczony)
```

Podział według narzędzia w kolejności liczby wywołań:

```json
{ "action": "breakdown", "by": "tool", "sort": "calls" }
```

```text
Bash $0.0000 | wyw. 1 | 13 zn. | czas 14 ms
TaskGet $0.0002 | wyw. 1 (błędy 1) | 60 zn. | czas 1 ms
SessionCost $0.0014 | wyw. 1 | 577 zn. | czas 2 ms
uwagi: brak cennika dla: nowy (koszt tych żądań nie jest wliczony)
```

Podział według agenta:

```json
{ "action": "breakdown", "by": "agent" }
```

```text
main $4.10 | żądań 3 | wej 300.0k wyj 110.0k odczyt 1.0M zapis 100.0k | pamięć $8.80 | bez cennika 1
agent-2 $0.4000 | żądań 1 | wej 20.0k wyj 4000
uwagi: brak cennika dla: nowy (koszt tych żądań nie jest wliczony)
```

Limity Operatora:

```json
{ "action": "budget" }
```

```text
session session: ok, $4.50 z $10.00, pozostało $5.50
agent agent-2: ostrzeżenie, $0.4000 z $0.5000, pozostało $0.1000
tool Bash: ok, $0.0000 z $0.0100, pozostało $0.0100
tempo $5.40/h; budżet wystarczy na 1 h 1 min
próg ostrzeżenia 80.0% limitu; limity ustawia Operator
uwagi: brak cennika dla: nowy (koszt tych żądań nie jest wliczony)
```

Oś czasu w przedziałach pięciominutowych i eksport do CSV:

```json
{ "action": "timeline", "bucket_min": 5 }
```

```text
2026-11-20T00:25:00Z $3.70 | żądań 1 | tokeny 1.2M | szczyt
2026-11-20T00:50:00Z $0.4000 | żądań 1 | tokeny 24.0k
2026-11-20T01:05:00Z $0.4000 | żądań 1 | tokeny 300.0k
2026-11-20T01:10:00Z $0.00 | żądań 1 | tokeny 5
```

```json
{ "action": "export", "file_format": "csv" }
```

```text
$DANACO_SESSION/native/session/cost-work-9.csv
wierszy: modele 3, agenci 2, narzędzia 3, polecenia 4 | koszt $4.50
```

Podsumowanie zawężone filtrem (pierwszy wiersz podaje budżet całej sesji):

```json
{ "agent": "main" }
```

```text
koszt $4.10 (3 żądań) | budżet całej sesji $10.00, pozostało $5.50 (55.0%), stan ok
tokeny: wejście 300.0k, wyjście 110.0k, pamięć odczyt 1.0M, zapis 100.0k | oszczędność z pamięci podręcznej $8.80
…
```

## Zasady działania

- Wywołanie działa w tle: potwierdzenie `work-N` wraca natychmiast, wynik przychodzi zdarzeniem `result`.
- Do kontekstu trafia najwyżej 1000 znaków (zmiana parametrem `max_chars`); pełny wynik leży w `$DANACO_SESSION/native/results/work-N.txt`. Osiem domyślnych wierszy `breakdown` mieści się w limicie.
- Narzędzie czyta zużycie modeli i pomiary narzędzi sesji; niczego nie zmienia poza plikiem `cost-work-N.json` albo `.csv` polecenia `export` w `$DANACO_SESSION/native/session/`. Nie ma podglądu ani cofania.
- Cennik, budżet, limity i próg ostrzeżenia ustawia wyłącznie Operator; agent nie ma parametru, który je zmienia.
- Kwoty od 1 USD i kwota zerowa mają dwa miejsca po przecinku, mniejsze cztery; liczby tokenów od 10 000 są podawane w tysiącach i milionach. Wartości dokładne daje `format=json`.

## Pułapki i typowe błędy

- `ERR invalid_argument: Parametr since nie jest czasem ISO 8601 ani liczbą minut z przyrostkiem m.` — poprawne postaci to `2026-11-19T10:00:00Z` i `30m`; słowa (`jutro`) i same liczby nie są przyjmowane.
- `ERR invalid_argument: by: dozwolone: model, agent, tool, command` — nazwa wymiaru spoza listy; odrzucenie następuje w potwierdzeniu, bez zadania. Tak samo odrzucany jest parametr spoza polecenia (`nieznane pole`), np. `top` w `summary`.
- Koszt narzędzia jest szacunkiem jednokrotnego wczytania wyniku do kontekstu, nie kwotą rozliczoną; wiersz zaczyna się od `narzędzia (szac., …)`.
- Bez danych o zużyciu modeli pierwszy wiersz brzmi `koszt modeli: brak danych zużycia (…)`, a wynik zawiera wyłącznie szacunek narzędzi. Model bez ceny w cenniku nie jest wliczany i trafia do wiersza `uwagi`. Niska kwota nie oznacza wtedy niskiego wydatku.
- `budget` nie przyjmuje `since`, `until`, `model`, `agent` ani `tool` (limity dotyczą całej sesji), a `timeline` nie przyjmuje `tool`; taki parametr odrzuca potwierdzenie błędem `ERR invalid_argument`.
- Filtr `model` albo `agent` nie zawęża wiersza limitów, prognozy ani wiersza narzędzi; odnoszą się do całej sesji. Przy filtrze pierwszy wiersz `summary` podaje koszt zawężony, a budżet z dopiskiem `budżet całej sesji`, bo budżet dotyczy całej sesji.
- Ścieżka z `export` ma zapis `$DANACO_SESSION/…`; postać bezwzględną podaje pole `path` przy `format=json`.

## Narzędzia powiązane

- `Status` — wiersz `budget` z wydatkiem i limitem obok stanu zadań; `SessionCost` podaje podział i prognozę.
- `Report` — polecenie `stats` z czasem i znakami na narzędzie, bez kwot.
- `SessionAudit` — dziennik sesji: odmowy, anomalie i integralność; nie liczy kosztu.
- `SessionPolicy` — przewidzenie decyzji dla planowanego wywołania, zanim powstanie jego koszt.
- `AgentList` — agenci sesji, których identyfikatory przyjmuje parametr `agent`.

<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- Support: support@danaco-group.pl -->
