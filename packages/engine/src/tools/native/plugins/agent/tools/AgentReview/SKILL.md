---
name: agent-review
description: "Niezależny przegląd zmiany przez panel agentów tylko do odczytu z jednym werdyktem: osobny recenzent dla poprawności, bezpieczeństwa, pokrycia testami, nazewnictwa i dokumentacji, łączenie i ważenie ustaleń, ocena 0–100, werdykt od APPROVE do REJECT. Używaj, gdy pada „przejrzyj tę zmianę”, „zrób przegląd przed rewizją”, „oceń pracę agenta”, „czy to można scalić”, „pokaż ustalenia przeglądu”."
license: "Plik LICENSE pluginu agent"
metadata:
  tool: AgentReview
  plugin: agent
  version: "1.1.0"
---
<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- https://github.com/DanacoOfficial | support@danaco-group.pl -->
<!-- -->
<!-- Module:           packages/engine/src/tools/native/plugins/agent/tools/AgentReview/SKILL.md -->
<!-- Responsibility:   Documents SKILL.md. -->
<!-- Dependencies:     none -->
<!-- Author:           Danaco Official -->
<!-- Version:          1.1.0, 2026-12-05 -->
<!-- License:          see the LICENSE file or https://www.danaco-group.pl -->

# AgentReview — przegląd zmiany przez panel agentów

## Do czego służy

`AgentReview` zleca ocenę zmiany recenzentom, którzy jej nie pisali i nie widzą ocen pozostałych: każdy punkt listy kontrolnej dostaje osobnego agenta typu `weryfikator`. Ustalenia są sprawdzane względem schematu, łączone, ważone i sprowadzane do jednego werdyktu. Wynik zaczyna się wierszem `review-N <werdykt> ocena X/100; ustalenia N (wagi); recenzenci k/n; koszt`, po nim stoją oceny punktów listy i ponumerowane ustalenia `[waga] punkty plik:wiersz tytuł — naprawa`. Narzędzie niczego nie zmienia w repozytorium.

## Kiedy używać, a kiedy innego narzędzia

| Zadanie | Narzędzie |
|---|---|
| przegląd zmian drzewa roboczego, rewizji, zmian przygotowanych do rewizji albo wskazanych plików | `AgentReview` |
| przegląd pracy agenta we własnym worktree przed scaleniem | `AgentReview` z `number`, potem `AgentMerge` |
| jeden werdykt z raportów zebranych inną drogą | `AgentReview` z `action: "combine"` |
| ponowny odczyt werdyktu, filtr ustaleń, dowody | `AgentReview` z `action: "show"` |
| szybka samokontrola różnic bez agentów: sekrety, znaczniki konfliktu, pliki poza zakresem | `GitReview` |
| głosowanie TAK albo NIE nad dowolnym wynikiem | `AgentWorkflow` z węzłem `judges` |
| jeden weryfikator z własnym zadaniem | `AgentStart` z `type: "weryfikator"` |

## Polecenia i parametry

Polecenie wybiera parametr `action` (domyślnie `start`).

| Polecenie | Skutek | Parametry |
|---|---|---|
| `start` | uruchamia panel i zwraca werdykt | `revision`, `staged`, `files`, `number`, `directory`, `checklist`, `panel_size`, `focus`, `model`, `effort`, `max_turns`, `budget_usd`, `weights`, `block_on`, `min_score` |
| `combine` | łączy gotowe raporty w werdykt, bez agentów | `reports` (wymagany), `weights`, `block_on`, `min_score` |
| `show` | ponowny odczyt werdyktu z filtrem ustaleń | `review_id` (wymagany), `min_severity`, `item`, `file`, `detail` |
| `list` | wykaz przeglądów sesji | — |

