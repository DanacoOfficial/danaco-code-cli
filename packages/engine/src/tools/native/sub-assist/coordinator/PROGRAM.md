<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- https://github.com/DanacoOfficial | support@danaco-group.pl -->
<!-- -->
<!-- Module:           packages/engine/src/tools/native/sub-assist/coordinator/PROGRAM.md -->
<!-- Responsibility:   Documents PROGRAM.md. -->
<!-- Dependencies:     none -->
<!-- Author:           Danaco Official -->
<!-- Version:          1.1.0, 2026-12-05 -->
<!-- License:          see the LICENSE file or https://www.danaco-group.pl -->

# Podkatalog koordynatora programu SubAssist

| | |
|---|---|
| **Klucz programu** | `sub-assist` |
| **Katalog** | `native/sub-assist/coordinator` (`index.ts` definiuje narzędzie `SubcorAssist`; do tablicy `tools` dołącza je `native/sub-assist/index.ts`) |
| **Licencja** | `native/sub-assist/coordinator/LICENSE` (narzędzie `SubcorAssist`) |
| **Rola** | asystent koordynator Operatora: strażnik procesu działający równolegle z turą agenta głównego; prowadzi rejestr ustaleń i interweniuje wyłącznie ze wskazaniem podstawy |
| **Pliki sterujące** | `native/sub-assist/coordinator/prompts/subcor-assist.md`, `native/sub-assist/coordinator/skills/subcor-assist/SKILL.md` |
| **Reguły stałe roli** | `rule-task-drift`, `rule-operator-decision`, `rule-side-content`, `rule-repeat-violation`, `rule-assistant-state` (wykaz `FIXED_RULES` w `native/sub-assist/guard/basis.ts`) |
| **Dokumentacja** | `native/sub-assist/coordinator/README.md`, `native/sub-assist/README.md` |

## Narzędzia

| Narzędzie | Opis |
|---|---|
| `SubcorAssist` | Okno boczne asystenta koordynatora: tryb pracy, oceny, interwencje, rejestr ustaleń, stan nadzorowanego procesu. Każde polecenie wymaga roli Operatora. |

<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- Support: support@danaco-group.pl -->
