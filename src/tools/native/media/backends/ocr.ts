// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0

import { dirname } from "node:path";
import { ToolError } from "../../core/index.ts";
import type { AssetStore } from "../assets.ts";
import { unavailable } from "../assets.ts";
import type { OcrBackend, OcrLayout, OcrLine, OcrPage, OcrRequest } from "./types.ts";

type Tesseract = typeof import("tesseract.js");
type TesseractWorker = Awaited<ReturnType<Tesseract["createWorker"]>>;
type TesseractPage = Awaited<ReturnType<TesseractWorker["recognize"]>>["data"];

/** Tryb podziału strony biblioteki dla każdego układu. */
const LAYOUT_MODE: Record<OcrLayout, string> = { auto: "3", column: "4", block: "6", line: "7", word: "8", sparse: "11" };
const WORKER_LIMIT = 2;

function pageLines(page: TesseractPage): OcrLine[] {
  const lines: OcrLine[] = [];
  for (const block of page.blocks ?? []) {
    for (const paragraph of block.paragraphs) {
      for (const line of paragraph.lines) {
        const text = line.text.trim();
        if (text !== "") lines.push({ text, confidence: Math.round(line.confidence), box: [line.bbox.x0, line.bbox.y0, line.bbox.x1, line.bbox.y1] });
      }
    }
  }
  return lines;
}

/** Rozpoznawanie tekstu biblioteką tesseract.js: kod WebAssembly w wątku roboczym procesu. */
class TesseractOcr implements OcrBackend {
  readonly name = "tesseract.js";
  private readonly assets: AssetStore;
  private readonly workers = new Map<string, Promise<TesseractWorker>>();
  private queue: Promise<unknown> = Promise.resolve();

  constructor(assets: AssetStore) {
    this.assets = assets;
  }

  languages(): string[] {
    return this.assets.group("ocr").map((asset) => asset.id.replace(/^ocr-/, "")).filter((language) => language !== "osd");
  }

  recognize(request: OcrRequest): Promise<OcrPage> {
    const task = this.queue.then(() => this.run(request));
    this.queue = task.catch(() => undefined);
    return task;
  }

  async close(): Promise<void> {
    const pending = [...this.workers.values()];
    this.workers.clear();
    for (const worker of pending) await (await worker).terminate();
  }

  private async run(request: OcrRequest): Promise<OcrPage> {
    const worker = await this.worker(request.languages);
    await worker.setParameters({ tessedit_pageseg_mode: LAYOUT_MODE[request.layout] as never });
    const { data } = await worker.recognize(Buffer.from(request.image), {}, { text: true, blocks: true });
    return { text: data.text.trim(), confidence: Math.round(data.confidence), lines: pageLines(data) };
  }

  private async worker(languages: string[]): Promise<TesseractWorker> {
    const known = this.languages();
    const missing = languages.filter((language) => !known.includes(language));
    if (missing.length > 0) throw new ToolError("invalid_argument", "Rozpoznawanie tekstu: brak danych języka " + missing.join(", ") + "; dostępne: " + known.join(", ") + ".");
    const key = languages.join("+");
    let pending = this.workers.get(key);
    if (pending === undefined) {
      if (this.workers.size >= WORKER_LIMIT) await this.close();
      pending = this.start(languages);
      this.workers.set(key, pending);
      pending.catch(() => this.workers.delete(key));
    }
    return pending;
  }

  private async start(languages: string[]): Promise<TesseractWorker> {
    const ids = languages.map((language) => "ocr-" + language);
    await this.assets.require("rozpoznawania tekstu", ids);
    const library: Tesseract = await import("tesseract.js");
    const worker = await library.createWorker(languages, 1, { langPath: dirname(this.assets.path(ids[0] ?? "ocr-pol")), gzip: false, cacheMethod: "none" });
    await worker.setParameters({ debug_file: "/dev/null" });
    // Wątek roboczy biblioteki nie może podtrzymywać procesu po zakończeniu pracy.
    (worker as unknown as { worker?: { unref?: () => void } }).worker?.unref?.();
    return worker;
  }
}

export { TesseractOcr };
