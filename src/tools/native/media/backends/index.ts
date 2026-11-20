// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0

import { createRequire } from "node:module";
import { errorText, ToolError } from "../../core/index.ts";
import { AssetStore, unavailable } from "../assets.ts";
import type { MediaSettings } from "../settings.ts";
import { LibavDecode } from "./decode.ts";
import { TesseractOcr } from "./ocr.ts";
import { PdfiumPdf } from "./pdf.ts";
import { loadNativeModule, requireNativeModule } from "./native-module.ts";
import { SherpaSpeech, SherpaVoice } from "./speech.ts";
import type { DecodeBackend, MediaBackends, OcrBackend, PdfBackend, SpeechBackend, VoiceBackend } from "./types.ts";

interface FeatureState {
  feature: string;
  library: string;
  available: boolean;
  reason: string;
}

const LIBRARIES: ReadonlyArray<readonly [string, string]> = [["ocr", "tesseract.js"], ["pdf", "@hyzyla/pdfium"], ["decode", "node-av-lgpl"], ["speech", "sherpa-onnx-node"], ["voice", "sherpa-onnx-node"]];
/** Nazwa funkcji w komunikacie błędu polecenia. */
const LABELS: Record<string, string> = { ocr: "rozpoznawania tekstu", pdf: "odczytu PDF", decode: "dekodowania", speech: "rozpoznawania mowy", voice: "syntezy mowy" };

/** Zasoby wymagane przez funkcję; pusta lista oznacza funkcję bez plików modeli. */
function requiredAssets(store: AssetStore, feature: string, languages: readonly string[]): string[] {
  if (feature === "ocr") return languages.map((language) => "ocr-" + language);
  if (feature === "speech") return store.group("speech").map((asset) => asset.id);
  if (feature === "voice") return store.group("voice").map((asset) => asset.id);
  return [];
}

/** Ładuje bibliotekę funkcji do procesu; błąd ładowania wyłącza funkcję. */
async function loadLibrary(feature: string): Promise<void> {
  const label = LABELS[feature] ?? feature;
  if (feature === "ocr") await loadNativeModule("tesseract.js", label, () => import("tesseract.js"));
  else if (feature === "pdf") await loadNativeModule("@hyzyla/pdfium", label, () => import("@hyzyla/pdfium"));
  else if (feature === "decode") await loadNativeModule("node-av-lgpl", label, () => import("node-av-lgpl/lib"));
  else requireNativeModule("sherpa-onnx-node", label, () => createRequire(import.meta.url)("sherpa-onnx-node"));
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

  /** Stan każdej funkcji po kontroli plików zasobów i załadowaniu biblioteki. */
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
    await this.pdfBackend?.close();
  }

  private async check(feature: string, label: string): Promise<void> {
    await this.store.require(label, requiredAssets(this.store, feature, this.settings.ocrLanguages));
    await loadLibrary(feature).catch((error: unknown) => {
      if (error instanceof ToolError) throw error;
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
