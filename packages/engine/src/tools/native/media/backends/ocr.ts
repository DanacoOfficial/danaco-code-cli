// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/tools/native/media/backends/ocr.ts
// Responsibility:   Moduł ocr.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { dirname } from "node:path";
import { importLibraryModule, libraryFile } from "../../../../components/paths.ts";
import { ToolError } from "../../core/index.ts";
import type { AssetStore } from "../assets.ts";
import type { OcrBackend, OcrLayout, OcrLine, OcrPage, OcrRequest } from "./types.ts";

type Tesseract = typeof import("tesseract.js");
type TesseractWorker = Awaited<ReturnType<Tesseract["createWorker"]>>;
type TesseractPage = Awaited<ReturnType<TesseractWorker["recognize"]>>["data"];

/** Tabela przypisuje każdemu układowi tryb podziału strony biblioteki. */
const LAYOUT_MODE: Record<OcrLayout, string> = { auto: "3", column: "4", block: "6", line: "7", word: "8", sparse: "11" };
const WORKER_LIMIT = 2;

/** Interfejs opisuje wątek roboczy biblioteki z obietnicą odrzucaną przy jego awarii. */
interface Slot {
  worker: TesseractWorker;
  failure: Promise<never>;
}

interface Thread {
  on(event: "error" | "exit", listener: (detail: unknown) => void): void;
  unref?(): void;
}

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

function firstLine(error: unknown): string {
  const text = error instanceof Error ? error.message : String(error);
  return (text.replace(/^Error:\s*/, "").split("\n")[0] ?? "").trim().replace(/\.$/, "");
}

function rejected(request: OcrRequest, error: unknown): ToolError {
  if (error instanceof ToolError) return error;
  const source = request.source !== undefined ? " " + request.source : "";
  return new ToolError("decode_failed", "Nie udało się odczytać obrazu" + source + ": biblioteka rozpoznawania tekstu odrzuciła dane (" + firstLine(error) + ").", "Plik jest uszkodzony albo ma format inny niż wskazuje sygnatura.");
}

function stoppedError(): ToolError {
  return new ToolError("ocr_stopped", "Rozpoznawanie tekstu zatrzymane przed końcem.");
}

function timeoutError(limitMs: number): ToolError {
  return new ToolError("ocr_timeout", "Rozpoznawanie tekstu przekroczyło limit " + Math.round(limitMs / 1000) + " s.", "Limit ustawia Operator zmienną DANACO_CODE_CLI_TOOLS_MEDIA_OCR_PAGE_TIMEOUT_S.");
}

/** Przerwanie zadania limitem czasu albo sygnałem zatrzymania; `clear` zwalnia zegar i nasłuch. */
function interruption(request: OcrRequest): { promise: Promise<never>; clear: () => void } {
  let clear = (): void => undefined;
  const promise = new Promise<never>((_resolve, reject) => {
    const stop = (): void => reject(stoppedError());
    const limit = request.timeoutMs ?? 0;
    const timer = limit > 0 ? setTimeout(() => reject(timeoutError(limit)), limit) : null;
    request.signal?.addEventListener("abort", stop, { once: true });
    clear = () => {
      if (timer !== null) clearTimeout(timer);
      request.signal?.removeEventListener("abort", stop);
    };
  });
  promise.catch(() => undefined);
  return { promise, clear };
}

/** Klasa rozpoznaje tekst biblioteką tesseract.js, której kod WebAssembly działa w wątku roboczym procesu. */
class TesseractOcr implements OcrBackend {
  readonly name = "tesseract.js";
  private readonly assets: AssetStore;
  private readonly workers = new Map<string, Promise<Slot>>();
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
    for (const slot of pending) await slot.then((found) => found.worker.terminate(), () => undefined);
  }

  /** Wykonuje zadanie; po każdym błędzie wątek roboczy jest kończony i powstaje ponownie przy następnym zadaniu. */
  private async run(request: OcrRequest): Promise<OcrPage> {
    if (request.signal?.aborted === true) throw stoppedError();
    const key = request.languages.join("+");
    const slot = await this.slot(request.languages);
    const guard = interruption(request);
    try {
      return await Promise.race([this.job(slot.worker, request), slot.failure, guard.promise]);
    } catch (error) {
      await this.discard(key);
      throw rejected(request, error);
    } finally {
      guard.clear();
    }
  }

  private async job(worker: TesseractWorker, request: OcrRequest): Promise<OcrPage> {
    await worker.setParameters({ tessedit_pageseg_mode: LAYOUT_MODE[request.layout] as never });
    const { data } = await worker.recognize(Buffer.from(request.image), {}, { text: true, blocks: true });
    return { text: data.text.trim(), confidence: Math.round(data.confidence), lines: pageLines(data) };
  }

  private async discard(key: string): Promise<void> {
    const slot = this.workers.get(key);
    this.workers.delete(key);
    await slot?.then((found) => found.worker.terminate(), () => undefined);
  }

  private async slot(languages: string[]): Promise<Slot> {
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

  private async start(languages: string[]): Promise<Slot> {
    const ids = languages.map((language) => "ocr-" + language);
    await this.assets.require("rozpoznawania tekstu", ids);
    const loaded = await importLibraryModule<Tesseract & { default?: Tesseract }>("tesseract.js/src/index.js");
    const library: Tesseract = loaded.default ?? loaded;
    // Bez `errorHandler` biblioteka rzuca wyjątek w obsłudze komunikatu wątku, poza obietnicą zadania.
    const worker = await library.createWorker(languages, 1, { workerPath: libraryFile("tesseract.js/src/worker-script/node/index.js"), langPath: dirname(this.assets.path(ids[0] ?? "ocr-pol")), gzip: false, cacheMethod: "none", errorHandler: () => undefined });
    const thread = (worker as unknown as { worker?: Thread }).worker;
    const failure = new Promise<never>((_resolve, reject) => {
      thread?.on("error", (detail) => reject(new ToolError("ocr_failed", "Wątek rozpoznawania tekstu zakończył pracę błędem: " + firstLine(detail) + ".")));
      thread?.on("exit", () => reject(new ToolError("ocr_failed", "Wątek rozpoznawania tekstu zakończył pracę przed wynikiem.")));
    });
    failure.catch(() => undefined);
    await worker.setParameters({ debug_file: "/dev/null" });
    // Wątek roboczy biblioteki nie może podtrzymywać procesu po zakończeniu pracy.
    thread?.unref?.();
    return { worker, failure };
  }
}

export { TesseractOcr };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
