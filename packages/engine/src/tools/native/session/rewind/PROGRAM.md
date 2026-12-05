<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- https://github.com/DanacoOfficial | support@danaco-group.pl -->
<!-- -->
<!-- Module:           packages/engine/src/tools/native/session/rewind/PROGRAM.md -->
<!-- Responsibility:   Documents PROGRAM.md. -->
<!-- Dependencies:     none -->
<!-- Author:           Danaco Official -->
<!-- Version:          1.1.0, 2026-12-05 -->
<!-- License:          see the LICENSE file or https://www.danaco-group.pl -->

# Program Session — ponowne wykonanie tury

| | |
|---|---|
| **Klucz programu** | `session` |
| **Katalog** | `native/session/rewind` (eksport `tools` z `index.ts`) |
| **Licencja** | `native/session/rewind/LICENSE` |
| **Rola** | cofnięcie plików i rozmowy do wybranej tury oraz ponowne wykonanie tury ze wskazówką albo zmienioną treścią; wyłącznie Operator |
| **Obszar sesji** | `$DANACO_SESSION/native/session/rewind/ledger.json` (zachowane próby) oraz magazyn punktów `native/session/checkpoint` |
| **Opis szczegółowy** | `native/session/rewind/README.md` |

## Narzędzia

| Narzędzie | Nazwa MCP | Polecenia | Licencja | Status |
|---|---|---|---|---|
| `SessionRewind` | — (nowe; nazwę nadał Operator) | `retry`, `change`, `list`, `compare`, `adopt`, `preview` | `LICENSE` | zbudowane; sterowanie rozmową czeka na podłączenie w Code CLI |

Parametr wyboru polecenia: `action`; polecenie domyślne: `list`. Całe narzędzie ma znacznik `operator`: wywołanie bez roli Operatora rdzeń odrzuca w potwierdzeniu (`ERR operator_required`).

## Polecenia

| Polecenie | Skutek | Parametry |
|---|---|---|
| `retry` | cofa pliki ostatniej tury do punktu sprzed niej i ponawia tę samą wiadomość Operatora ze wskazówką | `hint` (podgląd), `plan_id`, `confirm_external` |
| `change` | wraca do wybranej tury: pliki do punktu sprzed niej, rozmowa obcięta od tej tury, nowa treść polecenia | `turn`, `message` (podgląd), `plan_id`, `confirm_external` |
| `list` | tury z punktami kontrolnymi i zachowanymi próbami | — |
| `compare` | różnice plików między próbą a stanem bieżącym albo drugą próbą | `attempt`, `against`, `patch` |
| `adopt` | przyjmuje zachowaną próbę jako obowiązującą | `attempt` (podgląd), `plan_id`, `confirm_external` |
| `preview` | co cofnie powrót do tury: pliki, tury, zadania w tle do zatrzymania | `turn` |

## Zależności

| Zależność | Sposób |
|---|---|
| `native/core` | rola Operatora, rejestr zadań w tle (`context.work`), bramka uprawnień |
| `native/safety` | plany dwukrokowe; zmiany plików wykonuje przywrócenie punktu z `native/session/checkpoint` |
| `native/session/checkpoint` | ten sam program: magazyn punktów, podgląd i wykonanie przywrócenia |
| rozmowa | interfejs `conversation` (`ConversationControl`) z `context.service`; bez niego cofane są same pliki |
| konsola Operatora | `native/session/rewind/cli.ts` |

<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- Support: support@danaco-group.pl -->
