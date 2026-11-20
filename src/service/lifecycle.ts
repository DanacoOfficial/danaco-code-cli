// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// -----------------------------------------------------------------------------
// Moduł: service/lifecycle (sektor service Danaco Code).
// Odpowiedzialność: moduł przekłada sygnały narzędzi cyklu życia rozmowy (ProposeGoal, WrapUp,
//   EndConversation) na zdarzenia protokołu usługi. Propozycja celu i podsumowanie pracy trafiają
//   do klienta wierszem systemowym `conversation_lifecycle`, a zakończenie rozmowy dodatkowo
//   zamyka sesję po zakończeniu bieżącej tury, tak jak żądanie sterujące `end_session`.
// Zależności: typy narzędzi cyklu życia z modułu `tools/lifecycle`, typ `LifecycleEventName`
//   z protokołu usługi.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import type { LifecycleToolDeps } from "../tools/lifecycle/index.ts";
import type { LifecycleEventName } from "./protocol.ts";

/** Odbiorcy zdarzeń cyklu życia rozmowy po stronie pętli usługi. */
interface LifecycleSinks {
  /** Zapisuje wiersz zdarzenia cyklu życia dla klienta. */
  emit(event: LifecycleEventName, payload: Record<string, unknown>): void;
  /** Zamyka sesję po zakończeniu bieżącej tury, aby wynik narzędzia dotarł do modelu i klienta. */
  endAfterTurn(): void;
}

/**
 * Buduje zależności narzędzi cyklu życia rozmowy powiązane z pętlą usługi.
 *
 * @param sinks Odbiorcy zdarzeń: zapis wiersza dla klienta i zamknięcie sesji po turze.
 * @returns Zależności gotowe do przekazania narzędziom cyklu życia.
 */
function serviceLifecycle(sinks: LifecycleSinks): LifecycleToolDeps {
  return {
    proposeGoal: {
      sink: (proposal) =>
        sinks.emit("goal_proposed", {
          goal: proposal.goal,
          ...(proposal.rationale === undefined ? {} : { rationale: proposal.rationale }),
          success_criteria: [...proposal.successCriteria],
        }),
    },
    wrapUp: {
      sink: (report) =>
        sinks.emit("wrap_up", {
          summary: report.summary,
          completed: [...report.completed],
          remaining: [...report.remaining],
          artifacts: [...report.artifacts],
        }),
    },
    endConversation: {
      sink: (end) => {
        sinks.emit("conversation_end", { reason: end.reason, ...(end.message === undefined ? {} : { message: end.message }) });
        sinks.endAfterTurn();
      },
    },
  };
}

export { serviceLifecycle };
export type { LifecycleSinks };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
