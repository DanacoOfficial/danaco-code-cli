// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: delivery (sektor narzędzi natywnych Danaco Code).
// Odpowiedzialność: moduł definiuje typy zdarzeń doręczeń przekazywanych z narzędzi natywnych do sesji:
//   wynik wywołania, odliczanie, aktualizację stanu, powiadomienie, wiadomość Operatora, wiadomość
//   asystenta bocznego, eskalację oraz doręczenie definicji narzędzia. Dostarcza także potwierdzenie
//   przyjęcia wywołania, kontrakt kanału doręczeń oraz funkcje formatujące teksty tych zdarzeń.
// Zależności: funkcja formatująca czas trwania z modułu zegara oraz typ stanu zadania z modułu kontraktu.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { formatDuration } from "./clock.ts";
import type { WorkState } from "./contract.ts";

/** Wspólna podstawa zdarzeń doręczeń: identyfikator zadania, narzędzie, polecenie, znacznik czasu i tekst. */
interface EventBase {
  id: string;
  tool: string;
  command: string | null;
  at: number;
  text: string;
}

/** Zdarzenie wyniku wywołania: stan końcowy, oznaczenie błędu, rozmiary, ścieżka pełnego wyniku i czas trwania. */
interface ResultEvent extends EventBase {
  type: "result";
  state: Exclude<WorkState, "queued" | "running">;
  isError: boolean;
  chars: number;
  omitted: number;
  resultPath: string;
  durationMs: number;
  data?: unknown;
  /** Model podglądu dla Operatora przekazany przez narzędzie (`ToolResult.view`); rdzeń go nie interpretuje. */
  view?: unknown;
  exitCode?: number | null;
  signal?: string | null;
  /** Wartość `true` oznacza zadanie utracone, które nie pochodzi od odbiorcy zdarzenia. */
  foreign?: boolean;
}

/** Zdarzenie odliczania zadania w tle: czas działania oraz odstęp między kolejnymi doręczeniami stanu. */
interface TimerEvent extends EventBase {
  type: "timer";
  elapsedMs: number;
  intervalMs: number;
}

/** Zdarzenie aktualizacji stanu zadania w tle: bieżący stan, czas działania oraz nota opisowa. */
interface StatusEvent extends EventBase {
  type: "status";
  state: WorkState;
  elapsedMs: number;
  note: string;
}

/** Zdarzenie powiadomienia poza wynikiem głównym: temat, rozmiary oraz ścieżka pełnej treści powiadomienia. */
interface NoticeEvent extends EventBase {
  type: "notice";
  topic: string;
  chars: number;
  omitted: number;
  noticePath: string;
  data?: unknown;
}

/** Wiadomość Operatora dla agenta; wysyła ją wyłącznie kod Code CLI przez `Executor.operatorMessage`. */
interface OperatorEvent extends EventBase {
  type: "operator";
  chars: number;
  messagePath: string;
  data?: unknown;
}

/** Wiadomość asystenta bocznego dla agenta; nie jest wiadomością Operatora. */
interface AssistantEvent extends EventBase {
  type: "assistant";
  actor: string;
  chars: number;
  messagePath: string;
  data?: unknown;
}

/** Eskalacja do Operatora; Code CLI nie przekazuje jej agentowi. */
interface EscalationEvent extends EventBase {
  type: "escalation";
  role: "operator";
  topic: string;
  chars: number;
  data?: unknown;
}

/** Powód doręczenia definicji narzędzia: pierwsze wywołanie, niepoprawne argumenty, żądanie jawne albo zagęszczenie kontekstu. */
type DefinitionReason = "first_call" | "invalid_arguments" | "explicit" | "compaction";

/** Schemat i skill narzędzia doręczane na żądanie; `id` to identyfikator zadania albo `definition-N`. */
interface DefinitionEvent extends EventBase {
  type: "definition";
  plugin: string;
  reason: DefinitionReason;
  chars: number;
  omitted: number;
  definitionPath: string;
  skill: boolean;
}

