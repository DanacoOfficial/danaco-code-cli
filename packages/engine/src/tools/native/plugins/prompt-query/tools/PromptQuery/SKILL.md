---
name: prompt-query
description: "Kolejka wiadomości Operatora dla agenta: jedna pozycja wydawana po każdej turze zakończonej raportem końcowym; polecenia dodawania, podglądu, zmiany kolejności, pomijania, usuwania, ponownego wstawiania oraz wstrzymania i wznowienia wydawania. Używaj, gdy pada „dodaj to do kolejki”, „ile wiadomości czeka w kolejce”, „przesuń ten prompt na początek”, „wstrzymaj kolejkę”, „pokaż historię kolejki”, oraz gdy agent ma sprawdzić, czy po raporcie końcowym nadejdzie kolejna wiadomość Operatora."
license: "Plik LICENSE pluginu prompt-query"
metadata:
  tool: PromptQuery
  plugin: prompt-query
  version: "1.1.0"
---
<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- https://github.com/DanacoOfficial | support@danaco-group.pl -->
<!-- -->
<!-- Module:           packages/engine/src/tools/native/plugins/prompt-query/tools/PromptQuery/SKILL.md -->
<!-- Responsibility:   Documents SKILL.md. -->
<!-- Dependencies:     none -->
<!-- Author:           Danaco Official -->
<!-- Version:          1.1.0, 2026-12-05 -->
<!-- License:          see the LICENSE file or https://www.danaco-group.pl -->

# PromptQuery — kolejka wiadomości Operatora wydawanych po turze

## Do czego służy

`PromptQuery` prowadzi kolejkę wiadomości, które Operator zapisuje w czasie pracy agenta. Po każdej turze agenta zakończonej raportem końcowym kolejka wydaje dokładnie jedną pozycję, pierwszą w bieżącej kolejności; agent otrzymuje ją jako kolejną wiadomość Operatora. Kolejka służy Operatorowi, nie agentowi: bez roli Operatora dostępne jest wyłącznie polecenie `count`, które zwraca wiersz `oczekujące: N, wydawanie aktywne` albo `…, wydawanie wstrzymane`. Polecenia zmieniające zwracają wiersz skutku i wykaz numerowany kolejki po zmianie.

## Kiedy używać, a kiedy innego narzędzia

| Zadanie | Kto wywołuje | Narzędzie |
|---|---|---|
| ile wiadomości Operatora czeka i czy wydawanie jest wstrzymane | agent albo Operator | `PromptQuery` `count` |
| zapisanie kolejnych poleceń dla agenta w czasie jego pracy | wyłącznie Operator | `PromptQuery` `add` |
| zmiana kolejności, treści, pominięcie, usunięcie, ponowne wstawienie | wyłącznie Operator | `PromptQuery` `move`, `first`, `last`, `swap`, `order`, `edit`, `skip`, `remove`, `requeue` |
| wstrzymanie i wznowienie wydawania | wyłącznie Operator | `PromptQuery` `pause`, `resume` |
| redakcja surowej treści Operatora w prompt przed wstawieniem do kolejki | wyłącznie Operator | `SubpromAssist` (zatwierdzenie z celem `queue` dodaje pozycję kolejki) |
| wiadomość Operatora do agenta natychmiast, bez czekania na koniec tury | wyłącznie Operator | `SubcorAssist` `tell` |
| własna lista zadań agenta | agent | `TaskCreate` i pozostałe narzędzia zadań |

## Polecenia i parametry

Polecenie wybiera parametr `action` (domyślnie `count`). Pozycję wskazuje stały identyfikator `prompt-N` albo bieżący numer kolejny zapisany jako napis (`"3"`); numer kolejny jest miejscem w kolejce, zawsze ciągłym od 1, i zmienia się po każdej zmianie kolejności. Numery w jednym wywołaniu odnoszą się do kolejności sprzed zmiany.

