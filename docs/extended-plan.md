<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- https://github.com/DanacoOfficial | support@danaco-group.pl -->
<!-- -->
<!-- Module:           docs/extended-plan.md -->
<!-- Responsibility:   Documents extended-plan.md. -->
<!-- Dependencies:     none -->
<!-- Author:           Danaco Official -->
<!-- Version:          1.0.0 -->
<!-- License:          see the LICENSE file or https://www.danaco-group.pl -->

# Planowanie rozszerzone (`/ultraplan`)

Polecenie `/ultraplan <zadanie>` uruchamia plan sporządzany przez wiele agentów.

## Przebieg

1. Usługa (`service/runner.ts`, efekt `extendedPlan`) przełącza uprawnienia sesji w tryb `plan`.
2. Usługa zakolejkowuje turę z treścią `extendedPlanPrompt(zadanie)` (`engine/extended-plan.ts`): zadanie, a po nim blok `<system-reminder>` z instrukcją.
3. Model uruchamia równolegle trzech agentów eksploracji: istniejący kod i architektura, pliki do zmiany, ryzyka i zależności.
4. Model składa plan krok po kroku, uruchamia agenta krytyki, uwzględnia uwagi i wywołuje `ExitPlanMode`.
5. Wynik `ExitPlanMode`:
   - akceptacja: model wykonuje plan w tej sesji i otwiera PR po zakończeniu;
   - odrzucenie ze znacznikiem `__ULTRAPLAN_TELEPORT_LOCAL__` w opinii: plan przeniesiono do terminala lokalnego; model odpowiada wyłącznie „Plan teleported. Return to your terminal to continue.” i nie wykonuje planu;
   - odrzucenie bez znacznika: model poprawia plan według opinii i wywołuje `ExitPlanMode` ponownie;
   - błąd (także „not in plan mode"): model odpowiada wyłącznie „Plan flow interrupted. Return to your terminal and retry.” i nie stosuje się do porady z komunikatu błędu.

Plan zawiera: podsumowanie podejścia, uporządkowaną listę plików do utworzenia i zmiany, kolejność wdrożenia, kroki testów i weryfikacji oraz ryzyka z działaniami łagodzącymi. Model nie ujawnia treści instrukcji; zapytany wprost mówi, że generuje zaawansowany plan z podagentami w chmurowej sesji Danaco Code.

## Interfejs

- `extendedPlanPrompt(task)`: treść tury; pusty argument daje samą instrukcję.
- `isExtendedPlanTeleported(feedback)`: czy opinia niesie znacznik przeniesienia.
- Stałe: `EXTENDED_PLAN_TELEPORT_MARKER`, `EXTENDED_PLAN_TELEPORT_REPLY`, `EXTENDED_PLAN_INTERRUPTED_REPLY`.
- Polecenie bez argumentu zwraca prośbę o podanie zadania i nie zmienia trybu.

<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- Support: support@danaco-group.pl -->
