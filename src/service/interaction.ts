// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: service/interaction (sektor service Danaco Code).
// Odpowiedzialność: moduł udostępnia porty interakcji sesji prowadzonej przez klienta: zadawanie
//   pytań użytkownikowi oraz zatwierdzanie planu, realizowane przez żądanie uprawnienia `can_use_tool`
//   kierowane do klienta; odpowiedzi na pytania są odczytywane z pola `updatedInput.answers`.
// Zależności: funkcje `clientAsk` i `planController` z sektora Code CLI; typ `PermissionRuntime` z modułu
//   uprawnień; typy `AskHandler` i `PlanController` z modułów narzędzi interakcji i planu; funkcja
//   `parsePermissionResult` oraz typ `ControlRequests` z sektora service.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { clientAsk, planController } from "../engine/interaction.ts";
import type { PermissionRuntime } from "../permissions/context.ts";
import type { AskHandler } from "../tools/interaction/index.ts";
import type { PlanController } from "../tools/plan/index.ts";
import { parsePermissionResult } from "./permissions.ts";
import type { ControlRequests } from "./requests.ts";

/**
 * Zestaw portów interakcji sesji. Pole `ask` obsługuje zadawanie pytań użytkownikowi, a pole `plan`
 * steruje zatwierdzaniem oraz opuszczaniem trybu planu.
 */
interface ClientInteraction {
  ask: AskHandler;
  plan: PlanController;
}

/**
 * Tworzy porty interakcji kierujące pytania i zatwierdzenia do klienta przez żądanie uprawnienia.
 *
 * Port `ask` wysyła pytanie jako żądanie uprawnienia narzędzia `AskUserQuestion` i zwraca odpowiedzi
 * odczytane z pola `updatedInput.answers`; odmowa uprawnienia skutkuje brakiem odpowiedzi. Port `plan`
 * zatwierdza opuszczenie trybu planu na podstawie wyniku żądania uprawnienia narzędzia `ExitPlanMode`.
 *
 * @param requests Kanał żądań sterujących kierowanych do klienta.
 * @param permissions Podzbiór środowiska uprawnień ograniczony do ustawienia trybu i opuszczenia planu.
 * @param toolUseId Funkcja zwracająca identyfikator użycia narzędzia dla kolejnego żądania.
 * @param recorded Funkcja wywoływana po zmianie trybu uprawnień w następstwie opuszczenia planu.
 * @returns Zestaw portów interakcji sesji.
 */
function clientInteraction(requests: ControlRequests, permissions: Pick<PermissionRuntime, "setMode" | "leavePlan">, toolUseId: () => string, recorded: (mode: string) => void): ClientInteraction {
  const asked = (tool: string, input: Record<string, unknown>) =>
    requests.send({ subtype: "can_use_tool", tool_name: tool, input, tool_use_id: toolUseId() }, { parse: parsePermissionResult });
  return {
    ask: clientAsk(async (questions) => {
      const answer = await asked("AskUserQuestion", { questions });
      if (answer.behavior !== "allow") return undefined;
      const answers = answer.updatedInput?.["answers"];
      if (typeof answers !== "object" || answers === null || Array.isArray(answers)) return {};
      return Object.fromEntries(Object.entries(answers).map(([question, labels]) => [question, String(labels)]));
    }),
    plan: planController(permissions, async (_text, allowed) => (await asked("ExitPlanMode", { allowedPrompts: allowed })).behavior === "allow", recorded),
  };
}

export { clientInteraction };
export type { ClientInteraction };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