| Parametr | Typ | Opis i wartość domyślna |
|---|---|---|
| `action` | jedno z szesnastu poleceń | Polecenie. Domyślnie `count`. |
| `item` | string: `prompt-N` albo numer kolejny | Pozycja. W poleceniu `skip` pominięcie wskazuje pierwszą pozycję. |
| `other` | string: `prompt-N` albo numer kolejny | Druga pozycja zamiany w poleceniu `swap`. |
| `items` | array<string>, od 1 pozycji | Wiele pozycji (`remove`) albo pełna nowa kolejność (`order`). |
| `content` | string, od 1 znaku | Treść jednej pozycji; najwyżej 100000 znaków (limit Operatora). |
| `contents` | array<string>, od 1 pozycji | Treści wielu pozycji w kolejności dodania. |
| `position` | integer ≥ 1 | Miejsce docelowe liczone od 1; wartość większa od długości kolejki oznacza koniec. Domyślnie koniec kolejki. |
| `scope` | `queue`, `history`, `all` | Zakres. Domyślnie `all` w poleceniu `list` i `queue` w poleceniu `clear`. |
| `max_chars` | integer ≥ 0 | Limit znaków wyniku w kontekście. Domyślnie 1000. |

| Polecenie | Rola Operatora | Parametry wymagane | Parametry opcjonalne | Skutek i wynik |
|---|---|---|---|---|
| `count` | nie | — | — | `oczekujące: 3, wydawanie aktywne` |
| `list` | tak | — | `scope` | wykaz numerowany kolejki i historia od najnowszego wpisu; treść skrócona do 80 znaków w wierszu |
| `show` | tak | `item` | — | wiersz metadanych i pełna treść pozycji z kolejki albo historii |
| `add` | tak | `content` albo `contents` (dokładnie jedno) | `position` | `dodano: prompt-5 nr 1` i wykaz kolejki |
| `edit` | tak | `item`, `content` | — | zmiana treści pozycji oczekującej |
| `move` | tak | `item`, `position` | — | przeniesienie na wskazane miejsce |
| `first` | tak | `item` | — | przeniesienie na początek |
| `last` | tak | `item` | — | przeniesienie na koniec |
| `swap` | tak | `item`, `other` | — | zamiana miejscami dwóch różnych pozycji |
| `order` | tak | `items` | — | cała kolejność od nowa; lista musi wymienić wszystkie pozycje kolejki |
| `remove` | tak | `item` albo `items` (dokładnie jedno) | — | usunięcie; wpis historii ze stanem „usunięta” |
| `skip` | tak | — | `item` | pominięcie bez wydania; wpis historii ze stanem „pominięta” |
| `requeue` | tak | `item` (identyfikator z historii) | `position` | nowa pozycja kolejki o tej samej treści i nowym identyfikatorze |
| `clear` | tak | — | `scope` | wyczyszczenie kolejki (pozycje trafiają do historii jako usunięte), historii albo obu |
| `pause` | tak | — | — | wstrzymanie wydawania; kolejkę nadal można zmieniać |
| `resume` | tak | — | — | wznowienie wydawania od następnej zakończonej tury |

## Przykłady

Agent sprawdza, czy po raporcie końcowym nadejdzie kolejna wiadomość (polecenie domyślne):

```json
{}
```

```text
oczekujące: 2, wydawanie wstrzymane
```

Operator dodaje trzy pozycje:

```json
{ "action": "add", "contents": ["Uruchom testy programu files i podaj liczbę zaliczonych.", "Zrób rewizję zmian z opisem po polsku.", "Zaktualizuj README programu."] }
```

```text
dodano: prompt-1 nr 1, prompt-2 nr 2, prompt-3 nr 3
Kolejka: 3, wydawanie aktywne
1. prompt-1  Uruchom testy programu files i podaj liczbę zaliczonych.
2. prompt-2  Zrób rewizję zmian z opisem po polsku.
3. prompt-3  Zaktualizuj README programu.
```

Operator wstawia pozycję na początek:

```json
{ "action": "add", "content": "Najpierw sprawdź stan repozytorium.", "position": 1 }
```

```text
dodano: prompt-4 nr 1
Kolejka: 4, wydawanie aktywne
1. prompt-4  Najpierw sprawdź stan repozytorium.
2. prompt-1  Uruchom testy programu files i podaj liczbę zaliczonych.
3. prompt-2  Zrób rewizję zmian z opisem po polsku.
4. prompt-3  Zaktualizuj README programu.
```

Zamiana według numerów kolejnych:

```json
{ "action": "swap", "item": "1", "other": "4" }
```

