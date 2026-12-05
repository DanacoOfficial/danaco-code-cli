// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/tools/native/media/backends/index.ts
// Responsibility:   Moduł index.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { importLibraryModule, requireLibrary } from "../../../../components/paths.ts";
import { errorText } from "../../core/index.ts";
import { AssetStore, unavailable } from "../assets.ts";
import type { MediaSettings } from "../settings.ts";
import { LibavDecode } from "./decode.ts";
import { Esrgan } from "./esrgan.ts";
import { TesseractOcr } from "./ocr.ts";
import { PipelineOcr } from "./ocr-pipeline.ts";
import { PdfiumPdf } from "./pdf.ts";
import { SherpaSpeech, SherpaVoice } from "./speech.ts";
import type { DecodeBackend, MediaBackends, OcrBackend, PdfBackend, SpeechBackend, VoiceBackend } from "./types.ts";

interface FeatureState {
  feature: string;
  library: string;
  available: boolean;
  reason: string;
}

const LIBRARIES: ReadonlyArray<readonly [string, string]> = [["ocr", "tesseract.js"], ["image", "onnxruntime-node"], ["pdf", "@hyzyla/pdfium"], ["decode", "node-av-lgpl"], ["speech", "sherpa-onnx-node"], ["voice", "sherpa-onnx-node"]];
/** Słownik przypisuje każdej funkcji nazwę używaną w komunikacie błędu polecenia. */
const LABELS: Record<string, string> = { ocr: "rozpoznawania tekstu", image: "poprawy obrazu", pdf: "odczytu PDF", decode: "dekodowania", speech: "rozpoznawania mowy", voice: "syntezy mowy" };

/** Zasoby wymagane przez funkcję; pusta lista oznacza funkcję bez plików modeli. */
function requiredAssets(store: AssetStore, feature: string, languages: readonly string[]): string[] {
  if (feature === "ocr") return [...languages.map((language) => "ocr-" + language), "ppocr-det", "ppocr-rec-latin", "ppocr-rec-cyrillic", "image-esrgan"];
  if (feature === "image") return ["image-esrgan"];
  if (feature === "speech") return store.group("speech").map((asset) => asset.id);
  if (feature === "voice") return store.group("voice").map((asset) => asset.id);
  return [];
}

/** Ładuje bibliotekę funkcji do procesu; błąd ładowania wyłącza funkcję. */
async function loadLibrary(feature: string): Promise<void> {
  if (feature === "ocr") {
    await importLibraryModule("tesseract.js/src/index.js");
    requireLibrary("onnxruntime-node");
  } else if (feature === "image") requireLibrary("onnxruntime-node");
  else if (feature === "pdf") await import("@hyzyla/pdfium");
  else if (feature === "decode") await importLibraryModule("node-av-lgpl/dist/lib/index.js");
  else requireLibrary("sherpa-onnx-node");
}

/** Klasa udostępnia moduły przetwarzania działające w procesie, a biblioteki ładuje przy pierwszym użyciu funkcji. */
class InProcessBackends implements MediaBackends {
  readonly store: AssetStore;
  private readonly settings: MediaSettings;
  private ocrBackend: PipelineOcr | null = null;
  private esrganBackend: Esrgan | null = null;
  private pdfBackend: PdfiumPdf | null = null;
  private decodeBackend: LibavDecode | null = null;
  private speechBackend: SherpaSpeech | null = null;
  private voiceBackend: SherpaVoice | null = null;

  constructor(settings: MediaSettings, store: AssetStore = new AssetStore(settings.assetsDir, settings.assetsVerify)) {
    this.settings = settings;
    this.store = store;
  }

  async ocr(): Promise<OcrBackend> {
    return (this.ocrBackend ??= new PipelineOcr({ store: this.store, tesseract: new TesseractOcr(this.store), decode: () => this.decode(), threads: this.settings.threads, maxPixels: this.settings.ocrMaxPixels }));
  }

  async upscaler(): Promise<Esrgan> {
    await this.store.require("poprawy obrazu", ["image-esrgan"]);
    return (this.esrganBackend ??= new Esrgan(this.store.path("image-esrgan"), this.settings.threads));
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

  /** Metoda zwraca stan każdej funkcji po kontroli plików zasobów i załadowaniu biblioteki. */
  async describe(): Promise<FeatureState[]> {
    const states: FeatureState[] = [];
    for (const [feature, library] of LIBRARIES) {
      const reason = await this.check(feature, feature).then(() => "", errorText);
      states.push({ feature, library, available: reason === "", reason });
    }
    return states;
  }

  async require(features: readonly string[]): Promise<void> {
    for (const feature of features) await this.check(feature, LABELS[feature] ?? feature);
  }

  async close(): Promise<void> {
    await this.ocrBackend?.close();
    await this.esrganBackend?.close();
    await this.pdfBackend?.close();
  }

  private async check(feature: string, label: string): Promise<void> {
    await this.store.require(label, requiredAssets(this.store, feature, this.settings.ocrLanguages));
    await loadLibrary(feature).catch((error: unknown) => {
      throw unavailable(label, "biblioteka nie ładuje się (" + (error instanceof Error ? error.message : String(error)) + ")");
    });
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

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