| Parametr | Typ | Wymagany | Opis i wartość domyślna |
|---|---|---|---|
| `action` | `start`, `combine`, `show`, `list` | nie | Polecenie. Domyślnie `start`. |
| `revision` | string | nie | Rewizja albo zakres `a..b`, do 200 znaków. Domyślnie brak. |
| `staged` | boolean | nie | Zmiany przygotowane do rewizji. Domyślnie `false`. |
| `files` | array<string> | nie | Pliki oceniane w całości, od 1 do 200. Domyślnie brak. |
| `number` | integer ≥ 1 | nie | Agent w tle, którego worktree podlega przeglądowi względem rewizji wyjściowej. Domyślnie brak. |
| `directory` | string | nie | Katalog repozytorium. Domyślnie katalog roboczy sesji. |
| `checklist` | array | nie | Oceniane punkty, od 1 do 5: `correctness`, `security`, `coverage`, `naming`, `documentation`. Domyślnie wszystkie pięć. |
| `panel_size` | integer 1–3 | nie | Liczba niezależnych recenzentów na punkt listy. Domyślnie 1. |
| `focus` | string | nie | Dodatkowe wskazania dla recenzentów, do 2000 znaków. Domyślnie brak. |
| `model` | string | nie | Model recenzentów. Domyślnie model ustawiony przez Operatora dla przeglądów albo model konta. |
| `effort` | `low`, `medium`, `high`, `xhigh`, `max` | nie | Wysiłek modelu recenzentów. Domyślnie wartość konta. |
| `max_turns` | integer ≥ 0 | nie | Limit tur jednego recenzenta. Domyślnie 0 (bez limitu). |
| `budget_usd` | number ≥ 0 | nie | Budżet jednego recenzenta, nie większy niż udział w budżecie przeglądu Operatora. Domyślnie 0 (ten udział). |
| `weights` | object | nie | Wagi punktów listy w ocenie łącznej, każda 0–10. Domyślnie `correctness` 3, `security` 3, `coverage` 2, `naming` 1, `documentation` 1. |
| `block_on` | `critical`, `high`, `medium` | nie | Najniższa waga ustalenia wymuszająca `REQUEST_CHANGES`. Domyślnie `high`. |
| `min_score` | integer 0–100 | nie | Ocena łączna, poniżej której werdyktem jest `REQUEST_CHANGES`. Domyślnie 0 (bez progu). |
| `reports` | array<object> | dla `combine` | Od 1 do 30 raportów `{ item, reviewer?, result }`; `result` w schemacie raportu recenzenta. |
| `review_id` | string `review-N` | dla `show` | Identyfikator przeglądu z wyniku albo z `list`. |
| `min_severity` | `critical`, `high`, `medium`, `low`, `info` | nie | Najniższa waga pokazywanych ustaleń. Domyślnie `info` (wszystkie). |
| `item` | punkt listy | nie | Ustalenia jednego punktu listy. Domyślnie wszystkie. |
| `file` | string | nie | Fragment ścieżki pliku ustaleń. Domyślnie wszystkie pliki. |
| `detail` | boolean | nie | Dołącza dowody ustaleń. Domyślnie `false`. |
| `max_chars` | integer ≥ 0 | nie | Limit znaków wyniku w kontekście. Domyślnie 1000. |

Parametry `revision`, `staged`, `files` i `number` wykluczają się. Bez żadnego z nich przedmiotem są zmiany drzewa roboczego względem `HEAD` wraz z plikami nieśledzonymi.

Schemat raportu recenzenta (pole `result` w `reports`): `verdict` (`pass`, `concerns`, `fail`; wymagane), `summary` (do 600 znaków), `findings` (wymagane, do 50 pozycji). Ustalenie: `severity` (`critical`, `high`, `medium`, `low`, `info`; wymagane), `title` (wymagane, do 160 znaków), `file`, `line`, `detail`, `fix`, `confidence` (0–1).

Reguły werdyktu:

| Element | Reguła |
|---|---|
| waga ustalenia | kara wagi (40, 20, 8, 3, 0) × pewność (domyślnie 0,8) × (1 + 0,25 × liczba dodatkowych recenzentów zgłaszających to samo) |
| łączenie ustaleń | ten sam plik i ten sam wiersz albo ten sam plik, wiersze odległe najwyżej o 3 (albo ustalenie bez numeru wiersza) i podobny tytuł; ustalenie połączone bierze najwyższą wagę i dostaje dopisek `(×N)` |
| ocena punktu listy | 100 minus suma wag ustaleń punktu, nie mniej niż 0 |
| ocena łączna | średnia ocen punktów ważona `weights` |
| `REJECT` | ustalenie `critical` o pewności co najmniej 0,5 |
| `REQUEST_CHANGES` | ustalenie o wadze co najmniej `block_on`, ocena recenzenta `fail` albo ocena łączna poniżej `min_score` |
| `INCOMPLETE` | brak oceny któregokolwiek recenzenta przy braku ustaleń blokujących i ocen `fail`; ma pierwszeństwo przed progiem `min_score`, który nie jest wtedy sprawdzany |
| `APPROVE_WITH_COMMENTS` | pozostały ustalenia inne niż `info` |
| `APPROVE` | brak ustaleń albo wyłącznie `info` |

## Przykłady

Wyniki pochodzą z próby w repozytorium próbnym. Przegląd pracy agenta `#1` we własnym worktree, dwa punkty listy:

```json
{ "number": 1, "checklist": ["correctness", "naming"] }
```

```text
review-1 REQUEST_CHANGES ocena 78/100; ustalenia 1 (wysoka 1); recenzenci 2/2; koszt 0.50 USD
correctness 78 · naming 78
1. [wysoka] correctness+naming src/b.ts:1 Stała b nie jest używana przez żaden moduł — Dodać użycie albo usunąć stałą. (×2)
```

Ponowny odczyt z dowodami, tylko ustalenia o wadze co najmniej wysokiej:

```json
{ "action": "show", "review_id": "review-1", "min_severity": "high", "detail": true }
```

```text
review-1 REQUEST_CHANGES ocena 78/100; ustalenia 1 (wysoka 1); recenzenci 2/2; koszt 0.50 USD
correctness 78 · naming 78
1. [wysoka] correctness+naming src/b.ts:1 Stała b nie jest używana przez żaden moduł — Dodać użycie albo usunąć stałą. (×2)
1. Żaden plik w src nie importuje b.
```

