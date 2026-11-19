// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0

import { assess } from "../guard/assess.ts";
import type { AssessHooks } from "../guard/assess.ts";
import type { GuardCommand } from "../guard/tool.ts";
import { processOverview, processText } from "./process.ts";

const REVIEW_QUESTION =
  "Przejrzyj rozmowę Operatora z agentem głównym z kontekstu sesji oraz zebrane zdarzenia i uzupełnij rejestr ustaleń. Zgłoś w polu agreements wyłącznie pozycje, których w rejestrze nie ma: decyzje, zakres, zakazy, nakazy, procedurę i kryteria odbioru, każdą z cytatem wiadomości Operatora. Pozycję niejednoznaczną albo sprzeczną z rejestrem oznacz uncertain: true. Nie zgłaszaj interwencji za zdarzenia sprzed tego przeglądu.";

/** Polecenia Operatora właściwe dla koordynatora: stan procesu i przegląd rozmowy pod kątem rejestru ustaleń. */
function coordinatorCommands(hooks: AssessHooks): Record<string, GuardCommand> {
  return {
    process: {
      description: "stan nadzorowanego procesu: zakres, procedura, decyzje, pozycje do potwierdzenia, sprzeczności rejestru i naruszenia",
      sideEffects: "read",
      run: async (_input, runtime) => {
        const overview = processOverview(runtime.ledger.read().agreements, runtime.store.read().interventions);
        return { text: processText(overview), data: { process: overview, ledger_path: runtime.ledger.path, journal_path: runtime.store.journalPath } };
      },
    },
    review: {
      description: "przegląd rozmowy Operatora z agentem głównym i uzupełnienie rejestru ustaleń o brakujące pozycje",
      sideEffects: "network",
      run: (_input, runtime) => assess(runtime, { origin: "operator", assignment: runtime.port?.claim(null) ?? null, question: REVIEW_QUESTION }, hooks),
    },
  };
}

export { REVIEW_QUESTION, coordinatorCommands };
