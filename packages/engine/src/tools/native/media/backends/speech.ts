// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/tools/native/media/backends/speech.ts
// Responsibility:   Moduł speech.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { requireLibrary } from "../../../../components/paths.ts";
import { ToolError } from "../../core/index.ts";
import type { AssetStore, VoiceEntry } from "../assets.ts";
import { unavailable } from "../assets.ts";
import type { Pcm, SpeechBackend, SpeechResult, SpeechToken, VoiceBackend, VoiceInfo, VoiceRequest } from "./types.ts";

interface RecognizerOutput {
  text?: string;
  tokens?: string[];
  timestamps?: number[];
  durations?: number[];
  ys_log_probs?: number[];
}

interface SherpaStream {
  acceptWaveform: (wave: { samples: Float32Array; sampleRate: number }) => void;
}

interface SherpaRecognizer {
  createStream(): SherpaStream;
  decodeAsync(stream: SherpaStream): Promise<RecognizerOutput>;
}

interface SherpaTts {
  sampleRate: number;
  generateAsync(request: { text: string; sid: number; speed: number; generationConfig: Record<string, unknown> }): Promise<{ samples: Float32Array; sampleRate: number }>;
}

/** Interfejs opisuje zakres biblioteki sherpa-onnx-node używany przez program. */
interface SherpaModule {
  OfflineRecognizer: { createAsync(config: Record<string, unknown>): Promise<SherpaRecognizer> };
  OfflineTts: { createAsync(config: Record<string, unknown>): Promise<SherpaTts> };
}

const SPEECH_RATE = 16_000;
/** Stała określa najkrótszy dźwięk przekazywany modelowi, który trwa 0,1 s. */
const MIN_SAMPLES = SPEECH_RATE / 10;
const SPEECH_ASSETS = ["speech-encoder", "speech-decoder", "speech-joiner", "speech-tokens"] as const;

let loaded: SherpaModule | null = null;

/** Ładuje moduł natywny Node-API do procesu przy pierwszym użyciu. */
function sherpa(): SherpaModule {
  loaded ??= requireLibrary<SherpaModule>("sherpa-onnx-node");
  return loaded;
}

function speechTokens(output: RecognizerOutput): SpeechToken[] {
  const tokens = output.tokens ?? [];
  return tokens.map((text, index) => {
    const startS = output.timestamps?.[index] ?? 0;
    const length = output.durations?.[index] ?? 0;
    return { text, startS, endS: startS + length, confidence: Math.exp(output.ys_log_probs?.[index] ?? 0) };
  });
}

/** Klasa rozpoznaje mowę modelem Parakeet TDT w ONNX Runtime, a obliczenia wykonuje w wątku puli procesu. */
class SherpaSpeech implements SpeechBackend {
  readonly name = "sherpa-onnx-node";
  readonly rate = SPEECH_RATE;
  private readonly assets: AssetStore;
  private readonly threads: number;
  private recognizer: Promise<SherpaRecognizer> | null = null;
  private queue: Promise<unknown> = Promise.resolve();

  constructor(assets: AssetStore, threads: number) {
    this.assets = assets;
    this.threads = threads;
  }

  transcribe(audio: Pcm): Promise<SpeechResult> {
    const task = this.queue.then(() => this.run(audio));
    this.queue = task.catch(() => undefined);
    return task;
  }

  private async run(audio: Pcm): Promise<SpeechResult> {
    if (audio.rate !== SPEECH_RATE) throw unavailable("rozpoznawania mowy", "dźwięk ma częstotliwość " + audio.rate + " Hz zamiast " + SPEECH_RATE);
    if (audio.samples.length < MIN_SAMPLES) return { text: "", tokens: [] };
    const recognizer = await this.load();
    const stream = recognizer.createStream();
    const accept = stream.acceptWaveform.bind(stream);
    accept({ samples: audio.samples, sampleRate: audio.rate });
    const output = await recognizer.decodeAsync(stream);
    return { text: (output.text ?? "").trim(), tokens: speechTokens(output) };
  }