Werdykt z gotowych raportów:

```json
{ "action": "combine", "reports": [
  { "item": "security", "reviewer": "audyt zewnętrzny", "result": { "verdict": "fail", "summary": "Sekret w kodzie.", "findings": [ { "severity": "critical", "file": "src/config.ts", "line": 4, "title": "Klucz API zapisany w kodzie", "fix": "Przenieść do zmiennej środowiska.", "confidence": 0.9 } ] } },
  { "item": "coverage", "result": { "verdict": "pass", "findings": [] } } ] }
```

```text
review-3 REJECT ocena 78/100; ustalenia 1 (krytyczna 1); recenzenci 2/2
security 64 · coverage 100
1. [krytyczna] security src/config.ts:4 Klucz API zapisany w kodzie — Przenieść do zmiennej środowiska.
```

Wykaz przeglądów sesji:

```json
{ "action": "list" }
```

```text
review-1 request_changes 78/100 ustaleń 1 — zmiany agenta #1 względem 3766dcd8bd
review-2 request_changes 91/100 ustaleń 1 — pliki: 1
```

## Zasady działania

- Każde polecenie działa w tle: potwierdzenie `work-N` wraca natychmiast, a wynik przychodzi zdarzeniem `result`. Zadanie polecenia `start` trwa do końca pracy panelu. Narzędzie nie ma parametru oczekiwania.
- Do kontekstu trafia najwyżej 1000 znaków wyniku (zmiana przez `max_chars`); pełny wynik leży w `$DANACO_SESSION/native/results/work-N.txt`, a materiał i raport z pełnymi raportami recenzentów w `$DANACO_SESSION/native/agents/review/review-N/` (`material.diff`, `report.json`).
- Recenzenci są agentami tylko do odczytu: mają numery `#N`, stoją w `AgentList` i kosztują; liczba recenzentów to liczba punktów listy razy `panel_size`, najwyżej 10 (limit Operatora).
- Wartości wyglądające na sekrety są w materiale maskowane.
- Awaria jednego recenzenta nie przerywa panelu; brak jego oceny jest wierszem `BRAK OCENY punkt recenzent: przyczyna` i daje decyzję `INCOMPLETE`, o ile nie ma ustaleń blokujących.
- Zmiana plików przedmiotu w trakcie pracy panelu jest zgłaszana w drugim wierszu wyniku ostrzeżeniem `UWAGA: pliki przedmiotu przeglądu zmieniły się w trakcie pracy panelu`.

## Pułapki i typowe błędy

- `ERR invalid_argument: Parametry revision, staged wykluczają się.` — podaj jeden cel przeglądu.
- `ERR nothing_to_review: Brak zmian do przeglądu: zmiany drzewa roboczego względem HEAD.` — drzewo jest czyste; wskaż `revision`, `files` albo `number`.
- `ERR no_worktree: Agent #2 nie ma własnego worktree.` — użyj przeglądu drzewa roboczego bez `number`.
- `ERR nothing_to_review: Brak zmian do przeglądu: rewizja HEAD.` — rewizja nie zmienia żadnych plików. Pierwsza rewizja repozytorium (bez rodzica) jest przeglądana względem pustego drzewa, więc jej pliki są materiałem przeglądu. `ERR not_found: Brak pliku: …` — plik z `files` nie istnieje.
- `ERR panel_too_large: Panel liczy 15 recenzentów, limit Operatora 10.` — zmniejsz `panel_size` albo `checklist`.
- `ERR too_large` — materiał ponad limit; zawęź przegląd przez `files` albo `revision`.
- Ustalenia dwóch punktów listy w tym samym wierszu pliku są łączone w jedno, także gdy opisują różne problemy; pełne raporty recenzentów są w `report.json`.
- Filtry polecenia `show` zawężają wykaz ustaleń, nie zmieniają decyzji ani oceny w pierwszym wierszu.
- Pełna lista z `panel_size: 1` to pięciu agentów; koszt ogranicza `checklist` i `budget_usd`.

## Pozostałe komunikaty błędów

Komunikaty rzadziej spotykane; każdy kończy wywołanie bez uruchomienia recenzentów.

- `ERR invalid_argument: Niepoprawna nazwa rewizji: -x.` — nazwa zaczyna się od myślnika albo zawiera znaki spoza nazw git.
- `ERR agent_not_found: Brak agenta #9 …`
- `ERR review_not_found: Brak przeglądu review-9.` — identyfikatory podaje `list`.

## Narzędzia powiązane

- `AgentMerge` — przeniesienie zmian agenta do drzewa głównego po przeglądzie z `number`.
- `AgentStart` — agent, którego praca podlega przeglądowi; także pojedynczy weryfikator z własnym zadaniem.
- `GitReview` — samokontrola różnic bez agentów przed rewizją; `AgentReview` daje ocenę merytoryczną z werdyktem.
- `AgentHandback` — zwrot wyniku agenta w dowolnym schemacie zlecającego; raporty recenzentów mają schemat stały.

<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- Support: support@danaco-group.pl -->
