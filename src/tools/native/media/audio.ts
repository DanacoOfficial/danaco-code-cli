// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0

import type { Pcm } from "./backends/types.ts";

const WAV_HEADER = 44;
/** Długość ramki analizy ciszy w milisekundach. */
const FRAME_MS = 20;

/** Zapisuje dźwięk jednokanałowy jako plik WAV z próbkami 16-bitowymi. */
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

function toPcm16(samples: Float32Array): Int16Array {
  const pcm = new Int16Array(samples.length);
  for (let index = 0; index < samples.length; index += 1) pcm[index] = Math.round(Math.max(-1, Math.min(1, samples[index] ?? 0)) * 32_767);
  return pcm;
}

function fromPcm16(pcm: Int16Array): Float32Array {
  const samples = new Float32Array(pcm.length);
  for (let index = 0; index < pcm.length; index += 1) samples[index] = (pcm[index] ?? 0) / 32_768;
  return samples;
}

/** Próbki 16-bitowe w zapisie base64: postać fragmentów dźwięku w kontrakcie strumieni. */
function encodeChunk(samples: Float32Array): string {
  return Buffer.from(toPcm16(samples).buffer).toString("base64");
}

function decodeChunk(data: string): Float32Array {
  const bytes = Buffer.from(data, "base64");
  return fromPcm16(new Int16Array(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length - (bytes.length % 2))));
}

/** Zmienia częstotliwość próbkowania interpolacją liniową; wystarcza dla mowy w strumieniu. */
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

/** Głośność skuteczna ramek o długości `FRAME_MS`. */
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

interface Span {
  startS: number;
  endS: number;
}

/**
 * Dzieli nagranie na odcinki nie dłuższe niż `maxS`; granica wypada w najcichszej ramce
 * drugiej połowy odcinka, aby nie przecinać wyrazu.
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

function slice(audio: Pcm, span: Span): Pcm {
  return { samples: audio.samples.subarray(Math.floor(span.startS * audio.rate), Math.ceil(span.endS * audio.rate)), rate: audio.rate };
}

type SpeechEdge = "none" | "speech_start" | "speech_end";

/**
 * Wykrywanie mowy i ciszy w strumieniu po głośności ramek: próg dopasowuje się do poziomu tła,
 * a koniec wypowiedzi następuje po `silenceMs` ciszy.
 */
class SilenceDetector {
  private readonly silenceMs: number;
  private floor = 0.004;
  private speaking = false;
  private quietMs = 0;
  private loudMs = 0;

  constructor(silenceMs: number) {
    this.silenceMs = silenceMs;
  }

  get active(): boolean {
    return this.speaking;
  }

  /** Przyjmuje fragment dźwięku; zwraca zmianę stanu wykrytą w tym fragmencie. */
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
