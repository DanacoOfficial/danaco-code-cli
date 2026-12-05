// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/tools/native/media/backends/pdf.ts
// Responsibility:   Moduł pdf.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { join } from "node:path";
import { Worker } from "node:worker_threads";
import { ToolError } from "../../core/index.ts";
import type { PdfCall, PdfReply } from "./pdf-worker.ts";
import type { Bitmap, PdfBackend, PdfDocument } from "./types.ts";

/** Stała wskazuje położenie pliku wątku roboczego względem korzenia pakietu wykonywalnego, ustalonego przez polecenie budowy. */
const COMPILED_WORKER = "src/tools/native/media/backends/pdf-worker.js";

/**
 * Wyznacza położenie pliku wątku roboczego odczytu PDF. Ze źródeł jest to plik obok modułu; w
 * skompilowanym pliku wykonywalnym jest to wątek osadzony przez polecenie budowy w korzeniu
 * wirtualnego systemu plików pakietu.
 *
 * @returns Adres albo ścieżka pliku wątku roboczego.
 */
function workerLocation(): URL | string {
  const compiled = /\$bunfs|~BUN/.test(import.meta.url);
  return compiled ? join(import.meta.dir, COMPILED_WORKER) : new URL("./pdf-worker.ts", import.meta.url);
}

interface Pending {
  resolve: (reply: PdfReply) => void;
  reject: (error: Error) => void;
}

/** Lista przypisuje komunikatom biblioteki zgłaszanym przy otwieraniu dokumentu ich opis dla Operatora. */
const OPEN_ERRORS: ReadonlyArray<readonly [string, string]> = [
  ["Password", "dokument jest chroniony hasłem"],
  ["security", "dokument używa nieobsługiwanego zabezpieczenia"],
  ["empty", "plik nie zawiera danych"],
  ["not in PDF format", "plik nie ma budowy PDF albo jest uszkodzony"],
];

function openFailure(source: string, message: string): ToolError {
  const known = OPEN_ERRORS.find(([part]) => message.includes(part));
  return new ToolError("decode_failed", "Nie udało się otworzyć dokumentu PDF" + (source !== "" ? " " + source : "") + ": " + (known?.[1] ?? "plik uszkodzony (" + message + ")") + ".", "Stan pliku podaje polecenie info.");
}

/** Klasa odczytuje i rasteryzuje dokumenty PDF biblioteką PDFium (WebAssembly) w wątku roboczym procesu. */
class PdfiumPdf implements PdfBackend {
  readonly name = "@hyzyla/pdfium";
  private thread: Worker | null = null;
  private readonly pending = new Map<number, Pending>();
  private counter = 0;

  async open(bytes: Uint8Array, source = ""): Promise<PdfDocument> {
    const whole = bytes.byteOffset === 0 && bytes.byteLength === bytes.buffer.byteLength && bytes.buffer instanceof ArrayBuffer;
    const opened = await this.call({ action: "open", bytes }, whole ? [bytes.buffer as ArrayBuffer] : []).catch((error: unknown) => {
      throw openFailure(source, error instanceof Error ? error.message : String(error));
    });
    const document = opened.document ?? 0;
    return {
      pages: opened.pages ?? 0,
      text: async (page) => (await this.call({ action: "text", document, page })).text ?? "",
      render: async (page, scale, maxPixels = 0): Promise<Bitmap> => {
        const reply = await this.call({ action: "render", document, page, scale, maxPixels });
        return { width: reply.width ?? 0, height: reply.height ?? 0, rgba: reply.rgba ?? new Uint8Array(0) };
      },
      close: () => void this.call({ action: "close", document }).catch(() => undefined),
    };
  }

  /** Kończy wątek roboczy; następne wywołanie tworzy nowy. */
  async close(): Promise<void> {
    const thread = this.thread;
    this.drop(new Error("Wątek odczytu PDF został zamknięty."));
    await thread?.terminate();
  }

  private call(call: Omit<PdfCall, "id">, transfer: ArrayBuffer[] = []): Promise<PdfReply> {
    this.counter += 1;
    const id = this.counter;
    const thread = this.start();
    return new Promise<PdfReply>((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      thread.postMessage({ ...call, id }, transfer);
    });
  }

  private start(): Worker {
    if (this.thread !== null) return this.thread;
    const thread = new Worker(workerLocation());
    thread.on("message", (reply: PdfReply) => this.settle(reply));
    thread.on("error", (error: unknown) => this.fail(thread, error instanceof Error ? error : new Error(String(error))));
    thread.on("exit", () => this.fail(thread, new Error("Wątek odczytu PDF zakończył pracę.")));
    // Wątek roboczy nie może podtrzymywać procesu po zakończeniu pracy.
    thread.unref();
    this.thread = thread;
    return thread;
  }

  private settle(reply: PdfReply): void {
    const pending = this.pending.get(reply.id);
    this.pending.delete(reply.id);
    if (reply.error !== undefined) pending?.reject(new Error(reply.error));
    else pending?.resolve(reply);
  }

  /** Błąd wątku odrzuca oczekujące wywołania; wątek powstaje ponownie przy następnym. */
  private fail(thread: Worker, error: Error): void {
    if (this.thread === thread) this.drop(error);
  }

  private drop(error: Error): void {
    this.thread = null;
    for (const pending of this.pending.values()) pending.reject(error);
    this.pending.clear();
  }
}

export { PdfiumPdf };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
