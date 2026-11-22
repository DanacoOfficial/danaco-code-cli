// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł: konfiguracja grupy zmiennych PLAN sektora planu.
// Odpowiedzialność: moduł definiuje grupę zmiennych środowiskowych PLAN oraz odczytuje ją do
// znormalizowanej struktury sterującej trybem planu, obejmującej katalog dokumentów planu,
// rozszerzenie pliku, limity liczby kroków oraz rozmiaru dokumentu, parametry tworzenia
// identyfikatora dokumentu, częstotliwość przypomnień, wymóg akceptacji oraz tryb uprawnień
// przywracany po wyjściu z planu.
// Zależności: moduł korzysta z funkcji defineGroup i readGroup oraz z typu EnvSource modułu config.

import { defineGroup, readGroup } from "../config/index.ts";
import type { EnvSource } from "../config/index.ts";

/**
 * Definicja grupy zmiennych środowiskowych PLAN wraz z wartością domyślną każdej zmiennej. Grupa
 * obejmuje lokalizację oraz rozszerzenie plików planu, limity liczby kroków i rozmiaru dokumentu,
 * parametry tworzenia identyfikatora dokumentu, progi częstotliwości przypomnień, wymóg akceptacji
 * operatora, zachowanie przy akceptacji oraz domyślny tryb uprawnień przywracany po wyjściu z planu.
 */

const PLAN = defineGroup("PLAN", {
  DIRECTORY: { kind: "string", fallback: ".danaco/plans" },
  FILE_SUFFIX: { kind: "string", fallback: ".md" },
  MAX_STEPS: { kind: "number", fallback: 200 },
  MAX_PLAN_BYTES: { kind: "number", fallback: 32768 },
  MAX_SHOWN_BYTES: { kind: "number", fallback: 200000 },
  SLUG_WORDS: { kind: "number", fallback: 4 },
  SLUG_MAX_LENGTH: { kind: "number", fallback: 40 },
  SLUG_COLLISION_RETRIES: { kind: "number", fallback: 10 },
  FULL_REMINDER_EVERY: { kind: "number", fallback: 5 },
  TURNS_BETWEEN_REMINDERS: { kind: "number", fallback: 3 },
  APPROVAL_REQUIRED: { kind: "boolean", fallback: true },
  AUTO_EXIT_ON_APPROVE: { kind: "boolean", fallback: true },
  RETURN_MODE: { kind: "string", fallback: "default" },
});

/**
 * Znormalizowany zestaw ustawień trybu planu odczytany z grupy PLAN. Pole returnMode zawiera tryb
 * uprawnień przywracany po wyjściu z planu, a pozostałe pola odwzorowują odpowiadające im zmienne
 * grupy w postaci wartości tekstowych, liczbowych oraz logicznych.
 */
interface PlanConfig {
  readonly directory: string;
  readonly fileSuffix: string;
  readonly maxSteps: number;
  readonly maxPlanBytes: number;
  readonly maxShownBytes: number;
  readonly slugWords: number;
  readonly slugMaxLength: number;
  readonly slugCollisionRetries: number;
  readonly fullReminderEvery: number;
  readonly turnsBetweenReminders: number;
  readonly approvalRequired: boolean;
  readonly autoExitOnApprove: boolean;
  readonly returnMode: string;
}

/**
 * Odczytuje grupę PLAN z podanego źródła środowiska i zwraca znormalizowaną strukturę ustawień
 * trybu planu. Źródło środowiska jest zawsze przekazywane jako parametr, dzięki czemu moduł nie
 * sięga po globalny stan procesu; brak zmiennej skutkuje zastosowaniem wartości domyślnej grupy.
 *
 * @param env Źródło zmiennych środowiskowych, z którego odczytywane są wartości grupy PLAN.
 * @returns Struktura PlanConfig z ustawieniami sterującymi trybem planu.
 */
function resolvePlanConfig(env: EnvSource): PlanConfig {
  const plan = readGroup(PLAN, env);
  return {
    directory: plan.DIRECTORY,
    fileSuffix: plan.FILE_SUFFIX,
    maxSteps: plan.MAX_STEPS,
    maxPlanBytes: plan.MAX_PLAN_BYTES,
    maxShownBytes: plan.MAX_SHOWN_BYTES,
    slugWords: plan.SLUG_WORDS,
    slugMaxLength: plan.SLUG_MAX_LENGTH,
    slugCollisionRetries: plan.SLUG_COLLISION_RETRIES,
    fullReminderEvery: plan.FULL_REMINDER_EVERY,
    turnsBetweenReminders: plan.TURNS_BETWEEN_REMINDERS,
    approvalRequired: plan.APPROVAL_REQUIRED,
    autoExitOnApprove: plan.AUTO_EXIT_ON_APPROVE,
    returnMode: plan.RETURN_MODE,
  };
}

export { PLAN, resolvePlanConfig };
export type { PlanConfig };

// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe produktu Danaco Code udostępniane na warunkach licencji własnościowej;
// redystrybucja oraz modyfikacja bez pisemnej zgody podmiotu uprawnionego są zabronione.
// Wsparcie: support@danaco-group.pl.
// Koniec pliku.
