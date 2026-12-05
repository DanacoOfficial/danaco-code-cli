---
name: agent-debug
description: "Agent debugowania w pracy ciągłej: czyta wszystkie wiersze wszystkich plików zakresu jednego repozytorium, szuka przyczyny błędu, może poprawiać odczytany kod i nie zakończy pracy przed pełnym pokryciem; stan, pokrycie, ustalenia z dowodami, zatrzymanie i wykaz przebiegów. Używaj, gdy pada „znajdź przyczynę błędu w całym repozytorium”, „przeczytaj cały kod i znajdź błąd”, „debuguj do skutku”, „jakie jest pokrycie odczytu”, „co ustalił agent debugowania”."
license: "Plik LICENSE pluginu agent"
metadata:
  tool: AgentDebug
  plugin: agent
  version: "1.1.0"
---
<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- https://github.com/DanacoOfficial | support@danaco-group.pl -->
<!-- -->
<!-- Module:           packages/engine/src/tools/native/plugins/agent/tools/AgentDebug/SKILL.md -->
<!-- Responsibility:   Documents SKILL.md. -->
<!-- Dependencies:     none -->
<!-- Author:           Danaco Official -->
<!-- Version:          1.1.0, 2026-12-05 -->
<!-- License:          see the LICENSE file or https://www.danaco-group.pl -->

# AgentDebug — agent debugowania z pełnym odczytem kodu

## Do czego służy

`AgentDebug` uruchamia agenta, który czyta każdy wiersz każdego pliku zakresu jednego repozytorium git, szuka przyczyny opisanego błędu i może poprawiać odczytany kod. Reguły egzekwuje narzędzie, a nie treść zadania: agent ma wyłącznie wyszukiwanie plików, wyszukiwanie treści, odczyt i edycję wewnątrz repozytorium, a próba zakończenia pracy przed pokryciem 100% jest odrzucana. Wynik polecenia `start` to wiersz stanu przebiegu `run-N` z pokryciem, potwierdzenie pełnego pokrycia albo wykaz nieodczytanych wierszy, ustalenia z miejscem i dowodem, edycje z identyfikatorami cofnięcia i katalog przebiegu.

## Kiedy używać, a kiedy innego narzędzia

| Zadanie | Narzędzie |
|---|---|
| błąd o nieznanej przyczynie, wymagany odczyt całego kodu z mierzonym pokryciem | `AgentDebug` z `action: "start"` |
| ten sam odczyt ograniczony do części repozytorium | `AgentDebug` ze `scope` |
| postęp przebiegu, nieodczytane wiersze, dotychczasowe ustalenia | `AgentDebug` z `status`, `coverage`, `findings` |
| naprawa w znanym miejscu albo zadanie wymagające poleceń i testów | `AgentStart` |
| ocena gotowej zmiany | `AgentReview` |
| cofnięcie edycji agenta debugowania | `Undo` z identyfikatorem `op-N` |
| wyszukanie wzorca w kodzie bez agenta | `SearchContent` |

## Polecenia i parametry

Polecenie wybiera parametr `action`; jest wymagany i nie ma wartości domyślnej.

| Polecenie | Skutek | Parametry |
|---|---|---|
| `start` | uruchamia przebieg; zadanie trwa do jego końca | `repository` i `goal` (wymagane), `scope`, `time_limit_s`, `token_limit`, `model` |
| `status` | wiersz stanu: pokrycie, pliki i wiersze odczytane i pozostałe, edycje, ustalenia, kroki, czas, tokeny, limit | `run_id` |
| `coverage` | nieodczytane pliki i zakresy wierszy | `run_id` |
| `findings` | ustalenia: miejsce, opis, dowód, wykonana edycja | `run_id` |
| `stop` | zatrzymuje przebieg | `run_id` (wymagany), `reason` |
| `list` | wykaz przebiegów sesji | — |

