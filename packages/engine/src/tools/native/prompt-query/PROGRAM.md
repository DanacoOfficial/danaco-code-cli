<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- https://github.com/DanacoOfficial | support@danaco-group.pl -->
<!-- -->
<!-- Module:           packages/engine/src/tools/native/prompt-query/PROGRAM.md -->
<!-- Responsibility:   Documents PROGRAM.md. -->
<!-- Dependencies:     none -->
<!-- Author:           Danaco Official -->
<!-- Version:          1.1.0, 2026-12-05 -->
<!-- License:          see the LICENSE file or https://www.danaco-group.pl -->

# Program PromptQuery

| | |
|---|---|
| **Klucz programu** | `prompt-query` |
| **Katalog** | `native/prompt-query` (eksport `tools` z `index.ts`) |
| **Licencja** | `native/prompt-query/LICENSE` |
| **Rola** | kolejka promptów Operatora: Operator zapisuje wiadomości, gdy model pracuje; po każdej turze zakończonej raportem końcowym model otrzymuje dokładnie jedną, pierwszą w bieżącej kolejności |
| **Obszar sesji** | `$DANACO_SESSION/native/prompt-query/` (`queue.json`, `queue.lock`, `released/prompt-N.txt`) |
| **Rola wymagana** | rola Operatora rdzenia (`context.call.role`, nadawana przez `executor.submit(…, { role: "operator" })`); bez niej każde polecenie poza `count` kończy się odmową |
| **Interfejs udostępniany** | `createPromptRelease(opcje).turnEnded(sygnał)` — mechanizm wydawania wywoływany przez Code CLI po zakończeniu tury |
| **Polecenie konsolowe** | `bun native/prompt-query/cli.ts` |
| **Opis** | `native/prompt-query/README.md` |

## Narzędzia

| Narzędzie | Nazwa MCP | Polecenia | Licencja | Status |
|---|---|---|---|---|
| `PromptQuery` | — (nowe) | `count`, `list`, `show`, `add`, `edit`, `move`, `first`, `last`, `swap`, `order`, `remove`, `skip`, `requeue`, `clear`, `pause`, `resume` | `LICENSE` | zbudowane |

## Polecenia

Parametr wyboru: `action` (domyślnie `count`). Parametr wspólny: `max_chars`. Pozycję wskazuje stały identyfikator `prompt-N` albo bieżący numer kolejny.

| Polecenie | Rola Operatora | Skutek | Parametry |
|---|---|---|---|
| `count` | nie | liczba pozycji oczekujących i stan wydawania | — |
| `list` | tak | wykaz numerowany kolejki i historia | `scope` (`queue`, `history`, `all`; domyślnie `all`) |
| `show` | tak | pełna treść i metadane pozycji z kolejki albo historii | `item` (wymagany) |
| `add` | tak | dodaje jedną albo wiele pozycji | `content` albo `contents`, `position` (domyślnie koniec) |
| `edit` | tak | zmienia treść pozycji oczekującej | `item`, `content` (wymagane) |
| `move` | tak | przenosi pozycję na wskazane miejsce | `item`, `position` (wymagane) |
| `first`, `last` | tak | przenosi pozycję na początek albo koniec | `item` (wymagany) |
| `swap` | tak | zamienia dwie pozycje miejscami | `item`, `other` (wymagane) |
| `order` | tak | ustawia całą kolejność od nowa | `items` (wymagany, wszystkie pozycje kolejki) |
| `remove` | tak | usuwa pozycje; wpis zostaje w historii jako usunięty | `item` albo `items` |
| `skip` | tak | pomija pozycję bez wydania | `item` (domyślnie pierwsza w kolejce) |
| `requeue` | tak | wstawia pozycję z historii jako nową pozycję kolejki | `item` (wymagany), `position` |
| `clear` | tak | czyści kolejkę, historię albo jedno i drugie | `scope` (domyślnie `queue`) |
| `pause`, `resume` | tak | wstrzymuje albo wznawia wydawanie | — |

Kolumna „Rola Operatora”: polecenia `list`, `show`, `add`, `move`, `first`, `last`, `swap` i `order` przyjmują także wywołanie z upoważnieniem asystenta (`{ role: "assistant", actor: "SubcorAssist" }`, nadawane przez kod połączeń asystentów wywołaniom modelu koordynatora); pozycja dodana tą drogą ma pochodzenie `origin: "SubcorAssist"`, jest oznaczona w wykazie i wydawana z nagłówkiem koordynatora zdarzeniem `assistant`. Stan `queue.json` chroni pieczęć integralności rdzenia: pozycja zmieniona poza uprawnionym kodem nie jest wydawana.

## Zastosowanie wymagań wspólnych

| Wymaganie | Realizacja |
|---|---|
| Zawsze w tle | każde wywołanie jest zadaniem `work-N` wykonawcy rdzenia; narzędzie sterujące (`control`), więc nie czeka w kolejce zadań |
| Brak oczekiwania | brak parametru czekającego; oczekiwanie na blokadę pliku stanu jest ograniczone ustawieniem `LOCK_TIMEOUT_MS` i kończy się błędem `queue_busy` |
| Samoczynne doręczenie | wynik polecenia jest zdarzeniem `result`; pozycja wydana po turze jest osobnym zdarzeniem `result` o `tool: "PromptQuery"`, `command: "release"` |
| Tani wynik | wiersz skutku i wykaz z treścią skróconą do 80 znaków; limit 1000 znaków i plik pełnego wyniku zapewnia rdzeń |
| Katalog sesji | cały stan w `$DANACO_SESSION/native/prompt-query/`; zapis atomowy, blokada między procesami |
| Uprawnienia | polecenia zmieniające i odczytujące treść wymagają roli Operatora; odmowa trafia do dziennika audytu; treść pozycji nie jest zapisywana w dzienniku |
| Nagłówek, licencja | każdy plik `.ts` zaczyna się nagłówkiem; `LICENSE` wymienia narzędzie `PromptQuery` |

<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- Support: support@danaco-group.pl -->
