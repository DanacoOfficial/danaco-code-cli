<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- https://github.com/DanacoOfficial | support@danaco-group.pl -->
<!-- -->
<!-- Module:           packages/engine/src/tools/native/session/checkpoint/PROGRAM.md -->
<!-- Responsibility:   Documents PROGRAM.md. -->
<!-- Dependencies:     none -->
<!-- Author:           Danaco Official -->
<!-- Version:          1.1.0, 2026-12-05 -->
<!-- License:          see the LICENSE file or https://www.danaco-group.pl -->

# Program Session — punkty kontrolne sesji

| | |
|---|---|
| **Klucz programu** | `session` |
| **Katalog** | `native/session/checkpoint` (eksport `tools` z `index.ts`) |
| **Licencja** | `native/session/checkpoint/LICENSE` |
| **Rola** | zapis stanu plików sesji po każdej turze i na żądanie, porównanie i przywrócenie w dwóch krokach, bez git |
| **Obszar sesji** | `$DANACO_SESSION/native/session/checkpoint/` (`blobs/`, `points/`, `roots/`, `index.json`, `settings.json`) |
| **Opis szczegółowy** | `native/session/checkpoint/README.md` |

## Narzędzia

| Narzędzie | Nazwa MCP | Polecenia | Licencja | Status |
|---|---|---|---|---|
| `SessionCheckpoint` | — (nowe; nazwę nadał Operator) | `create`, `list`, `show`, `diff`, `restore`, `pin`, `label`, `remove`, `settings` | `LICENSE` | zbudowane |

Parametr wyboru polecenia: `action`; polecenie domyślne: `list`. Limit znaków wyniku: `max_chars` rdzenia.

## Polecenia

| Polecenie | Skutek | Parametry |
|---|---|---|
| `create` | punkt kontrolny bieżącego stanu plików wszystkich korzeni | `label`, `pinned`, `automatic` (rola Operatora), `turn` |
| `list` | wykaz od najnowszego: numer tury, rodzaj, czas, liczba plików, rozmiar, etykieta | `limit` |
| `show` | szczegóły punktu, pliki zmienione w sesji, pliki zmienione poza narzędziami sesji | `checkpoint_id` |
| `diff` | różnica od punktu do stanu bieżącego albo innego punktu | `checkpoint_id`, `against`, `paths`, `patch` |
| `restore` | bez `plan_id` podgląd, z `plan_id` wykonanie z punktem bezpieczeństwa | `checkpoint_id`, `paths`, `plan_id`, `confirm_external` |
| `pin` | przypięcie albo zdjęcie przypięcia | `checkpoint_id`, `pinned` |
| `label` | zmiana etykiety | `checkpoint_id`, `label` |
| `remove` | z `checkpoint_ids` podgląd, z `plan_id` wykonanie | `checkpoint_ids`, `plan_id` |
| `settings` | ustawienia obowiązujące; zmiana wyłącznie z rolą Operatora | `mode`, `max_points`, `max_size_mb` |

## Zależności

| Zależność | Sposób |
|---|---|
| `native/core` | definicja narzędzia, katalog sesji, strażnica ścieżek, rola Operatora, bramka uprawnień |
| `native/safety` | plany dwukrokowe, transakcje z migawkami, kosz sesji, dziennik operacji |
| przestrzeń robocza | interfejs `workspace` (`WorkspaceRoots`) z `context.service`; bez niego zmienna `DANACO_CODE_CLI_TOOLS_SESSION_CHECKPOINT_ROOTS` albo katalog roboczy |
| koniec tury | `connectTurnSignal(sygnał, wykonawca)` wywoływane przez `createNative`, gdy Code CLI poda opcję `turnSignal` |

<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- Support: support@danaco-group.pl -->
