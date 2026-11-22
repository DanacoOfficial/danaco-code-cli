// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: voice-input (sektor narzędzi natywnych mediów Danaco Code).
// Odpowiedzialność: moduł zbiera pojedynczą wypowiedź ze strumienia ramek dźwięku: od wykrytego
//   początku mowy do ciszy, końca strumienia albo osiągnięcia limitu, dołączając dźwięk sprzed
//   początku mowy oraz zgłaszając częściowy wynik w stałych odstępach.
// Zależności: funkcje i detektor ciszy modułu `audio`, typ `Pcm` z definicji backendów oraz typ
//   ramki wejściowej z modułu portów.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { SilenceDetector, concat, decodeChunk, resample } from "./audio.ts";
import type { Pcm } from "./backends/types.ts";
import type { InputFrame } from "./ports.ts";

/**
 * Przyczyna zakończenia zbierania wypowiedzi: cisza, koniec strumienia, osiągnięcie limitu,
 * przekroczenie czasu oczekiwania albo zatrzymanie.
 */
type CaptureEnd = "silence" | "end" | "limit" | "timeout" | "stopped";

/**
 * Opcje zbierania wypowiedzi. Pola określają częstotliwość próbkowania, czas ciszy kończący
 * wypowiedź, maksymalny czas wypowiedzi, odstęp zgłaszania wyniku częściowego oraz opcjonalną
 * funkcję odbierającą wynik częściowy.
 */
interface CaptureOptions {
  rate: number;
  silenceMs: number;
  maxMs: number;
  partialMs: number;
  /** Wywoływane co `partialMs` nowego dźwięku wypowiedzi. */
  onPartial?: (audio: Pcm) => void;
}

/** Długość dźwięku sprzed początku mowy w milisekundach dołączana do wypowiedzi. */
const PREROLL_MS = 300;

/**
 * Zbiera pojedynczą wypowiedź ze strumienia ramek dźwięku.
 *
 * Zbieranie obejmuje dźwięk od wykrytego początku mowy do ciszy, końca strumienia albo
 * osiągnięcia limitu czasu, wraz z dołączonym dźwiękiem sprzed początku mowy. Zakończenie
 * zbierania sygnalizuje obietnica `done`.
 */
class UtteranceCapture {
  readonly done: Promise<CaptureEnd>;
  private readonly options: CaptureOptions;
  private readonly detector: SilenceDetector;
  private readonly kept: Float32Array[] = [];
  private preroll: Float32Array[] = [];
  private keptSamples = 0;
  private partialAt = 0;
  private speech = false;
  private ended: CaptureEnd | null = null;
  private settle: (end: CaptureEnd) => void = () => undefined;

  /**
   * Tworzy mechanizm zbierania wypowiedzi o zadanych opcjach.
   *
   * @param options Opcje zbierania wypowiedzi.
   */
  constructor(options: CaptureOptions) {
    this.options = options;
    this.detector = new SilenceDetector(options.silenceMs);
    this.done = new Promise<CaptureEnd>((resolve) => (this.settle = resolve));
  }

  /** Informuje, czy wykryto już początek mowy w zbieranej wypowiedzi. */
  get started(): boolean {
    return this.speech;
  }

  /**
   * Zwraca dźwięk zebrany dotychczas w ramach wypowiedzi.
   *
   * @returns Zebrany dźwięk wraz z częstotliwością próbkowania.
   */
  audio(): Pcm {
    return { samples: concat(this.kept), rate: this.options.rate };
  }

  /**
   * Kończy zbieranie wypowiedzi z podaną przyczyną, o ile nie zostało jeszcze zakończone.
   *
   * @param end Przyczyna zakończenia zbierania.
   * @returns Brak wartości; funkcja rozwiązuje obietnicę zakończenia.
   */
  finish(end: CaptureEnd): void {
    if (this.ended !== null) return;
    this.ended = end;
    this.settle(end);
  }

  /**
   * Przyjmuje kolejną ramkę strumienia wejściowego i aktualizuje stan zbierania wypowiedzi.
   *
   * @param frame Ramka strumienia wejściowego: dźwięk, koniec wypowiedzi albo żądanie przerwania.
   * @returns Brak wartości; funkcja gromadzi dźwięk oraz kończy zbieranie po wykryciu warunku końca.
   */
  feed(frame: InputFrame): void {
    if (this.ended !== null || frame.type === "interrupt") return;
    if (frame.type === "end") {
      this.finish("end");
      return;
    }
    const chunk = resample({ samples: decodeChunk(frame.data), rate: frame.rate }, this.options.rate);
    const edge = this.detector.push(chunk);
    if (edge === "speech_start" || (edge === "speech_end" && !this.speech)) this.begin();
    if (this.speech) this.keep(chunk.samples);
    else this.remember(chunk.samples);
    if (edge === "speech_end") this.finish("silence");
    else if (this.keptMs() >= this.options.maxMs) this.finish("limit");
  }

  /**
   * Rozpoczyna gromadzenie mowy, dołączając zachowany dźwięk sprzed jej początku.
   *
   * @returns Brak wartości; funkcja przenosi zachowany dźwięk do zbieranej wypowiedzi.
   */
  private begin(): void {
    this.speech = true;
    for (const chunk of this.preroll) this.keep(chunk);
    this.preroll = [];
  }

  /**
   * Dołącza próbki do zbieranej wypowiedzi i zgłasza wynik częściowy po upływie zadanego odstępu.
   *
   * @param samples Próbki dźwięku do dołączenia.
   * @returns Brak wartości; funkcja aktualizuje zebraną wypowiedź oraz zgłasza wynik częściowy.
   */
  private keep(samples: Float32Array): void {
    this.kept.push(samples);
    this.keptSamples += samples.length;
    if (this.options.onPartial !== undefined && this.keptMs() - this.partialAt >= this.options.partialMs) {
      this.partialAt = this.keptMs();
      this.options.onPartial(this.audio());
    }
  }

  /**
   * Zachowuje próbki dźwięku sprzed początku mowy, ograniczając ich łączną długość do przyjętego
   * okna.
   *
   * @param samples Próbki dźwięku do zachowania.
   * @returns Brak wartości; funkcja aktualizuje zachowany dźwięk sprzed początku mowy.
   */
  private remember(samples: Float32Array): void {
    this.preroll.push(samples);
    let total = 0;
    for (const chunk of this.preroll) total += chunk.length;
    while (this.preroll.length > 1 && ((total - (this.preroll[0]?.length ?? 0)) * 1000) / this.options.rate >= PREROLL_MS) total -= this.preroll.shift()?.length ?? 0;
  }

  /**
   * Oblicza długość zebranej wypowiedzi w milisekundach.
   *
   * @returns Długość zebranej wypowiedzi w milisekundach.
   */
  private keptMs(): number {
    return (this.keptSamples * 1000) / this.options.rate;
  }
}

export { UtteranceCapture };
export type { CaptureEnd, CaptureOptions };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
