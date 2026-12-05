---
name: agent-list
description: "Wykaz agentów w tle tej sesji: numer, stan, typ, czas, koszt, cel, zakres zapisu, ostatni krok pracującego oraz suma kosztu i pozostały budżet. Używaj, gdy pada „co robią agenci”, „którzy agenci jeszcze pracują”, „jaki numer ma agent”, „ile kosztowali agenci”, oraz po wznowieniu sesji i przed uruchomieniem kolejnego agenta z zakresem zapisu."
license: "Plik LICENSE pluginu agent"
metadata:
  tool: AgentList
  plugin: agent
  version: "1.1.0"
---
<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- https://github.com/DanacoOfficial | support@danaco-group.pl -->
<!-- -->
<!-- Module:           packages/engine/src/tools/native/plugins/agent/tools/AgentList/SKILL.md -->
<!-- Responsibility:   Documents SKILL.md. -->
<!-- Dependencies:     none -->
<!-- Author:           Danaco Official -->
<!-- Version:          1.1.0, 2026-12-05 -->
<!-- License:          see the LICENSE file or https://www.danaco-group.pl -->

# AgentList — wykaz agentów w tle

## Do czego służy

`AgentList` zwraca wykaz agentów w tle uruchomionych w bieżącej sesji, także przez `AgentWorkflow`, `AgentReview` i `TaskDispatch`. Każdy agent ma jeden wiersz `#N stan typ czas koszt cel`, z dopiskiem `zapis=katalogi` przy zakresie zapisu i ostatnim krokiem po znaku `|` u agenta pracującego. Ostatni wiersz podaje liczbę agentów, liczbę pracujących wobec limitu, sumę kosztu i, gdy Operator ustawił budżet sesji, kwotę pozostałą.

## Kiedy używać, a kiedy innego narzędzia

| Zadanie | Narzędzie |
|---|---|
| numery, stany i koszty wszystkich agentów sesji | `AgentList` |
| zajęte zakresy zapisu przed uruchomieniem kolejnego agenta | `AgentList` (kolumna `zapis=`) |
| agenci w jednym stanie, bez zwijania | `AgentList` z `state` |
| raport, pytania, pełny tekst albo zmiany jednego agenta | `AgentResult` |
| zdarzenie po zakończeniu grupy agentów | `AgentWait` |
| stan drzewa agentów | `AgentWorkflow` z `action: "status"` |
| pulpit całej sesji: zadania, zadania w tle, agenci, budżet | `Status` |

## Polecenia i parametry

Narzędzie nie ma poleceń; wywołanie opisują parametry.

| Parametr | Typ | Wymagany | Opis i wartość domyślna |
|---|---|---|---|
| `state` | `all`, `working`, `finished`, `failed`, `stopped`, `error`, `starting`, `ready` | nie | Filtr stanu. `starting` działa jak `working`, `ready` jak `finished`, `error` jak `failed`. Domyślnie `all`. |
| `max_chars` | integer ≥ 0 | nie | Limit znaków wyniku w kontekście. Domyślnie 1000. |

Stany agenta: `working` (tura trwa), `finished` (tura zakończona), `failed` (błąd procesu albo tury), `stopped` (zatrzymany przez `AgentStop` albo przerwaniem kroku).

Wykaz z filtrem `all` zapamiętuje stan każdego agenta. Przy następnym wywołaniu z `all` agenci niepracujący, którzy nie zmienili się od poprzedniego wykazu, są zwinięci do jednego wiersza `bez zmian od poprzedniego wykazu: #1 finished, #2 finished`. Filtr inny niż `all` pokazuje wybranych agentów zawsze w całości i nie zmienia zapamiętanego stanu.

## Przykłady

Pierwszy wykaz sesji z jednym agentem pracującym. Wyniki pochodzą z próby w repozytorium próbnym; `/work/projekt` oznacza katalog repozytorium:

```json
{}
```

```text
#1 finished rozpoznanie 0s 0.50$ przegląd katalogu src
#2 finished wykonawca 0s 0.25$ stała b w src
#3 working ogolny 0s 0.00$ opis struktury repozytorium zapis=/work/projekt/docs | Bash: bun test src; pisze: Uruchamiam testy modułu
razem 3, pracuje 1 z 5, koszt 0.75$
```

Kolejny wykaz po zatrzymaniu agenta `#3`; agenci bez zmian są zwinięci:

```json
{}
```

```text
#3 stopped ogolny 0s 0.00$ opis struktury repozytorium zapis=/work/projekt/docs
bez zmian od poprzedniego wykazu: #1 finished, #2 finished
razem 3, pracuje 0 z 5, koszt 0.75$
```

Filtr stanu bez trafień:

```json
{ "state": "working" }
```

```text
Brak agentów w stanie working.
razem 6, pracuje 0 z 5, koszt 1.25$
```

## Zasady działania

- Wywołanie działa w tle: potwierdzenie `work-N` wraca natychmiast, a wykaz przychodzi zdarzeniem `result`. Narzędzie nie ma parametru oczekiwania.
- Do kontekstu trafia najwyżej 1000 znaków wyniku (zmiana przez `max_chars`); pełny wykaz leży w `$DANACO_SESSION/native/results/work-N.txt`.
- Narzędzie wyłącznie czyta wpisy agentów; jest sterujące, więc startuje od razu także przy zajętych limitach równoległości.
- Koniec tury agenta jest doręczany sam jako wynik `AgentStart` albo `AgentSend`; wykazu nie wywołuje się cyklicznie w oczekiwaniu na agenta.
- Zakresy zapisu agentów, które się nakładają, wykaz zgłasza wierszem `UWAGA nakładające się zakresy zapisu: …`.
- Czas w wierszu agenta liczy się od uruchomienia do końca ostatniej tury, a u pracującego do chwili wywołania; koszt jest sumą wszystkich tur.

## Pułapki i typowe błędy

- `ERR invalid_argument: state: dozwolone: all, working, …` — wartość filtru spoza listy.
- `ERR invalid_argument: wait_s: nieznane pole` — narzędzie nie czeka; zdarzenie po zakończeniu agentów rejestruje `AgentWait`.
- Sesja bez agentów zwraca komunikat zaczynający się od `Brak agentów`; nie jest to błąd.
- Brak agenta w wykazie `all` nie oznacza jego usunięcia: agent bez zmian stoi w wierszu `bez zmian od poprzedniego wykazu`. Pełne wiersze daje filtr stanu, np. `finished`.
- Wiersz sum liczy wszystkich agentów sesji, także przy filtrze: `razem 6` pod wykazem jednego stanu jest poprawne.
- Wykaz nie zawiera podsumowania ani pytań agenta; podaje je `AgentResult`.

## Narzędzia powiązane

- `AgentResult` — raport, wybrana część, pełny tekst i zmiany jednego agenta wskazanego numerem z wykazu.
- `AgentStart` — uruchomienie kolejnego agenta; wykaz pokazuje wcześniej zajęte zakresy zapisu i wolne miejsca w limicie.
- `AgentStop` — zatrzymanie agenta wskazanego numerem z wykazu albo wszystkich pracujących.
- `Status` — pulpit całej sesji, w którym agenci są jedną z części; `AgentList` podaje pełny wykaz agentów z zakresami zapisu.

<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- Support: support@danaco-group.pl -->