  private load(): Promise<SherpaRecognizer> {
    if (this.recognizer === null) {
      this.recognizer = this.create();
      this.recognizer.catch(() => (this.recognizer = null));
    }
    return this.recognizer;
  }

  private async create(): Promise<SherpaRecognizer> {
    await this.assets.require("rozpoznawania mowy", SPEECH_ASSETS);
    return sherpa().OfflineRecognizer.createAsync({
      featConfig: { sampleRate: SPEECH_RATE, featureDim: 80 },
      modelConfig: {
        transducer: { encoder: this.assets.path("speech-encoder"), decoder: this.assets.path("speech-decoder"), joiner: this.assets.path("speech-joiner") },
        tokens: this.assets.path("speech-tokens"),
        numThreads: this.threads,
        provider: "cpu",
        debug: 0,
        modelType: "nemo_transducer",
      },
    });
  }
}

interface LoadedVoice {
  tts: SherpaTts;
  symbols: Set<number>;
}

/** Synteza mowy głosami Piper (VITS) w ONNX Runtime; wejściem są fonemy z modułu `phonemes.ts`. */
class SherpaVoice implements VoiceBackend {
  readonly name = "sherpa-onnx-node";
  private readonly assets: AssetStore;
  private readonly threads: number;
  private readonly loadedVoices = new Map<string, Promise<LoadedVoice>>();
  private queue: Promise<unknown> = Promise.resolve();

  constructor(assets: AssetStore, threads: number) {
    this.assets = assets;
    this.threads = threads;
  }

  voices(): VoiceInfo[] {
    return this.assets.manifest.voices.map((voice) => ({ id: voice.id, label: voice.label, language: voice.language, sampleRate: voice.sampleRate }));
  }

  synthesize(request: VoiceRequest): Promise<Pcm> {
    const task = this.queue.then(() => this.run(request));
    this.queue = task.catch(() => undefined);
    return task;
  }

  private async run(request: VoiceRequest): Promise<Pcm> {
    const entry = this.assets.manifest.voices.find((voice) => voice.id === request.voice);
    if (entry === undefined) throw new ToolError("invalid_argument", "Synteza mowy: nieznany głos " + request.voice + "; dostępne: " + this.voices().map((voice) => voice.id).join(", ") + ".");
    const voice = await this.load(entry);
    const codes = request.sentences.map((sentence) => [...sentence].map((symbol) => symbol.codePointAt(0) ?? 0).filter((code) => voice.symbols.has(code))).filter((sentence) => sentence.length > 0);
    if (codes.length === 0) return { samples: new Float32Array(0), rate: voice.tts.sampleRate };
    const audio = await voice.tts.generateAsync({ text: "", sid: 0, speed: request.rate, generationConfig: { sid: 0, speed: request.rate, phonemeCodepoints: codes } });
    return { samples: audio.samples, rate: audio.sampleRate };
  }

  private load(entry: VoiceEntry): Promise<LoadedVoice> {
    let pending = this.loadedVoices.get(entry.id);
    if (pending === undefined) {
      pending = this.create(entry);
      this.loadedVoices.set(entry.id, pending);
      pending.catch(() => this.loadedVoices.delete(entry.id));
    }
    return pending;
  }

  private async create(entry: VoiceEntry): Promise<LoadedVoice> {
    await this.assets.require("syntezy mowy", [entry.model, entry.tokens]);
    const table = await Bun.file(this.assets.path(entry.tokens)).text();
    const symbols = new Set<number>();
    for (const line of table.split("\n")) if (line.length > 2) symbols.add(line.codePointAt(0) ?? 0);
    const tts = await sherpa().OfflineTts.createAsync({
      model: {
        vits: { model: this.assets.path(entry.model), tokens: this.assets.path(entry.tokens), noiseScale: entry.noiseScale, noiseScaleW: entry.noiseW, lengthScale: entry.lengthScale },
        numThreads: this.threads,
        provider: "cpu",
        debug: false,
      },
      maxNumSentences: 1,
    });
    return { tts, symbols };
  }
}

export { SPEECH_RATE, SherpaSpeech, SherpaVoice };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
