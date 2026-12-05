<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- https://github.com/DanacoOfficial | support@danaco-group.pl -->
<!-- -->
<!-- Module:           packages/engine/src/tools/native/files/delete/PROGRAM.md -->
<!-- Responsibility:   Documents PROGRAM.md. -->
<!-- Dependencies:     none -->
<!-- Author:           Danaco Official -->
<!-- Version:          1.1.0, 2026-12-05 -->
<!-- License:          see the LICENSE file or https://www.danaco-group.pl -->
# Program Files — podkatalog `delete`

| | |
|---|---|
| **Klucz programu** | `files` |
| **Katalog** | `native/files/delete` (eksport `tools` z `index.ts`) |
| **Licencja** | `native/files/delete/LICENSE` |
| **Warstwa** | `native/core` (wykonanie w tle, doręczenie, limit znaków), `native/safety` (plany, kosz sesji, dziennik, cofanie, kontrola kompletności) |

## Narzędzia

| Narzędzie | Nazwa MCP | Polecenia | Licencja | Status |
|---|---|---|---|---|
| `Delete` | brak (nowe; zastępuje `rm` w `Bash` i `Remove-Item` w `PowerShell`) | `plan`, `apply`, `restore`, `list` | `LICENSE` | zbudowane |

## Polecenia

| Polecenie | Skutek | Parametry |
|---|---|---|
| `plan` (domyślne) | podgląd z identyfikatorem planu; niczego nie usuwa | `paths`*, `recursive`, `on_missing`, `root`, `check_references` |
| `apply` | przenosi pozycje planu do kosza sesji jedną operacją | `plan_id`* |
| `restore` | przywraca pozycje operacji usunięcia | `operation_id`*, `paths`, `force` |
| `list` | wykaz kosza sesji | `limit`, `restored` |

Parametr wspólny rdzenia: `max_chars`.

## Ulepszenia względem MCP

MCP nie ma narzędzia usuwania; agent używa `rm` w `Bash`, które przenosi pliki do kosza serwera bez podglądu, bez kontroli odwołań i bez cofnięcia z poziomu sesji.

| Ulepszenie | Test |
|---|---|
| dwa kroki z planem jednorazowym, który traci ważność po zmianie plików | `plan traci ważność po zmianie pliku i jest jednorazowy` |
| kontrola odwołań do plików modułów z wnętrza usuwanego katalogu, w podglądzie i w wyniku | `katalog: odwołanie do pliku z wnętrza usuwanego katalogu…` (`tests/sidecontent.test.ts`) |
| kosz w katalogu sesji, przywracanie całości albo wybranych pozycji, wykaz kosza | `podgląd niczego nie usuwa…`, `przywrócenie wybranych pozycji, konflikt i wymuszenie` |
| odmowa dla katalogu roboczego, katalogu sesji i punktów montowania | `ścieżki niedozwolone są odrzucane` |
| wzorce nazw i usuwanie dowiązania bez naruszenia celu | `wzorce nazw…`, `dowiązanie jest usuwane bez naruszenia celu` |
| sterowanie Operatora: limity liczby plików i rozmiaru, katalogi dozwolone, wyłączenie kontroli odwołań | `limity Operatora…`, `kontrolę odwołań wyłącza parametr oraz ustawienie Operatora` |

## Połączenia dla integratora

- `native/files/index.ts` dołącza eksport `tools` z `native/files/delete/index.ts`.
- Strażnice `Bash` i `PowerShell` wskazują `Delete` przy wzorcach usuwania (`rm`, `rm -r`, `find -delete`, `Remove-Item`) — zmiana w `native/terminal` i `native/safety/commands.ts`, poza tym katalogiem.
- `Undo` (`native/safety`) cofa operacje `Delete` bez dodatkowego połączenia: obie strony używają tego samego dziennika sesji.

<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- Support: support@danaco-group.pl -->
