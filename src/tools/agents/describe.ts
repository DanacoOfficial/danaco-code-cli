// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł: opis tekstowy agentów oraz tekstowy wykaz agentów.
// Odpowiedzialność: moduł buduje tekstowy opis agenta obejmujący cel, zadanie, wiadomość, dane
// subagenta, konto, proces, ostatni krok oraz wynik skrócony albo pełny, a także tekstowy wykaz
// agentów, etykiety stanów i formatowanie zegara postępu.
// Zależności: moduł korzysta ze stanów, funkcji czasu i przycinania magazynu stanu, z typów wpisu
// agenta, stanu, magazynu i wiadomości skrzynki oraz z ustawień podsystemu agentów.

import { FINAL_STATES, WORKING_STATES, duration, truncate } from "./store.ts";
import type { AgentRecord, AgentState, AgentStore, MailboxMessage, RemoteState } from "./store.ts";
import type { AgentsSettings } from "./config.ts";

/** Etykiety stanów agenta prezentowane w tekście wyniku. */
const STATE_LABELS: Record<AgentState, string> = {
  queued: "queued (waiting for a remote slot)",
  starting: "starting",
  working: "working",
  ready: "ready (waiting for a message)",
  finished: "finished",
  error: "error",
  stopped: "stopped",
};

/** Odwzorowanie filtra wykazu agentów na obejmowane stany; wartość pusta oznacza wszystkie stany. */
const LIST_FILTERS: Record<string, readonly AgentState[] | null> = {
  all: null,
  working: WORKING_STATES,
  finished: ["ready", "finished"],
  failed: ["error"],
  stopped: ["stopped"],
  error: ["error"],
  starting: ["starting"],
  ready: ["ready"],
};

/** Nazwa nadawcy wiadomości pochodzącej od agenta głównego sesji zlecającej. */
const MAIN_AGENT = "main agent";

/** Zbiór słów dopuszczonych obok ścieżki w jednowierszowym odsyłaczu do pliku. */
const REFERENCE_WORDS = new Set(
  ("zadanie zadania zadaniu zadaniem treść treści plik pliku pliki plikiem w we z ze zob zobacz patrz opis opisu instrukcja " +
    "instrukcje instrukcji wykonaj wykonać przeczytaj przeczytać zgodnie według wg i oraz do na raport raportu wynik wyniku").split(" "),
);

