---
name: session-cost
description: "Koszt sesji w USD według modelu, agenta, narzędzia i polecenia: tokeny, oszczędność z pamięci podręcznej, szacunek kosztu wyników narzędzi, pozostały budżet, limity Operatora, tempo wydatku i oś czasu. Używaj, gdy pada „ile kosztowała ta sesja”, „ile zostało budżetu”, „który agent zużył najwięcej”, „które narzędzie zajmuje najwięcej kontekstu”, „kiedy skończy się limit”, „zapisz zestawienie kosztów do csv”."
license: "Plik LICENSE pluginu session"
metadata:
  tool: SessionCost
  plugin: session
  version: "1.1.0"
---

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
| `bucket_min` | integer | nie | Długość przedziału `timeline` w minutach, 1–1440. Domyślnie 10. |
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

## Przykłady

Podsumowanie sesji z budżetem 10 USD i limitem agenta:

```json
{}
```

```text
koszt $2.83 (3 żądań) | budżet $10.00, pozostało $7.17 (71.7%), stan ok
tokeny: wejście 350.0k, wyjście 114.0k, pamięć odczyt 1.0M, zapis 100.0k | oszczędność z pamięci podręcznej $2.63
modele: model-a $2.54; fast-1 $0.3000
agenci: main $2.42; agent-2 $0.4200
narzędzia (szac., cena wejścia model-a): Read $0.0001/2 wyw.; Bash $0.0000/1 wyw. | ucięcie wyników oszczędziło $0.00
tempo $8.50/h; budżet wystarczy na 51 min
limity: agent agent-2: ostrzeżenie, $0.4200 z $0.5000, pozostało $0.0800
```

Podział według narzędzia w kolejności liczby wywołań:

```json
{ "action": "breakdown", "by": "tool", "sort": "calls" }
```

```text
Read $0.0001 | wyw. 2 (błędy 1) | 107 zn. | czas 3 ms
Bash $0.0000 | wyw. 1 | 14 zn. | czas 15 ms
SessionCost $0.0004 | wyw. 1 | 492 zn. | czas 1 ms
```

Podział według agenta:

```json
{ "action": "breakdown", "by": "agent" }
```

```text
main $2.42 | żądań 2 | wej 300.0k wyj 100.0k odczyt 800.0k zapis 100.0k | pamięć $2.08
agent-2 $0.4200 | żądań 1 | wej 50.0k wyj 14.0k odczyt 200.0k zapis 0 | pamięć $0.5400
```

Limity Operatora:

```json
{ "action": "budget" }
```

```text
session session: ok, $2.83 z $10.00, pozostało $7.17
agent agent-2: ostrzeżenie, $0.4200 z $0.5000, pozostało $0.0800
tool Bash: ok, $0.0000 z $0.0100, pozostało $0.0100
tempo $8.50/h; budżet wystarczy na 51 min
próg ostrzeżenia 80.0% limitu; limity ustawia Operator
```

Oś czasu w przedziałach pięciominutowych i eksport do CSV:

```json
{ "action": "timeline", "bucket_min": 5 }
```

```text
2026-11-19T22:15:00Z $2.12 | żądań 1 | tokeny 1.2M | szczyt
2026-11-19T22:25:00Z $0.4200 | żądań 1 | tokeny 264.0k
2026-11-19T22:30:00Z $0.3000 | żądań 1 | tokeny 140.0k
```

```json
{ "action": "export", "file_format": "csv" }
```

```text
$DANACO_SESSION/native/session/cost-work-9.csv
wierszy: modele 2, agenci 2, narzędzia 3, polecenia 4 | koszt $2.83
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
- Filtr `model` albo `agent` nie zawęża wiersza limitów ani prognozy; odnoszą się do całej sesji.
- Ścieżka z `export` ma zapis `$DANACO_SESSION/…`; postać bezwzględną podaje pole `path` przy `format=json`.

## Narzędzia powiązane

- `Status` — wiersz `budget` z wydatkiem i limitem obok stanu zadań; `SessionCost` podaje podział i prognozę.
- `Report` — polecenie `stats` z czasem i znakami na narzędzie, bez kwot.
- `SessionAudit` — dziennik sesji: odmowy, anomalie i integralność; nie liczy kosztu.
- `SessionPolicy` — przewidzenie decyzji dla planowanego wywołania, zanim powstanie jego koszt.
- `AgentList` — agenci sesji, których identyfikatory przyjmuje parametr `agent`.
