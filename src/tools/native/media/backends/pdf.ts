// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0

import type { Bitmap, PdfBackend, PdfDocument } from "./types.ts";

type Pdfium = typeof import("@hyzyla/pdfium");
type PdfiumLibrary = Awaited<ReturnType<Pdfium["PDFiumLibrary"]["init"]>>;

/** Odczyt i rasteryzacja PDF biblioteką PDFium w postaci WebAssembly ładowanej do procesu. */
class PdfiumPdf implements PdfBackend {
  readonly name = "@hyzyla/pdfium";
  private library: Promise<PdfiumLibrary> | null = null;

  async open(bytes: Uint8Array): Promise<PdfDocument> {
    this.library ??= import("@hyzyla/pdfium").then((module) => module.PDFiumLibrary.init());
    const document = await (await this.library).loadDocument(bytes);
    return {
      pages: document.getPageCount(),
      text: (page) => document.getPage(page).getText().replace(/\r\n/g, "\n").trim(),
      render: async (page, scale): Promise<Bitmap> => {
        const image = await document.getPage(page).render({ scale, render: "bitmap" });
        return { width: image.width, height: image.height, rgba: image.data };
      },
      close: () => document.destroy(),
    };
  }
}

export { PdfiumPdf };
