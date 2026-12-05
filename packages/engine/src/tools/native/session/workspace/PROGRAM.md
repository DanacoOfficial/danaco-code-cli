<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- https://github.com/DanacoOfficial | support@danaco-group.pl -->
<!-- -->
<!-- Module:           packages/engine/src/tools/native/session/workspace/PROGRAM.md -->
<!-- Responsibility:   Documents PROGRAM.md. -->
<!-- Dependencies:     none -->
<!-- Author:           Danaco Official -->
<!-- Version:          1.1.0, 2026-12-05 -->
<!-- License:          see the LICENSE file or https://www.danaco-group.pl -->

# Program Session — przestrzeń robocza sesji

| | |
|---|---|
| **Klucz programu** | `session` |
| **Katalog** | `native/session/workspace` (eksport `tools` z `index.ts`) |
| **Licencja** | `native/session/workspace/LICENSE` |
| **Rola** | praca jednej sesji na dwóch lub więcej repozytoriach: korzenie pod aliasami, tryb zapisu na korzeń, adres `alias:ścieżka` |
| **Obszar sesji** | `$DANACO_SESSION/native/session/workspace/` (`state.json`, `checkpoints/wcp-N.json`) |
| **Opis szczegółowy** | `native/session/workspace/README.md` |

## Narzędzia

| Narzędzie | Nazwa MCP | Polecenia | Licencja | Status |
|---|---|---|---|---|
| `SessionWorkspace` | — (nowe) | `add`, `remove`, `list`, `status`, `set`, `resolve`, `search`, `diff`, `checkpoint` | `LICENSE` | zbudowane |

Parametr wyboru polecenia: `action` (domyślnie `list`). Parametr wspólny `max_chars` rdzenia.

## Polecenia narzędzia `SessionWorkspace`

| Polecenie | Rola | Działanie | Parametry |
|---|---|---|---|
| `add` | Operator | dodaje repozytorium albo katalog pod aliasem | `path` (wymagany), `alias`, `mode`, `primary` |
| `remove` | Operator | odłącza korzeń; pliki pozostają bez zmian | `alias` (wymagany) |
| `list` | każdy | korzenie z trybem, rodzajem i zakresem zapisu | — |
| `status` | każdy | stan git każdego repozytorium jednym wynikiem | `aliases` |
| `set` | Operator | tryb, repozytorium główne, zakres zapisu | `alias` (wymagany), `mode`, `primary`, `write_scope` |
| `resolve` | każdy | adres `alias:ścieżka` na ścieżkę bezwzględną z rozstrzygnięciem zapisu | `address` (wymagany) |
| `search` | każdy | pliki i treść we wszystkich korzeniach, grupy według aliasu | `pattern`, `name`, `limit`, `aliases` |
| `diff` | każdy | podsumowanie zmian we wszystkich repozytoriach | `aliases` |
| `checkpoint` | każdy | wspólny punkt rollback wszystkich korzeni | `label`, `aliases` |

## Ulepszenia względem MCP

Serwer MCP nie ma odpowiednika: sesja MCP pracuje na jednym katalogu roboczym. Narzędzie daje: kilka repozytoriów w jednej sesji, tryb tylko do odczytu i zakres zapisu na korzeń, jeden wynik stanu i zmian wszystkich repozytoriów, adres `alias:ścieżka`, interfejs odmowy zapisu dla strażnicy rdzenia.

## Zastosowanie wymagań wspólnych

| Wymaganie | Realizacja |
|---|---|
| zawsze w tle, bez oczekiwania | wyłącznie `Executor.submit`; `list` i `resolve` są poleceniami sterującymi; git przez `context.spawn` |
| samoczynne doręczenie | wynik zdarzeniem `result` |
| tani wynik | jeden wiersz na korzeń; `diff` pokazuje trzy największe pliki korzenia; `search` domyślnie pięć trafień na korzeń |
| bezpieczeństwo | narzędzie nie zmienia plików korzeni; skład i tryby zmienia wyłącznie Operator; stan w katalogu sesji |
| sterowanie Operatora | `DANACO_CODE_CLI_TOOLS_SESSION_WORKSPACE_MAX_ROOTS`, `DANACO_CODE_CLI_TOOLS_SESSION_WORKSPACE_EXTRA_WRITE` |
| nagłówek i licencja | każdy plik kodu zaczyna się nagłówkiem Danaco Code; narzędzie obejmuje plik `LICENSE` tego katalogu |

<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- Support: support@danaco-group.pl -->
