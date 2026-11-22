// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: transcript (sektor narzędzi natywnych mediów Danaco Code).
// Odpowiedzialność: moduł składa transkrypcję dźwięku z jednostek zwracanych przez model mowy:
//   łączy jednostki w słowa, słowa w odcinki, rozpoznaje język, wyznacza poziom pewności oraz
//   zapisuje wynik w postaci tekstu, wierszy z czasem albo napisów w formacie SRT.
// Zależności: typy i funkcje modułów `audio`, `common` oraz `language`, definicje backendów
//   oraz typ `ToolContext` z sektora rdzenia.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import type { ToolContext } from "../core/index.ts";
import { slice, splitAtSilence } from "./audio.ts";
import type { MediaBackends, Pcm, SpeechToken } from "./backends/types.ts";
import { formatSeconds } from "./common.ts";
import { detectLanguage } from "./language.ts";
import type { LanguageGuess } from "./language.ts";

/**
 * Interfejs opisuje pojedyncze słowo transkrypcji. Pola określają treść słowa, czas początku i końca w sekundach
 * oraz poziom pewności rozpoznania.
 */
interface Word {
  text: string;
  startS: number;
  endS: number;
  confidence: number;
}

/**
 * Interfejs opisuje odcinek transkrypcji. Pola określają czas początku i końca w sekundach oraz połączoną treść
 * tekstową odcinka.
 */
interface Segment {
  startS: number;
  endS: number;
  text: string;
}

/**
 * Interfejs opisuje kompletny wynik transkrypcji. Pola zawierają pełny tekst, czas trwania nagrania, listę słów
 * i odcinków, rozpoznany język, poziom pewności oraz znacznik niekompletności wyniku.
 */
interface Transcript {
  text: string;
  durationS: number;
  words: Word[];
  segments: Segment[];
  language: LanguageGuess;
  confidence: number;
  /** `true`, gdy praca została zatrzymana przed końcem nagrania. */
  partial: boolean;
}

/** Przerwa między słowami w sekundach, po której rozpoczyna się nowy odcinek. */
const SEGMENT_GAP_S = 1;
/** Maksymalna długość odcinka w znakach, po przekroczeniu której odcinek zostaje zamknięty. */
const SEGMENT_MAX_CHARS = 200;

/**
 * Składa słowa z jednostek zwróconych przez model mowy; jednostka rozpoczynająca się od odstępu
 * otwiera nowe słowo, a pozostałe jednostki są dołączane do słowa bieżącego.
 *
 * @param tokens Jednostki rozpoznania wraz z czasami i poziomem pewności.
 * @param offsetS Przesunięcie czasowe w sekundach dodawane do czasów jednostek.
 * @returns Lista słów z czasami i poziomem pewności, bez elementów pustych.
 */
function tokensToWords(tokens: SpeechToken[], offsetS: number): Word[] {
  const words: Word[] = [];
  let boundary = false;
  for (const token of tokens) {
    const last = words[words.length - 1];
    const text = token.text.trim();
    if (text === "") {
      boundary = true;
      continue;
    }
    if (last === undefined || boundary || token.text.startsWith(" ") || token.text.startsWith("▁")) {
      boundary = false;
      words.push({ text: text.replace(/^▁/, ""), startS: offsetS + token.startS, endS: offsetS + token.endS, confidence: token.confidence });
    } else {
      last.text += text;
      last.endS = offsetS + token.endS;
      last.confidence = Math.min(last.confidence, token.confidence);
    }
  }
  return words.filter((word) => word.text !== "");
}

/**
 * Łączy słowa w odcinki zamykane znakiem końca zdania, przerwą przekraczającą próg albo
 * osiągnięciem limitu długości.
 *
 * @param words Lista słów transkrypcji w kolejności czasowej.
 * @returns Lista odcinków pokrywających wszystkie słowa.
 */
function wordsToSegments(words: Word[]): Segment[] {
  const segments: Segment[] = [];
  let current: Segment | null = null;
  for (const word of words) {
    if (current !== null && word.startS - current.endS > SEGMENT_GAP_S) {
      segments.push(current);
      current = null;
    }
    if (current === null) current = { startS: word.startS, endS: word.endS, text: word.text };
    else {
      current.text += " " + word.text;
      current.endS = word.endS;
    }
    if (/[.!?…]$/.test(word.text) || current.text.length >= SEGMENT_MAX_CHARS) {
      segments.push(current);
      current = null;
    }
  }
  if (current !== null) segments.push(current);
  return segments;
}