/** Suma typów wszystkich zdarzeń doręczanych przez kanał doręczeń narzędzi natywnych. */
type DeliveryEvent = ResultEvent | TimerEvent | StatusEvent | NoticeEvent | OperatorEvent | DefinitionEvent | EscalationEvent | AssistantEvent;

/** Kontrakt kanału doręczeń: odbiorca zdarzeń doręczanych z narzędzi natywnych do sesji. */
interface DeliveryChannel {
  /** Przyjmuje i doręcza pojedyncze zdarzenie do odbiorcy. */
  deliver(event: DeliveryEvent): void;
}

/** Potwierdzenie przyjęcia wywołania zwracane natychmiast; wynik nadejdzie zdarzeniem. */
interface Receipt {
  accepted: boolean;
  id: string | null;
  tool: string;
  command: string | null;
  state: "queued" | "running" | "rejected";
  text: string;
  error?: { code: string; message: string; hint: string };
  /** Plik definicji doręczonej zdarzeniem `definition`. */
  definitionPath?: string;
}

/** Wiadomość Operatora przygotowana do doręczenia: identyfikator, treść, opcjonalny nadawca, narzędzie i dane pomocnicze. */
interface OperatorMessage {
  id: string;
  text: string;
  actor?: string;
  tool?: string;
  command?: string | null;
  messagePath?: string;
  data?: unknown;
}

function label(event: EventBase): string {
  return event.id + " " + event.tool + (event.command === null ? "" : " " + event.command);
}

/**
 * Formatuje tekst zdarzenia odliczania zadania w tle, podając czas działania oraz odstęp doręczeń stanu.
 *
 * @param event Zdarzenie odliczania bez pola tekstowego.
 * @returns Tekst zdarzenia gotowy do doręczenia.
 */
function timerText(event: Omit<TimerEvent, "text">): string {
  return label({ ...event, text: "" }) + ": działa " + formatDuration(event.elapsedMs) + "; wynik zostanie doręczony samoczynnie, stan co " + formatDuration(event.intervalMs) + ".";
}

/**
 * Formatuje tekst zdarzenia aktualizacji stanu zadania w tle, podając stan, czas działania oraz notę.
 *
 * @param event Zdarzenie stanu bez pola tekstowego.
 * @returns Tekst zdarzenia gotowy do doręczenia.
 */
function statusText(event: Omit<StatusEvent, "text">): string {
  const state = event.state === "queued" ? "w kolejce" : "działa";
  return label({ ...event, text: "" }) + ": " + state + " " + formatDuration(event.elapsedMs) + (event.note === "" ? "" : "; " + event.note);
}

/**
 * Składa nagłówek zdarzenia doręczenia odpowiedni dla jego rodzaju, uwzględniając nadawcę, temat,
 * stan końcowy oraz kod zakończenia tam, gdzie mają zastosowanie.
 *
 * @param event Zdarzenie doręczenia.
 * @returns Nagłówek zdarzenia albo napis pusty, gdy rodzaj zdarzenia nie wymaga nagłówka.
 */
function eventHeading(event: DeliveryEvent): string {
  if (event.type === "operator") return "Operator " + event.id;
  if (event.type === "assistant") return "Asystent " + event.actor + " " + event.id;
  if (event.type === "escalation") return "Eskalacja do Operatora " + event.id + " [" + event.topic + "]";
  if (event.type === "notice") return label(event) + " [" + (event.topic === "" ? "notice" : event.topic) + "]";
  if (event.type === "definition") return event.id + " " + event.tool + " [definicja]";
  if (event.type !== "result") return "";
  const exit = event.exitCode === undefined || event.exitCode === null ? "" : ", kod " + event.exitCode;
  return label(event) + " [" + event.state + exit + ", " + formatDuration(event.durationMs) + "]";
}

export { timerText, statusText, eventHeading };
export type { ResultEvent, TimerEvent, StatusEvent, NoticeEvent, OperatorEvent, DefinitionEvent, EscalationEvent, AssistantEvent, DefinitionReason, OperatorMessage, DeliveryEvent, DeliveryChannel, Receipt };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