| Parametr | Typ | Wymagany | Opis i wartość domyślna |
|---|---|---|---|
| `action` | `start`, `status`, `coverage`, `findings`, `stop`, `list` | tak | Polecenie. |
| `repository` | string | dla `start` | Katalog główny repozytorium git; podkatalog jest odrzucany z podaniem katalogu głównego. |
| `goal` | string | dla `start` | Cel debugowania albo opis błędu, od 10 do 20000 znaków. |
| `scope` | array<string> | nie | Wzorce glob ścieżek względnych zawężające zakres, najwyżej 50, każdy do 500 znaków. Domyślnie wszystkie pliki tekstowe śledzone przez git. |
| `time_limit_s` | integer 0–2592000 | nie | Limit czasu pracy w sekundach; 0 oznacza pracę bez limitu. Domyślnie 0. |
| `token_limit` | integer ≥ 0 | nie | Limit sumy tokenów wejścia i wyjścia modelu; 0 oznacza pracę bez limitu. Domyślnie 0. |
| `model` | string | nie | Nazwa modelu, do 100 znaków. Domyślnie model domyślny podłączenia. |
| `run_id` | string `run-N` | dla `stop` | Identyfikator przebiegu. W `status`, `coverage` i `findings` domyślnie najnowszy przebieg sesji. |
| `reason` | string | nie | Powód zatrzymania do dziennika, od 1 do 300 znaków. Domyślnie znacznik zatrzymującego. |
| `max_chars` | integer ≥ 0 | nie | Limit znaków wyniku w kontekście. Domyślnie 1000. |

Zakres plików powstaje przy starcie: pliki śledzone przez git, zawężone wzorcami `scope`, bez plików binarnych, dowiązań symbolicznych i plików nieobecnych w drzewie roboczym. Pliki ignorowane i nieśledzone do zakresu nie należą.

Stany przebiegu: `pracuje` (`working`), `ukończony` (`complete`, pełne pokrycie), `niedokończony` (`unfinished`, wyczerpany limit czasu albo tokenów), `zatrzymany` (`stopped`), błąd (`failed`).

Pokrycie liczą wyłącznie wiersze, które odczyt agenta dostarczył w całości; wyszukiwanie go nie zmienia. Zmiana pliku po odczycie, także edycja samego agenta, unieważnia pokrycie zmienionych wierszy i wymaga ponownego odczytu. Edycja jest dozwolona tylko we fragmencie odczytanym w całości; agent nie tworzy i nie usuwa plików.

W trakcie pracy przychodzą samoczynnie zdarzenia `notice`: `start` po ustaleniu zakresu, `progress` po przekroczeniu 25%, 50% i 75% pokrycia, `stall` po serii odrzuconych prób zakończenia bez postępu odczytu.

## Przykłady

Wyniki pochodzą z próby w repozytorium próbnym `/work/projekt` z trzema plikami; `$DANACO_SESSION` oznacza katalog sesji. Przebieg bez limitu:

```json
{ "action": "start", "repository": "/work/projekt", "goal": "Funkcja half zwraca błędną wartość dla liczb parzystych." }
```

```text
run-1 ukończony (pełne pokrycie): pokrycie 100%, plików 3/3 (pozostało 0), wierszy 5/5 (pozostało 0), edycji 1, ustaleń 1, kroków 8, czas 0s, tokeny 1480, limit: bez limitu
potwierdzenie: odczytano wszystkie wiersze wszystkich plików zakresu
ustalenia:
1. src/half.ts:2 — Funkcja half dzieliła przez 3 zamiast przez 2. [op-1]
edycje:
op-1 src/half.ts w. 2-2 +1 −1 (cofnięcie: Undo action=operation operation_id=op-1)
pliki przebiegu: $DANACO_SESSION/native/agents/debug/run-1
```

Zdarzenia `notice` tego przebiegu:

```text
run-1 uruchomiony: plików 3, wierszy 5, limit: bez limitu.
run-1 pracuje: pokrycie 60.0%, plików 1/3 (pozostało 2), wierszy 3/5 (pozostało 2), edycji 0, ustaleń 0, kroków 1, czas 0s, tokeny 150, limit: bez limitu
```

Ustalenia najnowszego przebiegu z dowodem:

```json
{ "action": "findings" }
```

```text
run-1 ustaleń 1
1. src/half.ts:2 — Funkcja half dzieliła przez 3 zamiast przez 2. [op-1]
   dowód: return value / 3;
```

Nieodczytane wiersze najnowszego przebiegu (`run-2`, zakres `src/**`, limit godziny):

```json
{ "action": "coverage" }
```

```text
run-2 pokrycie 0.0%: nieodczytanych plików 2, wierszy 4
src/a.ts: 1
src/half.ts: 1-3
```

Zatrzymanie przebiegu; wynik końcowy przychodzi jako wynik zadania polecenia `start`:

