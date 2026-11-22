// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: audio (sektor narzędzi natywnych mediów Danaco Code).
// Odpowiedzialność: moduł udostępnia operacje na dźwięku jednokanałowym: kodowanie i dekodowanie
//   próbek 16-bitowych, zapis formatu WAV, zmianę częstotliwości próbkowania, pomiar głośności
//   ramek, podział nagrania w ciszy oraz wykrywanie mowy i ciszy w strumieniu.
// Zależności: typ `Pcm` z definicji backendów oraz klasa `Buffer` ze środowiska wykonawczego.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import type { Pcm } from "./backends/types.ts";

/** Długość nagłówka pliku WAV w bajtach poprzedzającego dane próbek. */
const WAV_HEADER = 44;
/** Długość ramki analizy ciszy w milisekundach. */
const FRAME_MS = 20;

/**
 * Zapisuje dźwięk jednokanałowy jako plik WAV z próbkami 16-bitowymi.
 *
 * @param audio Dźwięk źródłowy wraz z częstotliwością próbkowania.
 * @returns Bufor bajtów kompletnego pliku WAV.
 */
function encodeWav(audio: Pcm): Uint8Array {
  const bytes = new Uint8Array(WAV_HEADER + audio.samples.length * 2);
  const view = new DataView(bytes.buffer);
  const text = (offset: number, value: string): void => {
    for (let index = 0; index < value.length; index += 1) bytes[offset + index] = value.charCodeAt(index);
  };
  text(0, "RIFF");
  view.setUint32(4, bytes.length - 8, true);
  text(8, "WAVEfmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, audio.rate, true);
  view.setUint32(28, audio.rate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  text(36, "data");
  view.setUint32(40, audio.samples.length * 2, true);
  bytes.set(new Uint8Array(toPcm16(audio.samples).buffer), WAV_HEADER);
  return bytes;
}

/**
 * Zamienia próbki zmiennoprzecinkowe z zakresu od minus jeden do jeden na próbki 16-bitowe
 * całkowite, przycinając wartości spoza zakresu.
 *
 * @param samples Próbki dźwięku w zapisie zmiennoprzecinkowym.
 * @returns Próbki dźwięku w zapisie 16-bitowym całkowitym.
 */
function toPcm16(samples: Float32Array): Int16Array {
  const pcm = new Int16Array(samples.length);
  for (let index = 0; index < samples.length; index += 1) pcm[index] = Math.round(Math.max(-1, Math.min(1, samples[index] ?? 0)) * 32_767);
  return pcm;
}

/**
 * Zamienia próbki 16-bitowe całkowite na próbki zmiennoprzecinkowe z zakresu od minus jeden
 * do jeden.
 *
 * @param pcm Próbki dźwięku w zapisie 16-bitowym całkowitym.
 * @returns Próbki dźwięku w zapisie zmiennoprzecinkowym.
 */
function fromPcm16(pcm: Int16Array): Float32Array {
  const samples = new Float32Array(pcm.length);
  for (let index = 0; index < pcm.length; index += 1) samples[index] = (pcm[index] ?? 0) / 32_768;
  return samples;
}

/**
 * Koduje próbki dźwięku jako próbki 16-bitowe w zapisie base64, który stanowi postać fragmentów
 * dźwięku w kontrakcie strumieni.
 *
 * @param samples Próbki dźwięku w zapisie zmiennoprzecinkowym.
 * @returns Zakodowany fragment dźwięku w zapisie base64.
 */
function encodeChunk(samples: Float32Array): string {
  return Buffer.from(toPcm16(samples).buffer).toString("base64");
}

/**
 * Dekoduje fragment dźwięku z zapisu base64 próbek 16-bitowych na próbki zmiennoprzecinkowe.
 *
 * @param data Fragment dźwięku w zapisie base64.
 * @returns Próbki dźwięku w zapisie zmiennoprzecinkowym.
 */
function decodeChunk(data: string): Float32Array {
  const bytes = Buffer.from(data, "base64");
  return fromPcm16(new Int16Array(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length - (bytes.length % 2))));
}

/**
 * Zmienia częstotliwość próbkowania dźwięku przez interpolację liniową, co jest wystarczające
 * dla mowy przesyłanej w strumieniu.
 *
 * @param audio Dźwięk źródłowy wraz z częstotliwością próbkowania.
 * @param rate Docelowa częstotliwość próbkowania.
 * @returns Dźwięk o docelowej częstotliwości próbkowania; dźwięk niezmieniony, gdy częstotliwość
 *   jest już zgodna albo brak próbek.
 */
function resample(audio: Pcm, rate: number): Pcm {
  if (audio.rate === rate || audio.samples.length === 0) return { samples: audio.samples, rate };
  const length = Math.max(1, Math.round((audio.samples.length * rate) / audio.rate));
  const samples = new Float32Array(length);
  const step = audio.rate / rate;
  for (let index = 0; index < length; index += 1) {
    const position = index * step;
    const left = Math.floor(position);
    const first = audio.samples[left] ?? 0;
    const second = audio.samples[Math.min(left + 1, audio.samples.length - 1)] ?? first;
    samples[index] = first + (second - first) * (position - left);
  }
  return { samples, rate };
}

/**
 * Łączy kolejne tablice próbek dźwięku w jedną ciągłą tablicę.
 *
 * @param parts Lista tablic próbek do połączenia w zadanej kolejności.
 * @returns Jedna tablica próbek złożona z wszystkich części.
 */
function concat(parts: readonly Float32Array[]): Float32Array {
  let total = 0;
  for (const part of parts) total += part.length;
  const samples = new Float32Array(total);
  let offset = 0;
  for (const part of parts) {
    samples.set(part, offset);
    offset += part.length;
  }
  return samples;
}

/**
 * Oblicza głośność skuteczną kolejnych ramek dźwięku o długości wyznaczonej przez stałą `FRAME_MS`.
 *
 * @param audio Dźwięk źródłowy wraz z częstotliwością próbkowania.
 * @returns Lista wartości głośności skutecznej kolejnych ramek.
 */
function frameLevels(audio: Pcm): number[] {
  const size = Math.max(1, Math.round((audio.rate * FRAME_MS) / 1000));
  const levels: number[] = [];
  for (let start = 0; start + size <= audio.samples.length; start += size) {
    let sum = 0;
    for (let index = start; index < start + size; index += 1) sum += (audio.samples[index] ?? 0) ** 2;
    levels.push(Math.sqrt(sum / size));
  }
  return levels;
}

/**
 * Odcinek nagrania wyznaczony czasem początku i końca wyrażonym w sekundach.
 */
interface Span {
  startS: number;
  endS: number;
}

/**
 * Dzieli nagranie na odcinki nie dłuższe niż zadany limit, umieszczając granicę w najcichszej
 * ramce drugiej połowy odcinka, aby nie przecinać wyrazu.
 *
 * @param audio Dźwięk źródłowy wraz z częstotliwością próbkowania.
 * @param maxS Maksymalna długość pojedynczego odcinka w sekundach.
 * @returns Lista odcinków pokrywających całe nagranie.
 */
function splitAtSilence(audio: Pcm, maxS: number): Span[] {
  const levels = frameLevels(audio);
  const perSpan = Math.max(1, Math.round((maxS * 1000) / FRAME_MS));
  const totalS = audio.samples.length / audio.rate;
  const spans: Span[] = [];
  let start = 0;
  while (levels.length - start > perSpan) {
    let quietest = start + perSpan - 1;
    for (let index = start + Math.floor(perSpan / 2); index < start + perSpan; index += 1) if ((levels[index] ?? 0) < (levels[quietest] ?? 0)) quietest = index;
    spans.push({ startS: (start * FRAME_MS) / 1000, endS: ((quietest + 1) * FRAME_MS) / 1000 });
    start = quietest + 1;
  }
  if (totalS > (start * FRAME_MS) / 1000) spans.push({ startS: (start * FRAME_MS) / 1000, endS: totalS });
  return spans;
}

/**
 * Wycina z nagrania fragment odpowiadający zadanemu odcinkowi czasu.
 *
 * @param audio Dźwięk źródłowy wraz z częstotliwością próbkowania.
 * @param span Odcinek czasu wyznaczający granice fragmentu.
 * @returns Fragment dźwięku zawarty w zadanym odcinku czasu.
 */
function slice(audio: Pcm, span: Span): Pcm {
  return { samples: audio.samples.subarray(Math.floor(span.startS * audio.rate), Math.ceil(span.endS * audio.rate)), rate: audio.rate };
}

/**
 * Zmiana stanu wykryta w strumieniu dźwięku: brak zmiany, początek mowy albo koniec mowy.
 */
type SpeechEdge = "none" | "speech_start" | "speech_end";

/**
 * Detektor mowy i ciszy w strumieniu dźwięku oparty na głośności ramek.
 *
 * Próg wykrycia mowy dopasowuje się do bieżącego poziomu tła, a koniec wypowiedzi zostaje
 * stwierdzony po upływie zadanego czasu ciszy.
 */
class SilenceDetector {
  private readonly silenceMs: number;
  private floor = 0.004;
  private speaking = false;
  private quietMs = 0;
  private loudMs = 0;

  /**
   * Tworzy detektor o zadanym czasie ciszy kończącym wypowiedź.
   *
   * @param silenceMs Czas ciszy w milisekundach, po którym wypowiedź zostaje uznana za zakończoną.
   */
  constructor(silenceMs: number) {
    this.silenceMs = silenceMs;
  }

  /** Informuje, czy detektor rozpoznaje aktualnie trwającą wypowiedź. */
  get active(): boolean {
    return this.speaking;
  }

  /**
   * Przyjmuje kolejny fragment dźwięku i aktualizuje stan detektora.
   *
   * @param audio Fragment dźwięku wraz z częstotliwością próbkowania.
   * @returns Zmiana stanu wykryta w tym fragmencie: brak zmiany, początek albo koniec mowy.
   */
  push(audio: Pcm): SpeechEdge {
    let edge: SpeechEdge = "none";
    for (const level of frameLevels(audio)) {
      const loud = level > Math.max(0.012, this.floor * 3);
      if (!loud) this.floor = this.floor * 0.95 + level * 0.05;
      this.loudMs = loud ? this.loudMs + FRAME_MS : 0;
      this.quietMs = loud ? 0 : this.quietMs + FRAME_MS;
      if (!this.speaking && this.loudMs >= 3 * FRAME_MS) {
        this.speaking = true;
        edge = "speech_start";
      } else if (this.speaking && this.quietMs >= this.silenceMs) {
        this.speaking = false;
        edge = "speech_end";
      }
    }
    return edge;
  }
}

export { FRAME_MS, SilenceDetector, concat, decodeChunk, encodeChunk, encodeWav, frameLevels, resample, slice, splitAtSilence };
export type { Span, SpeechEdge };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