/** Wzorzec dopasowujący ścieżkę bezwzględną albo ścieżkę od katalogu domowego w tekście. */
const PATH_TOKEN = /(?:~|\/)[^\s"'`<>|]+/g;

/**
 * Zwraca ścieżkę pliku, gdy tekst jest jednowierszowym odsyłaczem do jednego pliku, w którym poza
 * ścieżką występują wyłącznie słowa dopuszczone; w przeciwnym razie zwraca wartość pustą.
 *
 * @param text Tekst do analizy.
 * @param settings Ustawienia podsystemu agentów z granicami długości i liczby słów.
 * @returns Ścieżka pliku albo wartość pusta, gdy tekst nie jest odsyłaczem do pliku.
 */
function fileReference(text: string, settings: AgentsSettings): string | null {
  const flat = text.trim();
  if (flat.length === 0 || flat.includes("\n") || flat.length > settings.REFERENCE_MAX_CHARS) return null;
  const paths = flat.match(PATH_TOKEN) ?? [];
  const first = paths[0];
  if (paths.length !== 1 || first === undefined || !first.slice(1).includes("/")) return null;
  const others = flat.replace(first, " ").split(/\s+/).map((word) => word.replace(/^[.,:;()—–\-=>"']+|[.,:;()—–\-=>"']+$/g, "").toLowerCase());
  const meaningful = others.filter((word) => word.length > 0);
  return meaningful.every((word) => REFERENCE_WORDS.has(word)) && meaningful.length <= settings.REFERENCE_MAX_WORDS ? first : null;
}

/**
 * Formatuje pozycję w postaci etykiety i treści; kolejne wiersze treści są wcięte, aby pozycja
 * stanowiła jeden blok.
 *
 * @param label Etykieta pozycji.
 * @param text Treść pozycji, możliwie wielowierszowa.
 * @returns Sformatowana pozycja z etykietą i wciętą treścią.
 */
function labeled(label: string, text: string): string {
  const lines = text.split("\n");
  const head = label + ": " + (lines[0] ?? "");
  return head + lines.slice(1).map((line) => (line.trim().length > 0 ? "\n  " + line : "\n")).join("");
}

/**
 * Buduje wiersz zadania: dla odsyłacza do pliku zwraca ścieżkę, a w przeciwnym razie pełną treść.
 *
 * @param task Treść zadania.
 * @param settings Ustawienia podsystemu agentów.
 * @returns Sformatowany wiersz zadania.
 */
function taskItem(task: string, settings: AgentsSettings): string {
  const path = fileReference(task, settings);
  if (path !== null) return "task: " + path;
  return labeled("task", task.trim().length > 0 ? task.trim() : "-");
}

/**
 * Wyodrębnia godzinę i minutę w czasie uniwersalnym z czasu w formacie ISO; niepoprawny format daje
 * napis pusty.
 *
 * @param iso Czas w formacie ISO.
 * @returns Godzina i minuta w czasie uniwersalnym albo napis pusty.
 */
function clockOf(iso: string): string {
  const match = /T(\d{2}):(\d{2})/.exec(iso);
  return match === null ? "" : match[1] + ":" + match[2] + " UTC";
}

/**
 * Buduje wiersz wiadomości z nadawcą i godziną na podstawie wpisu skrzynki; odsyłacz do pliku
 * zastępuje treść ścieżką.
 *
 * @param message Wiadomość skrzynki z nadawcą, czasem i treścią.
 * @param settings Ustawienia podsystemu agentów.
 * @returns Sformatowany wiersz wiadomości.
 */
function messageItem(message: MailboxMessage, settings: AgentsSettings): string {
  const meta = [message.from.length > 0 ? "from " + message.from : "", clockOf(message.at)].filter((part) => part.length > 0);
  const label = "message" + (meta.length > 0 ? " (" + meta.join(", ") + ")" : "");
  const path = fileReference(message.text, settings);
  if (path !== null) return label + ": " + path;
  return labeled(label, message.text.trim().length > 0 ? message.text.trim() : "-");
}

/**
 * Skraca wynik do limitu wierszy i znaków z ustawień.
 *
 * @param text Pełna treść wyniku.
 * @param settings Ustawienia podsystemu agentów z limitami wierszy i znaków.
 * @returns Para: skrócona treść oraz wartość logiczna wskazująca, czy treść została skrócona.
 */
function truncateResult(text: string, settings: AgentsSettings): [string, boolean] {
  const lines = text.split("\n");
  if (lines.at(-1) === "") lines.pop();
  let shortened = lines.slice(0, settings.RESULT_MAX_LINES).join("\n");
  if (shortened.length > settings.RESULT_MAX_CHARS) shortened = shortened.slice(0, settings.RESULT_MAX_CHARS);
  return [shortened, shortened !== text.replace(/\n+$/, "")];
}

/** Opcje opisu agenta: dołączenie zadania, dołączenie wyniku, pełny wynik oraz właśnie wysłana wiadomość i jej nadawca. */
interface DescribeOptions {
  withResult: boolean;
  full?: boolean;
  withTask?: boolean;
  message?: string;
  messageFrom?: string;
  workingInSession?: number;
}

/**
 * Buduje wiersze nagłówka opisu agenta: cel, opcjonalne zadanie i wiadomość, dane subagenta, konto
 * oraz proces.
 *
 * @param record Wpis agenta.
 * @param settings Ustawienia podsystemu agentów.
 * @param nowMs Bieżący czas w milisekundach.
 * @param options Opcje opisu agenta.
 * @returns Lista wierszy nagłówka opisu agenta.
 */
function headerBlock(record: AgentRecord, settings: AgentsSettings, nowMs: number, options: DescribeOptions): string[] {
  const lines = [labeled("goal", record.description || truncate(record.task, settings.GOAL_LIMIT) || "-")];
  if (options.withTask ?? options.withResult) lines.push(taskItem(record.task, settings));
  if (options.message !== undefined && options.message.length > 0)
    lines.push(messageItem({ from: options.messageFrom ?? MAIN_AGENT, at: new Date(nowMs).toISOString(), text: options.message }, settings));
  const counters = "#" + String(record.number) + (options.workingInSession !== undefined ? " (K" + String(options.workingInSession) + ")" : "");
  lines.push("subagent: " + counters + " | type: " + record.type + " | state: " + STATE_LABELS[record.state]);
  lines.push("account: " + (record.modelAccount ?? "-") + " | model: " + settings.MODEL_LABEL + (options.full === true ? " | level: " + record.model : "") + " | system account: " + record.systemAccount);
  lines.push("process: background " + (record.runnerPid ?? "-") + ", Code CLI " + (record.processPid ?? "-") + " | time: " + duration(record, nowMs) + " | turns: " + String(record.turns));
  return lines;
}

/**
 * Buduje wiersze wyniku: pełną treść do limitu albo treść skróconą z odesłaniem do pliku wyniku.
 *
 * @param record Wpis agenta.
 * @param store Magazyn stanu agentów sesji.
 * @param settings Ustawienia podsystemu agentów z limitami objętości.
 * @param full Wartość logiczna żądająca pełnej treści wyniku.
 * @returns Lista wierszy wyniku agenta.
 */
function resultLines(record: AgentRecord, store: AgentStore, settings: AgentsSettings, full: boolean): string[] {
  const lines: string[] = [];
  const content = record.result;
  if (full) {
    const shown = content.slice(0, settings.FULL_RESULT_LIMIT);
    lines.push("", "result:", shown);
    if (content.length > shown.length)
      lines.push("[shown " + String(shown.length) + " of " + String(content.length) + " characters; full content in file: " + store.writeResultFile(record.number, content) + "]");
    return lines;
  }
  const [shortened, cut] = truncateResult(content, settings);
  lines.push("", "result" + (cut ? " (truncated to " + String(settings.RESULT_MAX_LINES) + " lines / " + String(settings.RESULT_MAX_CHARS) + " characters)" : "") + ":", shortened);
  lines.push("Full result in file: " + store.writeResultFile(record.number, content) + (cut ? " (or AgentResult with full=true)." : "."));
  return lines;
}

/**
 * Buduje wiersz opisu stanu agenta uruchamianego na celu zdalnym: cel, etap połączenia, program Code
 * CLI na hoście docelowym, liczbę wznowień połączenia i ostatni błąd połączenia.
 *
 * @param state Stan zdalny agenta.
 * @returns Wiersz opisu stanu zdalnego.
 */
function remoteLine(state: RemoteState): string {
  const parts = ["remote: " + (state.target.length > 0 ? state.target : "-"), "stage: " + state.stage];
  if (state.binaryPath.length > 0) parts.push("program: " + state.binaryPath);
  if (state.reconnects > 0) parts.push("reconnects: " + String(state.reconnects));
  if (state.lastError.length > 0) parts.push("last connection error: " + state.lastError);
  return parts.join(" | ");
}

/**
 * Komunikat o agencie dla `AgentStart`, `AgentResult`, `AgentSend` i `AgentStop`: nagłówek,
 * ostatni krok, wiersz roli, prośba, błąd i wynik (gdy `withResult`).
 */
function agentDescription(record: AgentRecord, store: AgentStore, settings: AgentsSettings, nowMs: number, options: DescribeOptions): string {
  const lines = headerBlock(record, settings, nowMs, options);
  lines.push("last step: " + (record.lastStep.length > 0 ? record.lastStep : "-"));
  if (record.role.length > 0 || record.writeScope.length > 0 || record.budgetUsd > 0 || record.effort.length > 0) {
    const cost = record.totalCostUsd.toFixed(2) + (record.budgetUsd > 0 ? " of " + String(record.budgetUsd) : "") + " USD";
    lines.push("role: " + (record.roleName || "-") + ", effort: " + (record.effort || "-") + ", max turns: " + (record.maxTurns > 0 ? String(record.maxTurns) : "-") + ", cost: " + cost);
    if (record.writeScope.length > 0) lines.push("write scope: " + record.writeScope.join(", "));
    if (record.worktree) lines.push("worktree: separate working tree");
  }
  if (record.remoteState !== undefined) lines.push(remoteLine(record.remoteState));
  if (record.lastRequest !== null)
    lines.push("request to the main agent (" + (record.lastRequest.at || "-") + "): " + truncate(record.lastRequest.text, settings.REQUEST_MAX));
  if (record.error.length > 0) lines.push("error: " + record.error);
  if (options.withResult && record.result.length > 0) lines.push(...resultLines(record, store, settings, options.full === true));
  else if (WORKING_STATES.includes(record.state)) lines.push("Work in progress; result: AgentResult with wait_s or a notification at the nearest step.");
  return lines.join("\n");
}

/**
 * Wybiera agentów sesji w stanach objętych podanym filtrem; filtr obejmujący wszystkie stany zwraca
 * całą listę.
 *
 * @param records Lista wpisów agentów.
 * @param state Nazwa filtra wykazu.
 * @returns Lista agentów w stanach objętych filtrem.
 */
function selectAgents(records: AgentRecord[], state: string): AgentRecord[] {
  const allowed = LIST_FILTERS[state];
  return allowed === null || allowed === undefined ? records : records.filter((record) => allowed.includes(record.state));
}

/**
 * Buduje tekstowy wykaz agentów dla już przefiltrowanej listy, podając dla każdego agenta numer,
 * stan, cel, typ, model, czas pracy, koszt oraz ścieżkę wyniku, gdy istnieje.
 *
 * @param state Nazwa filtra wykazu.
 * @param records Przefiltrowana lista wpisów agentów.
 * @param store Magazyn stanu agentów sesji.
 * @param settings Ustawienia podsystemu agentów.
 * @param nowMs Bieżący czas w milisekundach.
 * @returns Tekstowy wykaz agentów.
 */
function listRender(state: string, records: AgentRecord[], store: AgentStore, settings: AgentsSettings, nowMs: number): string {
  if (records.length === 0)
    return state !== "all" ? "Agents of this session in state " + state + ": none." : "Agents of this session: none. AgentStart starts an agent.";
  const lines = ["Agents of this session (" + String(records.length) + ", filter " + state + "); agent result: AgentResult."];
  for (const record of records) {
    const line = "- #" + String(record.number) + " " + record.state + ": " + truncate(record.description || record.task, settings.GOAL_LIMIT) +
      " | type " + (record.type || "-") + " | model " + settings.MODEL_LABEL + " | time " + duration(record, nowMs) +
      " | cost " + record.totalCostUsd.toFixed(2) + " USD" + (store.hasResultFile(record.number) ? " | result: " + store.resultPath(record.number) : "");
    lines.push(line);
  }
  return lines.join("\n");
}

/**
 * Normalizuje zapis czasu w postaci minut i sekund albo godzin, minut i sekund do postaci
 * dwucyfrowej; niewłaściwy format daje znak zastępczy.
 *
 * @param text Zapis czasu.
 * @returns Czas w postaci dwucyfrowej albo znak zastępczy przy niewłaściwym formacie.
 */
function resultClock(text: string): string {
  const parts = text.split(":");
  if ((parts.length !== 2 && parts.length !== 3) || !parts.every((part) => /^\d+$/.test(part))) return "-";
  const numbers = (parts.length === 2 ? [0, ...parts] : parts).map(Number);
  return numbers.map((value) => String(value).padStart(2, "0")).join(":");
}

/**
 * Sprawdza, czy stan agenta jest stanem końcowym.
 *
 * @param state Stan agenta.
 * @returns Wartość logiczna wskazująca, czy stan jest końcowy.
 */
function isFinal(state: AgentState): boolean {
  return FINAL_STATES.includes(state);
}

export { LIST_FILTERS, MAIN_AGENT, STATE_LABELS, agentDescription, fileReference, isFinal, labeled, listRender, remoteLine, resultClock, selectAgents, truncateResult };
export type { DescribeOptions };

// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe produktu Danaco Code udostępniane na warunkach licencji własnościowej;
// redystrybucja oraz modyfikacja bez pisemnej zgody podmiotu uprawnionego są zabronione.
// Wsparcie: support@danaco-group.pl.
// Koniec pliku.
