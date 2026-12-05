// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/tools/native/media/backends/pdf-worker.ts
// Responsibility:   Moduł pdf-worker.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { readFile } from "node:fs/promises";
import { parentPort } from "node:worker_threads";
import { libraryFile } from "../../../../components/paths.ts";

type Pdfium = typeof import("@hyzyla/pdfium");
type PdfiumLibrary = Awaited<ReturnType<Pdfium["PDFiumLibrary"]["init"]>>;
type PdfiumDocument = Awaited<ReturnType<PdfiumLibrary["loadDocument"]>>;

/** Żądanie wątku głównego; `id` wraca w odpowiedzi. */
interface PdfCall {
  id: number;
  action: "open" | "text" | "render" | "close";
  document?: number;
  bytes?: Uint8Array;
  page?: number;
  scale?: number;
  maxPixels?: number;
}

interface PdfReply {
  id: number;
  error?: string;
  document?: number;
  pages?: number;
  text?: string;
  width?: number;
  height?: number;
  rgba?: Uint8Array;
}

let library: Promise<PdfiumLibrary> | null = null;
let counter = 0;
const documents = new Map<number, PdfiumDocument>();

function documentOf(call: PdfCall): PdfiumDocument {
  const found = documents.get(call.document ?? 0);
  if (found === undefined) throw new Error("Document is closed");
  return found;
}

async function open(call: PdfCall): Promise<PdfReply> {
  library ??= import("@hyzyla/pdfium").then(async (module) => module.PDFiumLibrary.init({ wasmBinary: await readFile(libraryFile("@hyzyla/pdfium/dist/pdfium.wasm")) }));
  const document = await (await library).loadDocument(call.bytes ?? new Uint8Array(0));
  counter += 1;
  documents.set(counter, document);
  return { id: call.id, document: counter, pages: document.getPageCount() };
}

/** Rasteryzuje stronę w skali ograniczonej liczbą pikseli wyniku. */
async function render(call: PdfCall): Promise<PdfReply> {
  const page = documentOf(call).getPage(call.page ?? 0);
  const size = page.getOriginalSize();
  const wanted = call.scale ?? 1;
  const pixels = size.originalWidth * size.originalHeight * wanted * wanted;
  const limit = call.maxPixels ?? 0;
  const scale = limit > 0 && pixels > limit ? wanted * Math.sqrt(limit / pixels) : wanted;
  const image = await page.render({ scale, render: "bitmap" });
  return { id: call.id, width: image.width, height: image.height, rgba: new Uint8Array(image.data) };
}

async function handle(call: PdfCall): Promise<PdfReply> {
  if (call.action === "open") return open(call);
  if (call.action === "render") return render(call);
  if (call.action === "text") return { id: call.id, text: documentOf(call).getPage(call.page ?? 0).getText().replace(/\r\n/g, "\n").trim() };
  documents.get(call.document ?? 0)?.destroy();
  documents.delete(call.document ?? 0);
  return { id: call.id };
}

parentPort?.on("message", (call: PdfCall) => {
  handle(call).then(
    (reply) => parentPort?.postMessage(reply, reply.rgba !== undefined ? [reply.rgba.buffer as ArrayBuffer] : []),
    (error: unknown) => parentPort?.postMessage({ id: call.id, error: error instanceof Error ? error.message : String(error) }),
  );
});

export type { PdfCall, PdfReply };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
