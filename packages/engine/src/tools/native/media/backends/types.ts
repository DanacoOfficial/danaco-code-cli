// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/tools/native/media/backends/types.ts
// Responsibility:   Moduł types.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

/** Obraz rastrowy w pamięci: cztery bajty RGBA na piksel. */
interface Bitmap {
  width: number;
  height: number;
  rgba: Uint8Array;
}

/** Interfejs opisuje dźwięk jednokanałowy w próbkach zmiennoprzecinkowych z zakresu od -1 do 1. */
interface Pcm {
  samples: Float32Array;
  rate: number;
}

type OcrLayout = "auto" | "block" | "column" | "line" | "word" | "sparse";

interface OcrLine {
  text: string;
  confidence: number;
  /** Pole zawiera prostokąt wiersza w pikselach obrazu: lewa, góra, prawa, dół. */
  box: [number, number, number, number];
}

interface OcrPage {
  text: string;
  confidence: number;
  lines: OcrLine[];
  /** Nazwa odczytu, który dał wynik: `ppocr` albo `tesseract`. */
  engine?: string;
  /** Pole zawiera kroki przygotowania obrazu wykonane przed odczytem. */
  preparation?: string[];
}

interface OcrRequest {
  image: Uint8Array;
  /** Obraz już zdekodowany; pozwala pominąć ponowne dekodowanie danych z pola `image`. */
  bitmap?: Bitmap;
  /** Ścieżka pliku obrazu; pozwala zdekodować obraz bez zapisu danych z pola `image`. */
  path?: string;
  languages: string[];
  layout: OcrLayout;
  /** Pole zawiera opis źródła obrazu w komunikacie błędu, na przykład ścieżkę pliku. */
  source?: string;
  /** Limit czasu rozpoznawania w milisekundach; przekroczenie daje błąd `ocr_timeout`. */
  timeoutMs?: number;
  /** Zatrzymanie w trakcie rozpoznawania daje błąd `ocr_stopped`. */
  signal?: AbortSignal;
}

interface OcrBackend {
  readonly name: string;
  languages(): string[];
  recognize(request: OcrRequest): Promise<OcrPage>;
  close(): Promise<void>;
}

interface PdfDocument {
  pages: number;
  text(page: number): string | Promise<string>;
  /** Rasteryzuje stronę; skala jest zmniejszana tak, aby obraz nie przekroczył `maxPixels` pikseli. */
  render(page: number, scale: number, maxPixels?: number): Promise<Bitmap>;
  close(): void;
}

interface PdfBackend {
  readonly name: string;
  /**
   * Otwiera dokument; bufor `bytes` przechodzi do modułu i po wywołaniu nie nadaje się do użycia.
   * `source` to opis źródła w komunikacie błędu, na przykład ścieżka pliku.
   */
  open(bytes: Uint8Array, source?: string): Promise<PdfDocument>;
}

interface StreamInfo {
  index: number;
  kind: "video" | "audio" | "subtitle" | "other";
  codec: string;
  durationS: number;
  width?: number;
  height?: number;
  fps?: number;
  sampleRate?: number;
  channels?: number;
  bitRate?: number;
  language?: string;
}

interface MediaProbe {
  format: string;
  durationS: number;
  bitRate: number;
  tags: Record<string, string>;
  streams: StreamInfo[];
}

interface TimeRange {
  startS: number;
  /** Koniec zakresu w sekundach; 0 oznacza koniec pliku. */
  endS: number;
}

interface KeyframeRequest extends TimeRange {
  intervalS: number;
  limit: number;
}

interface Keyframe {
  timeS: number;
  width: number;
  height: number;
  jpeg: Uint8Array;
}

interface DecodeBackend {
  readonly name: string;
  probe(path: string): Promise<MediaProbe>;
  /** Dekoduje ścieżkę dźwiękową do jednego kanału o wskazanej częstotliwości próbkowania. */
  audio(path: string, rate: number, range: TimeRange, signal?: AbortSignal): Promise<Pcm>;
  /** Dekoduje klatki kluczowe w zadanym odstępie; każda trafia do `onFrame` jako JPEG. */
  keyframes(path: string, request: KeyframeRequest, onFrame: (frame: Keyframe) => Promise<void> | void, signal?: AbortSignal): Promise<number>;
  /** Dekoduje obraz; z `maxPixels` obraz większy jest pomniejszany do tej liczby pikseli. */
  image(path: string, maxPixels?: number): Promise<Bitmap>;
}

interface SpeechToken {
  text: string;
  startS: number;
  endS: number;
  confidence: number;
}

interface SpeechResult {
  text: string;
  tokens: SpeechToken[];
}

interface SpeechBackend {
  readonly name: string;
  readonly rate: number;
  transcribe(audio: Pcm): Promise<SpeechResult>;
}

interface VoiceInfo {
  id: string;
  label: string;
  language: string;
  sampleRate: number;
}

interface VoiceRequest {
  sentences: string[];
  voice: string;
  rate: number;
}

interface VoiceBackend {
  readonly name: string;
  voices(): VoiceInfo[];
  synthesize(request: VoiceRequest): Promise<Pcm>;
}

/** Interfejs opisuje sieć neuronową, która powiększa obraz czterokrotnie. */
interface ImageUpscaler {
  upscale(bitmap: Bitmap, signal?: AbortSignal): Promise<Bitmap>;
  close(): Promise<void>;
}

/** Komplet modułów przetwarzania; każdy powstaje przy pierwszym użyciu. */
interface MediaBackends {
  ocr(): Promise<OcrBackend>;
  pdf(): Promise<PdfBackend>;
  decode(): Promise<DecodeBackend>;
  speech(): Promise<SpeechBackend>;
  voice(): Promise<VoiceBackend>;
  upscaler?(): Promise<ImageUpscaler>;
  describe(): Promise<Array<{ feature: string; library: string; available: boolean; reason: string }>>;
  /** Sprawdza zasoby i biblioteki wskazanych funkcji; brak daje błąd `backend_unavailable`. */
  require?(features: readonly string[]): Promise<void>;
  close(): Promise<void>;
}

export type {
  Bitmap,
  DecodeBackend,
  ImageUpscaler,
  Keyframe,
  KeyframeRequest,
  MediaBackends,
  MediaProbe,
  OcrBackend,
  OcrLayout,
  OcrLine,
  OcrPage,
  OcrRequest,
  Pcm,
  PdfBackend,
  PdfDocument,
  SpeechBackend,
  SpeechResult,
  SpeechToken,
  StreamInfo,
  TimeRange,
  VoiceBackend,
  VoiceInfo,
  VoiceRequest,
};

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
