// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0

import { errorText } from "../../core/index.ts";
import { AssetStore } from "../assets.ts";
import type { MediaSettings } from "../settings.ts";
import { LibavDecode } from "./decode.ts";
import { TesseractOcr } from "./ocr.ts";
import { PdfiumPdf } from "./pdf.ts";
import { SherpaSpeech, SherpaVoice } from "./speech.ts";
import type { DecodeBackend, MediaBackends, OcrBackend, PdfBackend, SpeechBackend, VoiceBackend } from "./types.ts";

interface FeatureState {
  feature: string;
  library: string;
  available: boolean;
  reason: string;
}

/** Zasoby wymagane przez funkcję; pusta lista oznacza funkcję bez plików modeli. */
function requiredAssets(store: AssetStore, feature: string): string[] {
  if (feature === "ocr") return ["ocr-pol"];
  if (feature === "speech") return store.group("speech").map((asset) => asset.id);
  if (feature === "voice") return store.group("voice").map((asset) => asset.id);
  return [];
}

/** Moduły przetwarzania działające w procesie: biblioteki ładowane przy pierwszym użyciu funkcji. */
class InProcessBackends implements MediaBackends {
  readonly store: AssetStore;
  private readonly settings: MediaSettings;
  private ocrBackend: TesseractOcr | null = null;
  private pdfBackend: PdfiumPdf | null = null;
  private decodeBackend: LibavDecode | null = null;
  private speechBackend: SherpaSpeech | null = null;
  private voiceBackend: SherpaVoice | null = null;

  constructor(settings: MediaSettings, store: AssetStore = new AssetStore(settings.assetsDir, settings.assetsVerify)) {
    this.settings = settings;
    this.store = store;
  }

  async ocr(): Promise<OcrBackend> {
    return (this.ocrBackend ??= new TesseractOcr(this.store));
  }

  async pdf(): Promise<PdfBackend> {
    return (this.pdfBackend ??= new PdfiumPdf());
  }

  async decode(): Promise<DecodeBackend> {
    return (this.decodeBackend ??= new LibavDecode());
  }

  async speech(): Promise<SpeechBackend> {
    return (this.speechBackend ??= new SherpaSpeech(this.store, this.settings.threads));
  }

  async voice(): Promise<VoiceBackend> {
    return (this.voiceBackend ??= new SherpaVoice(this.store, this.settings.threads));
  }

  async describe(): Promise<FeatureState[]> {
    const libraries: Array<[string, string]> = [["ocr", "tesseract.js"], ["pdf", "@hyzyla/pdfium"], ["decode", "node-av-lgpl"], ["speech", "sherpa-onnx-node"], ["voice", "sherpa-onnx-node"]];
    const states: FeatureState[] = [];
    for (const [feature, library] of libraries) {
      const reason = await this.store.require(feature, requiredAssets(this.store, feature)).then(() => "", errorText);
      states.push({ feature, library, available: reason === "", reason });
    }
    return states;
  }

  async close(): Promise<void> {
    await this.ocrBackend?.close();
  }
}

const shared = new Map<string, InProcessBackends>();

/** Jeden komplet modułów na katalog zasobów w procesie: modele ładują się raz. */
function sharedBackends(settings: MediaSettings): InProcessBackends {
  const key = settings.assetsDir + "|" + settings.assetsVerify + "|" + settings.threads;
  let found = shared.get(key);
  if (found === undefined) {
    found = new InProcessBackends(settings);
    shared.set(key, found);
  }
  return found;
}

export { InProcessBackends, sharedBackends };
export type { FeatureState };
