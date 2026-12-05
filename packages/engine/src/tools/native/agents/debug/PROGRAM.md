<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- https://github.com/DanacoOfficial | support@danaco-group.pl -->
<!-- -->
<!-- Module:           packages/engine/src/tools/native/agents/debug/PROGRAM.md -->
<!-- Responsibility:   Documents PROGRAM.md. -->
<!-- Dependencies:     none -->
<!-- Author:           Danaco Official -->
<!-- Version:          1.1.0, 2026-12-05 -->
<!-- License:          see the LICENSE file or https://www.danaco-group.pl -->

# Program Agents — agent debugowania w pracy ciągłej (`native/agents/debug`)

| | |
|---|---|
| **Klucz programu** | `agents` |
| **Katalog** | `native/agents/debug` (eksport `tools` z `index.ts`) |
| **Licencja** | `native/agents/debug/LICENSE` |
| **Rola** | agent debugowania, który czyta wszystkie wiersze wszystkich plików zakresu jednego repozytorium i nie może zakończyć pracy przed pełnym pokryciem |
| **Obszar sesji** | `$DANACO_SESSION/native/agents/debug/run-N/`; migawki i dziennik edycji w `$DANACO_SESSION/native/safety/` |
| **Zależności** | `native/core`, `native/safety`; usługa modelu `agent_debug_model` pobierana przez `context.service` |
| **Opis użycia** | `native/agents/debug/README.md` |

## Narzędzia

| Narzędzie | Nazwa MCP | Polecenia | Licencja | Status |
|---|---|---|---|---|
| `AgentDebug` | brak odpowiednika (nowe; nazwa nadana przez Operatora) | `start`, `status`, `coverage`, `findings`, `stop`, `list` | `LICENSE` | zbudowane; w rejestrze zbiorczym (program `agents`); usługę modelu `agent_debug_model` podaje Code CLI |

Parametr wyboru polecenia: `action` (wymagany).

## Polecenia narzędzia `AgentDebug`

| Polecenie | Skutek | Parametry | Znaczniki |
|---|---|---|---|
| `start` | uruchamia agenta w repozytorium; zadanie `work-N` trwa do końca przebiegu, wynik końcowy przychodzi zdarzeniem `result` | `repository` i `goal` (wymagane), `scope`, `time_limit_s`, `token_limit`, `model` | pula `agent` |
| `status` | pokrycie w procentach, pliki i wiersze odczytane i pozostałe, edycje, ustalenia, kroki, czas, tokeny, limit | `run_id` | sterujące |
| `coverage` | wykaz nieodczytanych plików i zakresów wierszy | `run_id` | sterujące |
| `findings` | ustalenia agenta: miejsce, opis, dowód, wykonana edycja | `run_id` | sterujące |
| `stop` | zatrzymuje przebieg; prawo ma uruchamiający i Operator | `run_id` (wymagany), `reason` | sterujące |
| `list` | wykaz przebiegów sesji | brak | sterujące |

## Gwarancje egzekwowane w kodzie

| Gwarancja | Miejsce w kodzie |
|---|---|
| koniec pracy wyłącznie przy pełnym pokryciu | `DebugSession.endTurn` (`session.ts`), pętla `DebugLoop` (`loop.ts`) |
| pokrycie z wierszy faktycznie dostarczonych przez `Read` | `readTool`, `readSegment` (`toolbox.ts`), `Ledger` (`ledger.ts`) |
| zmiana pliku unieważnia pokrycie zmienionych wierszy | `Ledger.replace`, `refreshScope` |
| cztery narzędzia agenta, lista stała | `ALLOWED_TOOLS` (`types.ts`), `DebugSession.call` |
| widoczność jednego repozytorium | `Boundary` (`boundary.ts`) |
| edycja wyłącznie odczytanego fragmentu istniejącego pliku, przez `native/safety` | `editTool`, `requireRead` (`toolbox.ts`) |
| limit czasu i tokenów, stan „niedokończony” | `DebugLoop.interrupted` |
| zatrzymanie przez uruchamiającego albo Operatora | `runStop` (`debug.ts`) |

<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- Support: support@danaco-group.pl -->
