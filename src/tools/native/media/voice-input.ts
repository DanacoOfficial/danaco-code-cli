// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0

import { SilenceDetector, concat, decodeChunk, resample } from "./audio.ts";
import type { Pcm } from "./backends/types.ts";
import type { InputFrame } from "./ports.ts";

type CaptureEnd = "silence" | "end" | "limit" | "timeout" | "stopped";

interface CaptureOptions {
  rate: number;
  silenceMs: number;
  maxMs: number;
  partialMs: number;
  /** Wywoływane co `partialMs` nowego dźwięku wypowiedzi. */
  onPartial?: (audio: Pcm) => void;
}

/** Długość dźwięku sprzed początku mowy dołączana do wypowiedzi. */
const PREROLL_MS = 300;

/** Zbiera jedną wypowiedź ze strumienia ramek: od początku mowy do ciszy, końca strumienia albo limitu. */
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

  constructor(options: CaptureOptions) {
    this.options = options;
    this.detector = new SilenceDetector(options.silenceMs);
    this.done = new Promise<CaptureEnd>((resolve) => (this.settle = resolve));
  }

  get started(): boolean {
    return this.speech;
  }

  audio(): Pcm {
    return { samples: concat(this.kept), rate: this.options.rate };
  }

  finish(end: CaptureEnd): void {
    if (this.ended !== null) return;
    this.ended = end;
    this.settle(end);
  }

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

  private begin(): void {
    this.speech = true;
    for (const chunk of this.preroll) this.keep(chunk);
    this.preroll = [];
  }

  private keep(samples: Float32Array): void {
    this.kept.push(samples);
    this.keptSamples += samples.length;
    if (this.options.onPartial !== undefined && this.keptMs() - this.partialAt >= this.options.partialMs) {
      this.partialAt = this.keptMs();
      this.options.onPartial(this.audio());
    }
  }

  private remember(samples: Float32Array): void {
    this.preroll.push(samples);
    let total = 0;
    for (const chunk of this.preroll) total += chunk.length;
    while (this.preroll.length > 1 && ((total - (this.preroll[0]?.length ?? 0)) * 1000) / this.options.rate >= PREROLL_MS) total -= this.preroll.shift()?.length ?? 0;
  }

  private keptMs(): number {
    return (this.keptSamples * 1000) / this.options.rate;
  }
}

export { UtteranceCapture };
export type { CaptureEnd, CaptureOptions };