/**
 * Buduje kompletny wynik transkrypcji na podstawie listy słów, czasu trwania oraz znacznika
 * niekompletności.
 *
 * @param words Lista słów transkrypcji.
 * @param durationS Czas trwania nagrania w sekundach.
 * @param partial Znacznik przerwania pracy przed końcem nagrania.
 * @returns Kompletny wynik transkrypcji wraz z tekstem, odcinkami, językiem i poziomem pewności.
 */
function buildTranscript(words: Word[], durationS: number, partial: boolean): Transcript {
  const text = words.map((word) => word.text).join(" ");
  const confidence = words.length === 0 ? 0 : Math.round((words.reduce((sum, word) => sum + word.confidence, 0) / words.length) * 100);
  return { text, durationS, words, segments: wordsToSegments(words), language: detectLanguage(text), confidence, partial };
}

/**
 * Transkrybuje dźwięk, dzieląc go na odcinki w miejscach ciszy, zgłaszając postęp oraz zwracając
 * część rozpoznaną po otrzymaniu sygnału zatrzymania.
 *
 * @param context Kontekst narzędzia udostępniający sygnał przerwania oraz zgłaszanie postępu.
 * @param backends Zestaw backendów przetwarzania udostępniający model mowy.
 * @param audio Dźwięk źródłowy wraz z częstotliwością próbkowania.
 * @param offsetS Przesunięcie czasowe w sekundach dodawane do czasów rozpoznanych słów.
 * @param chunkS Maksymalna długość pojedynczego odcinka w sekundach.
 * @returns Kompletny wynik transkrypcji; oznaczony jako niekompletny, gdy pracę przerwano.
 */
async function transcribe(context: ToolContext, backends: MediaBackends, audio: Pcm, offsetS: number, chunkS: number): Promise<Transcript> {
  const speech = await backends.speech();
  const spans = splitAtSilence(audio, chunkS);
  const words: Word[] = [];
  let partial = false;
  for (const [index, span] of spans.entries()) {
    if (context.signal.aborted) {
      partial = true;
      break;
    }
    if (spans.length > 1) context.emit("Transkrypcja: odcinek " + (index + 1) + " z " + spans.length);
    const result = await speech.transcribe(slice(audio, span));
    words.push(...tokensToWords(result.tokens, offsetS + span.startS));
  }
  return buildTranscript(words, audio.samples.length / audio.rate, partial);
}

/**
 * Formatuje czas w sekundach jako znacznik napisów w formacie SRT z dokładnością do milisekund.
 *
 * @param seconds Czas w sekundach.
 * @returns Znacznik czasu w postaci godziny, minuty, sekundy oraz milisekundy.
 */
function srtStamp(seconds: number): string {
  const whole = Math.floor(seconds);
  const pad = (value: number, width = 2): string => String(value).padStart(width, "0");
  return pad(Math.floor(whole / 3600)) + ":" + pad(Math.floor((whole % 3600) / 60)) + ":" + pad(whole % 60) + "," + pad(Math.round((seconds - whole) * 1000) % 1000, 3);
}

/**
 * Zapisuje odcinki transkrypcji jako napisy w formacie SRT.
 *
 * @param segments Lista odcinków transkrypcji.
 * @returns Tekst napisów w formacie SRT.
 */
function toSrt(segments: Segment[]): string {
  return segments.map((segment, index) => index + 1 + "\n" + srtStamp(segment.startS) + " --> " + srtStamp(segment.endS) + "\n" + segment.text + "\n").join("\n");
}

/**
 * Zapisuje odcinki transkrypcji jako wiersze tekstu poprzedzone czasem początku odcinka.
 *
 * @param segments Lista odcinków transkrypcji.
 * @returns Tekst złożony z wierszy, z których każdy zawiera czas początku oraz treść odcinka.
 */
function segmentLines(segments: Segment[]): string {
  return segments.map((segment) => "[" + formatSeconds(segment.startS) + "] " + segment.text).join("\n");
}

export { buildTranscript, segmentLines, toSrt, tokensToWords, transcribe, wordsToSegments };
export type { Segment, Transcript, Word };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