```text
zamieniono: prompt-4 nr 4, prompt-3 nr 1
Kolejka: 4, wydawanie aktywne
1. prompt-3  Zaktualizuj README programu.
2. prompt-1  Uruchom testy programu files i podaj liczbę zaliczonych.
3. prompt-2  Zrób rewizję zmian z opisem po polsku.
4. prompt-4  Najpierw sprawdź stan repozytorium.
```

Podgląd pozycji:

```json
{ "action": "show", "item": "prompt-1" }
```

```text
prompt-1 nr 2: oczekuje; dodano 2026-11-20T01:19:52Z
Uruchom testy programu files i podaj liczbę zaliczonych.
```

Pominięcie pierwszej pozycji:

```json
{ "action": "skip" }
```

```text
pominięto: prompt-3
Kolejka: 3, wydawanie aktywne
1. prompt-1  Uruchom testy programu files i podaj liczbę zaliczonych.
2. prompt-2  Zrób rewizję zmian z opisem po polsku.
3. prompt-4  Najpierw sprawdź stan repozytorium.
```

Ponowne wstawienie usuniętej pozycji (po `remove` z `items: ["prompt-1", "prompt-2"]` i `edit` pozycji `prompt-4`):

```json
{ "action": "requeue", "item": "prompt-2" }
```

```text
wstawiono ponownie: prompt-5 nr 2
Kolejka: 2, wydawanie aktywne
1. prompt-4  Sprawdź stan repozytorium i gałąź.
2. prompt-5  Zrób rewizję zmian z opisem po polsku.
```

Wykaz z historią po wstrzymaniu wydawania (`pause`):

```json
{ "action": "list" }
```

```text
Kolejka: 2, wydawanie wstrzymane
1. prompt-4  Sprawdź stan repozytorium i gałąź.
2. prompt-5  Zrób rewizję zmian z opisem po polsku.
Historia: 3
prompt-2  usunięta 2026-11-20T01:20:01Z  Zrób rewizję zmian z opisem po polsku.
prompt-1  usunięta 2026-11-20T01:20:01Z  Uruchom testy programu files i podaj liczbę zaliczonych.
prompt-3  pominięta 2026-11-20T01:20:01Z  Zaktualizuj README programu.
```

Wywołanie polecenia Operatora przez agenta (bez roli):

```json
{ "action": "list" }
```

```text
ERR operator_required: Polecenie list wymaga roli Operatora. Bez tej roli dostępne jest wyłącznie polecenie count.
```

## Obsługa przez Operatora

Polecenie konsolowe w terminalu Operatora (katalog `native/`):

```bash
bun prompt-query/cli.ts --session /ścieżka/katalogu/sesji add "Uruchom testy" "Zrób rewizję"
bun prompt-query/cli.ts list            # sesja ze zmiennej DANACO_SESSION
bun prompt-query/cli.ts move prompt-2 1
bun prompt-query/cli.ts pause
```

Polecenia konsoli odpowiadają poleceniom narzędzia: `count`, `list [queue|history|all]`, `show POZYCJA`, `add TREŚĆ...` (każdy argument to jedna pozycja, `-` czyta treść ze standardowego wejścia), `edit POZYCJA TREŚĆ`, `move POZYCJA MIEJSCE`, `first`, `last`, `swap POZYCJA POZYCJA`, `order POZYCJA...`, `remove POZYCJA...`, `skip [POZYCJA]`, `requeue POZYCJA`, `clear [queue|history|all]`, `pause`, `resume`. Opcje: `--session KATALOG`, `--position N` (dla `add` i `requeue`), `--json`, `--help`. Kody wyjścia: 0 sukces, 1 błąd polecenia, 2 błędne użycie. Polecenia inne niż `count` wymagają terminala.

Zmienne Operatora `DANACO_TOOLS_PROMPT_QUERY_<NAZWA>` (wartość błędna daje domyślną):

| Zmienna | Znaczenie | Domyślnie |
|---|---|---|
| `QUEUE_MAX` | największa liczba pozycji oczekujących | 500 |
| `CONTENT_MAX` | największa długość treści pozycji w znakach | 100000 |
| `HISTORY_MAX` | liczba zachowanych wpisów historii | 1000 |
| `LOCK_TIMEOUT_MS` | limit oczekiwania na blokadę stanu | 5000 |
| `LOCK_STALE_MS` | wiek, po którym blokada jest uznawana za porzuconą | 30000 |

