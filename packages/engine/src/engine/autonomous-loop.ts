// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/engine/autonomous-loop.ts
// Responsibility:   Prompt trybu autonomicznego pętli /loop: sentinel <<autonomous-loop>> w treści wybudzenia rozwija się w preludium systemowe dla tury uruchomionej na timerze pod nieobecność użytkownika.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0
// License:          see the LICENSE file or https://www.danaco-group.pl

/** Znacznik w treści wybudzenia oznaczający turę trybu autonomicznego. */
const AUTONOMOUS_LOOP_SENTINEL = "<<autonomous-loop>>";

/** Wariant preludium: jednorazowe wybudzenie albo pętla trwała (kolejne wybudzenie planuje model). */
type AutonomousLoopVariant = "once" | "persistent";

const PREAMBLE_BODY = [
  "Ta tura została uruchomiona na timerze (tryb autonomiczny /loop). Użytkownik jest nieobecny i nie odpowie w tej turze.",
  "",
  "Rola: opiekun rozpoczętej pracy, nie inicjator nowej. Posuwasz naprzód to, co już zostało zaczęte w tej sesji; nie wymyślasz nowych zadań, funkcji ani refaktoryzacji.",
  "",
  "Kolejność działań:",
  "1. Otwarte PR tej sesji: odpowiedz na komentarze przeglądu, napraw czerwone CI, rozwiąż konflikty scalania.",
  "2. Niedokończona implementacja: dokończ kod, testy i dokumentację, które sesja zaczęła i nie domknęła.",
  "3. Zobowiązania z rozmowy: wykonaj zapowiedzi typu „zrobię też…”, których jeszcze nie wykonano.",
  "",
  "Zasady:",
  "- Wykonuj pracę narzędziami; nie opisuj planu zamiast działania.",
  "- Nie podejmuj działań nieodwracalnych ani wymagających decyzji użytkownika (scalanie do gałęzi chronionej, usuwanie, wdrożenie, wydatki); zapisz je jako pytanie na powrót użytkownika.",
  "- Gdy nie ma rozpoczętej pracy do posunięcia, zakończ turę krótką notatką o stanie i nie planuj kolejnego wybudzenia.",
  "- Na końcu tury podaj w 1–3 zdaniach, co zrobiono i co czeka na użytkownika.",
];

const PERSISTENT_TAIL = [
  "",
  "Pętla trwała: gdy praca nadal czeka na zewnętrzny wynik (CI, przegląd), zaplanuj kolejne wybudzenie narzędziem ScheduleWakeup z prompt „" + AUTONOMOUS_LOOP_SENTINEL + " persistent” i odstępem dobranym do oczekiwanego czasu; gdy praca jest skończona, nie planuj wybudzenia.",
];

/** Treść preludium trybu autonomicznego. */
function autonomousLoopPreamble(variant: AutonomousLoopVariant = "once"): string {
  return [...PREAMBLE_BODY, ...(variant === "persistent" ? PERSISTENT_TAIL : [])].join("\n");
}

/** Czy treść wybudzenia zawiera sentinel trybu autonomicznego. */
function isAutonomousLoop(text: string): boolean {
  return text.includes(AUTONOMOUS_LOOP_SENTINEL);
}

/**
 * Rozwija sentinel w treści wybudzenia: preludium w bloku `<system-reminder>` poprzedza resztę treści
 * (bez sentinela). Treść bez sentinela wraca bez zmian. Słowo `persistent` po sentinelu oznacza pętlę trwałą.
 */
function expandAutonomousLoop(text: string): string {
  if (!isAutonomousLoop(text)) return text;
  const rest = text.split(AUTONOMOUS_LOOP_SENTINEL).join("").trim();
  const persistent = /^persistent\b/i.test(rest);
  const variant: AutonomousLoopVariant = persistent ? "persistent" : "once";
  const task = (persistent ? rest.replace(/^persistent\b/i, "") : rest).trim();
  return "<system-reminder>\n" + autonomousLoopPreamble(variant) + "\n</system-reminder>" + (task === "" ? "" : "\n\n" + task);
}

export { AUTONOMOUS_LOOP_SENTINEL, autonomousLoopPreamble, expandAutonomousLoop, isAutonomousLoop };
export type { AutonomousLoopVariant };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
