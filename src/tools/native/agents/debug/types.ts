// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: types (składowa debugowania programu agents narzędzi natywnych Danaco Code).
// Odpowiedzialność: moduł definiuje współdzielone typy składowej debugowania: dozwolone narzędzia,
//   komunikaty i wywołania modelu, blokadę końca tury, ustalenia, edycje oraz rekord przebiegu wraz
//   z jego stanem, limitem i miarami pokrycia.
// Zależności: moduł nie korzysta z zależności zewnętrznych.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

/** Lista dozwolonych narzędzi agenta debugowania ustalona w kodzie, niepodlegająca konfiguracji. */
const ALLOWED_TOOLS = ["SearchFile", "SearchContent", "Read", "Edit"] as const;

/** Typ dotyczy: nazwa narzędzia dozwolonego dla agenta debugowania. */
type AllowedTool = (typeof ALLOWED_TOOLS)[number];

/** Nazwa usługi modelu, przez którą agent debugowania wysyła zapytania do modelu. */
const MODEL_SERVICE = "agent_debug_model";

/** Typ dotyczy: wywołanie narzędzia zgłoszone przez model: identyfikator, nazwa i wejście. */
interface ModelCall {
  id: string;
  name: string;
  input: unknown;
}

/** Typ dotyczy: komunikat rozmowy agenta debugowania: zlecającego, modelu z wywołaniami albo wynik narzędzia. */
type DebugMessage =
  | { role: "user"; text: string }
  | { role: "assistant"; text: string; calls: ModelCall[] }
  | { role: "tool"; callId: string; name: string; text: string; isError: boolean };

/** Typ dotyczy: specyfikacja narzędzia udostępnianego modelowi: nazwa, opis i schemat wejścia. */
interface ToolSpec {
  name: AllowedTool;
  description: string;
  inputSchema: Record<string, unknown>;
}

/** Typ dotyczy: żądanie kroku modelu: identyfikator przebiegu, model, komunikaty, dozwolone narzędzia i sygnał zatrzymania. */
interface ModelRequest {
  run: string;
  model: string | null;
  messages: readonly DebugMessage[];
  tools: readonly ToolSpec[];
  signal: AbortSignal;
}

/** Brak wywołań oznacza próbę zakończenia tury. */
interface ModelReply {
  text: string;
  calls: ModelCall[];
  inputTokens?: number;
  outputTokens?: number;
}

/** Model agenta: przekazuje wyniki narzędzi w całości i nie udostępnia narzędzi spoza `tools`. */
interface DebugModel {
  step(request: ModelRequest): Promise<ModelReply>;
}

/** Typ dotyczy: wynik wywołania narzędzia przez agenta: treść i znacznik błędu. */
interface CallResult {
  text: string;
  isError: boolean;
}

/** Typ dotyczy: rozstrzygnięcie próby zakończenia tury: zgoda na zakończenie oraz treść uzasadnienia. */
interface TurnVerdict {
  allowed: boolean;
  text: string;
}

/** Typ dotyczy: blokada końca tury: jedyna droga agenta do narzędzi i do zakończenia pracy. */
interface TurnEndLock {
  tools(): ToolSpec[];
  call(name: string, input: unknown): Promise<CallResult>;
  endTurn(text: string): TurnVerdict;
}

/** Typ dotyczy: ustalenie agenta: miejsce (`ścieżka:wiersz`), opis, dowód, identyfikator edycji albo `null`. */
interface Finding {
  place: string;
  description: string;
  evidence: string;
  edit: string | null;
}

/** Typ dotyczy: wpis edycji wykonanej przez agenta: operacja, plik, zakres wierszy oraz liczby wierszy dodanych i usuniętych. */
interface EditEntry {
  operation: string;
  path: string;
  fromLine: number;
  toLine: number;
  added: number;
  removed: number;
}

/** Typ dotyczy: stan przebiegu debugowania: praca, ukończenie, niedokończenie, zatrzymanie albo błąd. */
type RunState = "working" | "complete" | "unfinished" | "stopped" | "failed";

/** Limit przebiegu wyrażony czasem i liczbą tokenów; wartość zero oznacza brak odpowiedniego limitu. */
interface RunLimit {
  seconds: number;
  tokens: number;
}

/** Typ dotyczy: miary pokrycia przebiegu: liczby plików i wierszy oraz liczby już odczytane. */
interface CoverageTotals {
  files: number;
  filesRead: number;
  lines: number;
  linesRead: number;
}

/** Typ dotyczy: liczby plików pominiętych w przebiegu według przyczyny: binarne, brakujące i dowiązania. */
interface SkippedFiles {
  binary: number;
  missing: number;
  links: number;
}

/** Typ dotyczy: rekord przebiegu debugowania: identyfikator, stan, repozytorium, zakres, cel, miary pokrycia, edycje i ustalenia. */
interface RunRecord {
  id: string;
  state: RunState;
  repository: string;
  patterns: string[];
  goal: string;
  model: string | null;
  launcher: string;
  work: string;
  startedAt: number;
  endedAt: number | null;
  elapsedMs: number;
  limit: RunLimit;
  totals: CoverageTotals;
  steps: number;
  tokens: number;
  tokensEstimated: boolean;
  rejectedEnds: number;
  blockedCalls: number;
  edits: EditEntry[];
  findings: number;
  findingsConfirmed: boolean;
  reason: string;
  skipped: SkippedFiles;
}

export { ALLOWED_TOOLS, MODEL_SERVICE };
export type { AllowedTool, ModelCall, DebugMessage, ToolSpec, ModelRequest, ModelReply, DebugModel, CallResult, TurnVerdict, TurnEndLock, Finding, EditEntry, RunState, RunLimit, CoverageTotals, SkippedFiles, RunRecord };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