```json
{ "action": "stop", "run_id": "run-2", "reason": "zmiana priorytetu" }
```

```text
run-2: zatrzymywanie; wynik końcowy z wykazem nieodczytanych wierszy zostanie doręczony zdarzeniem zadania work-5.
```

```text
run-2 zatrzymany (zatrzymano): pokrycie 0.0%, plików 0/2 (pozostało 2), wierszy 0/4 (pozostało 4), edycji 0, ustaleń 0, kroków 0, czas 0s, tokeny 0, limit: czas 3600 s
pokrycie niepełne; nieodczytane:
src/a.ts: 1
src/half.ts: 1-3
ustalenia: agent nie podał bloku ustaleń
pliki przebiegu: $DANACO_SESSION/native/agents/debug/run-2
```

Wykaz przebiegów:

```json
{ "action": "list" }
```

```text
run-1 ukończony 100% plików 3/3 edycji 1 ustaleń 1 0s agent:main /work/projekt
run-2 pracuje 0.0% plików 0/2 edycji 0 ustaleń 0 0s agent:main /work/projekt
```

## Zasady działania

- Każde polecenie działa w tle: potwierdzenie `work-N` wraca natychmiast, a wynik przychodzi zdarzeniem `result`. Zadanie polecenia `start` trwa do końca przebiegu; pozostałe polecenia są sterujące i odpowiadają od razu. Narzędzie nie ma parametru oczekiwania.
- Do kontekstu trafia najwyżej 1000 znaków wyniku (zmiana przez `max_chars`); pełny wynik leży w `$DANACO_SESSION/native/results/work-N.txt`, a pliki przebiegu (stan, zakres, pokrycie, ustalenia, edycje, zapis rozmowy) w `$DANACO_SESSION/native/agents/debug/run-N/`.
- Bez limitu przebieg trwa do pełnego pokrycia. Po wyczerpaniu `time_limit_s` albo `token_limit` kończy się stanem `niedokończony` z wykazem nieodczytanych wierszy.
- Edycje agenta przechodzą przez warstwę bezpieczeństwa zapisu: migawka, kontrola składni z samoczynnym wycofaniem i operacja `op-N` cofana przez `Undo`.
- Agent nie wychodzi poza repozytorium ani do katalogu `.git`; wartości wyglądające na sekrety maskowane.
- W sesji pracują najwyżej 4 przebiegi jednocześnie (limit Operatora). Przebieg zatrzymuje ten, kto go uruchomił, albo Operator.

## Pułapki i typowe błędy

- `ERR invalid_argument: action: wymagane` — narzędzie nie ma polecenia domyślnego.
- `ERR not_repository: Katalog nie jest katalogiem głównym repozytorium: /work/projekt/src. Katalog główny: /work/projekt.` — podaj katalog główny, a część repozytorium zawęź przez `scope`.
- `ERR empty_scope: Zakres nie zawiera żadnego pliku tekstowego śledzonego przez git. Wzorce: lib/**.` — wzorce są względne wobec katalogu głównego; pliki nieśledzone nie należą do zakresu.
- `ERR invalid_argument: goal: co najmniej 10 zn.`
- `ERR invalid_argument: run_id: wymagane` — `stop` nie przyjmuje przebiegu domyślnego.
- `ERR not_found: Brak przebiegu run-9.` albo `Sesja nie ma żadnego przebiegu.`
- `ERR not_launcher` — przebieg zatrzymuje uruchamiający albo Operator.
- `ERR service_missing: Interfejs agent_debug_model nie został podłączony.` — polecenie `start` jest niedostępne bez podłączonego interfejsu; pozostałe polecenia działają.
- `ERR limit` — pracuje już limit przebiegów sesji.
- Koszt rośnie z rozmiarem zakresu: każdy wiersz musi zostać odczytany. Duże repozytorium zawężaj przez `scope` albo ustaw limit.
- Agent nie uruchamia poleceń ani testów; poprawkę sprawdza się po przebiegu osobno.

## Narzędzia powiązane

- `AgentStart` — agent ogólny z poleceniami i testami do naprawy w znanym miejscu; `AgentDebug` wymusza pełny odczyt i ma tylko cztery narzędzia.
- `Undo` — cofnięcie edycji agenta debugowania identyfikatorem `op-N` z wyniku.
- `AgentReview` — niezależna ocena poprawek wprowadzonych przez agenta debugowania.

<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- Support: support@danaco-group.pl -->