Reguły wydawania: jedna pozycja na turę zakończoną raportem końcowym, niezależnie od zadań w tle; tura przerwana albo zakończona błędem niczego nie wydaje; pozycja wydana przechodzi do historii, zanim trafi do agenta, więc nie wychodzi dwa razy, także po restarcie. Pozycja wydana bez potwierdzenia doręczenia ma w historii dopisek „bez potwierdzenia doręczenia”; przywraca ją `requeue`. Pełna treść pozycji wydanej leży w `$DANACO_SESSION/native/prompt-query/released/prompt-N.txt`.

## Zasady działania

- Wywołanie działa w tle: potwierdzenie `work-N` wraca natychmiast, wynik przychodzi zdarzeniem `result`. Narzędzie nie ma parametru oczekiwania.
- Do kontekstu trafia najwyżej 1000 znaków wyniku (`max_chars`); pełny wynik leży w `$DANACO_SESSION/native/results/work-N.txt`.
- Rola Operatora: wszystkie polecenia poza `count` wymagają roli, którą nadaje wyłącznie Code CLI poleceniu wpisanemu przez Operatora. Wejście narzędzia roli nie niesie, więc agent nie zmienia kolejki ani nie czyta jej treści przed wydaniem.
- Agent widzi wyłącznie: wynik `count` oraz pozycję wydaną po swojej turze, doręczoną jako wiadomość Operatora z wierszem `[Wiadomość Operatora z kolejki, pozycja prompt-N]` (pozycja dodana przez koordynatora: `[Wiadomość koordynatora <nazwa> z kolejki, …]`). Taką wiadomość wykonuje jak każde polecenie Operatora.
- Zmiana jest transakcją z zapisem atomowym; nie ma podglądu ani `Undo`. Pozycję usuniętą albo pominiętą przywraca `requeue`; historii wyczyszczonej przez `clear` nie da się odtworzyć.

## Pułapki i typowe błędy

- `ERR operator_required: Polecenie list wymaga roli Operatora.` — agent ma wyłącznie `count`; nie ponawiaj i nie szukaj obejścia przez pliki ani terminal.
- `ERR invalid_argument: Podaj content albo contents.` — `add` wymaga dokładnie jednego z dwóch parametrów; to samo dotyczy `item` i `items` w `remove`.
- `ERR invalid_argument: Nowa kolejność wymienia 1 z 3 pozycji. Podaj wszystkie pozycje kolejki.` — `order` wymaga wszystkich pozycji kolejki; `Zamiana wymaga dwóch różnych pozycji.` — `swap` z tą samą pozycją.
- `ERR not_found: Brak pozycji nr 9 w kolejce.` — numer kolejny zmienił się po wcześniejszej zmianie; używaj identyfikatora `prompt-N`. `Brak pozycji prompt-N w historii.` — `requeue` pozycji, która nadal oczekuje.
- `remove` z `items` jest niepodzielne: jedna pozycja spoza kolejki odrzuca całe wywołanie.
- `ERR queue_empty` (`skip` na pustej kolejce), `ERR queue_full` (ponad 500 pozycji), `ERR content_too_long`, `ERR queue_busy` (blokada innego procesu; ponów), `ERR state_corrupt` (uszkodzony plik stanu; naprawia Operator).
- Wstrzymanie (`pause`) nie blokuje zmian kolejki, a `count` nadal podaje liczbę pozycji.

## Dalsze komunikaty i uwagi

- `ERR invalid_argument: role: nieznane pole` — roli nie da się podać w wejściu.
- `requeue` tworzy pozycję o nowym identyfikatorze; pierwotny wpis zostaje w historii.

## Narzędzia powiązane

- `SubpromAssist` — asystent promptu Operatora; zatwierdzona propozycja z celem `queue` staje się pozycją tej kolejki.
- `SubcorAssist` — koordynator Operatora; jego polecenie `tell` wysyła wiadomość Operatora natychmiast, bez kolejki, a sam asystent może porządkować kolejkę w imieniu Operatora.
- `TaskCreate` — lista zadań agenta; kolejka przechowuje wiadomości Operatora, a nie zadania agenta.

<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- Support: support@danaco-group.pl -->
