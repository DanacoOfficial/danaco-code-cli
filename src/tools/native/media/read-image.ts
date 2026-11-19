// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0

import { ToolError } from "../core/index.ts";
import type { ToolContext } from "../core/index.ts";
import type { MediaBackends } from "./backends/types.ts";
import type { CachedResult } from "./cache.ts";
import { decimal, optionalService } from "./common.ts";
import type { InputFile } from "./common.ts";
import type { SessionModelPort } from "./ports.ts";
import { averageConfidence, ocrFile, pagesText } from "./read-ocr.ts";
import { probeText } from "./read-media.ts";
import { SERVICES } from "./settings.ts";
import type { MediaSettings } from "./settings.ts";
import { imageHeader } from "./sniff.ts";
import type { ImageHeader } from "./sniff.ts";

const DEFAULT_QUESTION = "Opisz zwięźle zawartość obrazu: co przedstawia, widoczny tekst, istotne szczegóły.";
const HEADER_BYTES = 256 * 1024;

function sizeText(bytes: number): string {
  if (bytes < 1024) return bytes + " B";
  return bytes < 1024 * 1024 ? decimal(bytes / 1024) + " kB" : decimal(bytes / (1024 * 1024)) + " MB";
}

/** Wymiary i metadane obrazu: z nagłówka pliku, a dla pozostałych formatów z dekodera. */
async function imageFacts(backends: MediaBackends, file: InputFile): Promise<ImageHeader> {
  const head = new Uint8Array(await Bun.file(file.path).slice(0, HEADER_BYTES).arrayBuffer());
  const header = imageHeader(head, file.type.format);
  if (header !== null) return header;
  const probe = await (await backends.decode()).probe(file.path);
  const stream = probe.streams.find((item) => item.kind === "video");
  return { width: stream?.width ?? 0, height: stream?.height ?? 0, exif: {} };
}

function factsText(file: InputFile, facts: ImageHeader): string {
  const exif = Object.entries(facts.exif).map(([name, value]) => name + " " + value);
  return file.type.format + " " + facts.width + "×" + facts.height + ", " + sizeText(file.bytes) + (exif.length > 0 ? ", EXIF: " + exif.join(", ") : "");
}

/** Przekazuje obraz modelowi sesji własnym kanałem Code CLI; bez opisu `connected` ma wartość `false`. */
async function describeImage(context: ToolContext, file: InputFile, question: string): Promise<{ text: string; connected: boolean }> {
  const model = optionalService<SessionModelPort>(context, SERVICES.model);
  if (model === null) return { text: "kanał modelu sesji nie jest podłączony", connected: false };
  try {
    const reply = await model.describe({ kind: "image", path: file.path, mime: file.type.mime, question }, context.signal);
    return { text: reply.text.trim(), connected: true };
  } catch (error) {
    return { text: "model sesji nie zwrócił opisu: " + (error instanceof Error ? error.message : String(error)), connected: false };
  }
}

/** Wynik polecenia `image`: parametry pliku, tekst z obrazu i opis modelu sesji. */
async function imageResult(context: ToolContext, backends: MediaBackends, file: InputFile, input: Record<string, unknown>, settings: MediaSettings): Promise<CachedResult> {
  if (file.type.kind !== "image") throw new ToolError("unsupported_type", "Plik " + file.path + " nie jest obrazem.", "Typ pliku podaje polecenie info.");
  const facts = await imageFacts(backends, file);
  const lines = [factsText(file, facts)];
  const data: Record<string, unknown> = { format: file.type.format, width: facts.width, height: facts.height, bytes: file.bytes, exif: facts.exif };
  let complete = true;
  if (input["ocr"] !== false) {
    const pages = await ocrFile(context, backends, file, { languages: settings.ocrLanguages, layout: "auto", pages: null, dpi: settings.pdfDpi, minConfidence: 0, textLayer: false }, settings);
    const text = pagesText(pages);
    data["text"] = text;
    lines.push(text === "" ? "Tekst: brak" : "Tekst (pewność " + averageConfidence(pages) + "%): " + text);
  }
  if (input["describe"] !== false) {
    const description = await describeImage(context, file, typeof input["question"] === "string" ? input["question"] : DEFAULT_QUESTION);
    data["described"] = description.connected;
    complete = description.connected;
    lines.push("Opis: " + description.text);
  }
  return { text: lines.join("\n"), data, artifacts: [], complete };
}

async function pdfFacts(backends: MediaBackends, file: InputFile): Promise<string> {
  const document = await (await backends.pdf()).open(new Uint8Array(await Bun.file(file.path).arrayBuffer()));
  try {
    const layer = document.pages > 0 && document.text(0).length > 0;
    return "strony: " + document.pages + ", warstwa tekstowa pierwszej strony: " + (layer ? "jest" : "brak");
  } finally {
    document.close();
  }
}

/** Wynik polecenia `info`: typ rozpoznany po treści i parametry właściwe dla typu. */
async function infoResult(backends: MediaBackends, file: InputFile): Promise<CachedResult> {
  const kinds: Record<string, string> = { image: "obraz", pdf: "dokument PDF", audio: "dźwięk", video: "wideo", text: "tekst", unknown: "typ nierozpoznany" };
  const head = (kinds[file.type.kind] ?? "") + (file.type.format !== "" && file.type.kind !== "pdf" ? " " + file.type.format : "") + " (" + file.type.mime + "), " + sizeText(file.bytes);
  const data: Record<string, unknown> = { kind: file.type.kind, format: file.type.format, mime: file.type.mime, bytes: file.bytes };
  let facts = "";
  if (file.type.kind === "image") {
    const header = await imageFacts(backends, file);
    Object.assign(data, { width: header.width, height: header.height, exif: header.exif });
    facts = factsText(file, header);
  } else if (file.type.kind === "pdf") facts = await pdfFacts(backends, file);
  else if (file.type.kind === "audio" || file.type.kind === "video") {
    const probe = await (await backends.decode()).probe(file.path);
    data["probe"] = probe;
    facts = probeText(probe);
  }
  return { text: head + (facts !== "" ? "\n" + facts : ""), data, artifacts: [] };
}

export { DEFAULT_QUESTION, imageResult, infoResult, sizeText };
