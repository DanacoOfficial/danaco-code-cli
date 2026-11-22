// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: ports (sektor narzędzi natywnych mediów Danaco Code).
// Odpowiedzialność: moduł definiuje kontrakty wymiany danych między narzędziami mediów a ich
//   otoczeniem: port modelu sesji dla treści multimodalnej oraz porty klienta i agenta obsługujące
//   przebieg interakcji głosowej wraz z typami stanów, ramek wejściowych i zdarzeń wyjściowych.
// Zależności: typ `AbortSignal` ze środowiska wykonawczego; moduł nie importuje innych modułów.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

/**
 * Żądanie opisu treści multimodalnej kierowane do modelu sesji. Pole `kind` wskazuje rodzaj
 * treści, pole `path` bezwzględną ścieżkę pliku źródłowego, pole `mime` typ zawartości pliku, a pole
 * `question` polecenie określające oczekiwany zakres opisu.
 */
interface ModelRequest {
  kind: "image" | "audio";
  path: string;
  mime: string;
  question: string;
}

/**
 * Port Code CLI do modelu sesji przekazujący plik jako treść multimodalną.
 *
 * Metoda `describe` przyjmuje żądanie opisu oraz sygnał przerwania i zwraca tekst opisu wraz
 * z opcjonalną nazwą modelu, który go wytworzył. Odrzucenie sygnałem przerwania kończy operację
 * błędem przerwania.
 */
interface SessionModelPort {
  describe(request: ModelRequest, signal: AbortSignal): Promise<{ text: string; model?: string }>;
}

/**
 * Stan przebiegu interakcji głosowej, od nasłuchu przez rozpoznawanie, przetwarzanie i mowę aż
 * do zakończenia, zatrzymania albo niepowodzenia.
 */
type VoiceState = "listening" | "recognizing" | "thinking" | "speaking" | "finished" | "stopped" | "failed";

/**
 * Ramka strumienia wejściowego interakcji głosowej. Wariant `audio` przenosi kolejne próbki
 * dźwięku, wariant `end` sygnalizuje koniec wypowiedzi, a wariant `interrupt` żądanie przerwania
 * bieżącej wypowiedzi modelu.
 */
type InputFrame =
  | { type: "audio"; seq: number; rate: number; data: string }
  | { type: "end" }
  | { type: "interrupt" };

/**
 * Zdarzenie przekazywane klientowi w trakcie interakcji głosowej. Dźwięk w ramkach i zdarzeniach
 * jest reprezentowany jako próbki 16-bitowe w jednym kanale, zakodowane w formacie base64. Kolejne
 * warianty opisują zmianę stanu, transkrypcję, odpowiedź tekstową, ramkę dźwięku, przerwanie oraz
 * błąd.
 */
type VoiceEvent =
  | { type: "state"; session: string; state: VoiceState }
  | { type: "transcript"; session: string; final: boolean; text: string; target: "input" | "send" | "talk" }
  | { type: "reply"; session: string; text: string }
  | { type: "audio"; session: string; seq: number; rate: number; data: string; last: boolean }
  | { type: "interrupted"; session: string; reason: "speech" | "client" | "stop" }
  | { type: "error"; session: string; code: string; message: string };

/**
 * Port klienta interakcji głosowej. Metoda `subscribe` rejestruje odbiorcę ramek wejściowych
 * danego strumienia i zwraca funkcję anulującą subskrypcję, a metoda `emit` przekazuje klientowi
 * zdarzenie wyjściowe.
 */
interface VoiceClientPort {
  subscribe(stream: string, receive: (frame: InputFrame) => void): () => void;
  emit(event: VoiceEvent): void;
}

/**
 * Port agenta obsługującego interakcję głosową. Metoda `message` przekazuje agentowi tekst
 * polecenia, metoda `reply` zwraca odpowiedź po zakończeniu tury agenta, a metoda `lastReply`
 * udostępnia ostatnią odpowiedź albo wartość `null`, gdy odpowiedź jeszcze nie powstała.
 */
interface VoiceAgentPort {
  message(text: string): Promise<void>;
  /** Odpowiedź agenta po zakończeniu jego tury. */
  reply(signal: AbortSignal): Promise<string>;
  lastReply(): string | null;
}

export type { InputFrame, ModelRequest, SessionModelPort, VoiceAgentPort, VoiceClientPort, VoiceEvent, VoiceState };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
