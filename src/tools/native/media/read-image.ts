// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: read-image (sektor narzędzi natywnych mediów Danaco Code).
// Odpowiedzialność: moduł realizuje polecenia opisu obrazu oraz rozpoznania typu i parametrów
//   pliku; odczytuje wymiary i metadane obrazu, przekazuje obraz modelowi sesji w celu opisu oraz
//   składa wynik tekstowy wraz z danymi strukturalnymi i oznaczeniem uszkodzenia pliku.
// Zależności: klasa błędu i typy z sektora rdzenia, moduły `common`, `read-ocr`, `read-media`,
//   `sniff`, `validate`, `settings`, port modelu sesji oraz definicje backendów.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { ToolError } from "../core/index.ts";
import type { ToolContext } from "../core/index.ts";
import type { MediaBackends, MediaProbe } from "./backends/types.ts";
import type { CachedResult } from "./cache.ts";
import { decimal, optionalService } from "./common.ts";
import type { InputFile } from "./common.ts";
import type { SessionModelPort } from "./ports.ts";
import { averageConfidence, ocrFile, openPdf, pagesText } from "./read-ocr.ts";
import { probeText } from "./read-media.ts";
import { SERVICES } from "./settings.ts";
import type { MediaSettings } from "./settings.ts";
import { imageHeader } from "./sniff.ts";
import type { ImageHeader } from "./sniff.ts";
import { fileDamage } from "./validate.ts";

/** Domyślne polecenie opisu obrazu kierowane do modelu sesji przy braku pytania wywołującego. */
const DEFAULT_QUESTION = "Opisz zwięźle zawartość obrazu: co przedstawia, widoczny tekst, istotne szczegóły.";
/** Liczba początkowych bajtów pliku obrazu odczytywanych w celu ustalenia jego nagłówka. */
const HEADER_BYTES = 256 * 1024;

/**
 * Formatuje rozmiar w bajtach jako czytelną wartość w bajtach, kilobajtach albo megabajtach.
 *
 * @param bytes Rozmiar w bajtach.
 * @returns Tekstowy zapis rozmiaru z odpowiednią jednostką.
 */
function sizeText(bytes: number): string {
  if (bytes < 1024) return bytes + " B";
  return bytes < 1024 * 1024 ? decimal(bytes / 1024) + " kB" : decimal(bytes / (1024 * 1024)) + " MB";
}

/**
 * Ustala wymiary i metadane obrazu: odczytuje je z nagłówka pliku, a dla formatów o nieznanym
 * układzie nagłówka korzysta z dekodera.
 *
 * @param backends Zestaw backendów przetwarzania udostępniający dekoder.
 * @param file Opis zweryfikowanego pliku wejściowego.
 * @returns Nagłówek obrazu z wymiarami i polami EXIF.
 */
async function imageFacts(backends: MediaBackends, file: InputFile): Promise<ImageHeader> {
  const head = new Uint8Array(await Bun.file(file.path).slice(0, HEADER_BYTES).arrayBuffer());
  const header = imageHeader(head, file.type.format);
  if (header !== null) return header;
  const probe = await (await backends.decode()).probe(file.path);
  const stream = probe.streams.find((item) => item.kind === "video");
  return { width: stream?.width ?? 0, height: stream?.height ?? 0, exif: {} };
}

/**
 * Składa czytelny opis parametrów obrazu: format, wymiary, rozmiar oraz wybrane pola EXIF.
 *
 * @param file Opis zweryfikowanego pliku wejściowego.
 * @param facts Nagłówek obrazu z wymiarami i polami EXIF.
 * @returns Jednowierszowy opis parametrów obrazu.
 */
function factsText(file: InputFile, facts: ImageHeader): string {
  const exif = Object.entries(facts.exif).map(([name, value]) => name + " " + value);
  return file.type.format + " " + facts.width + "×" + facts.height + ", " + sizeText(file.bytes) + (exif.length > 0 ? ", EXIF: " + exif.join(", ") : "");
}

/**
 * Przekazuje obraz modelowi sesji kanałem Code CLI i zwraca jego opis.
 *
 * @param context Kontekst narzędzia udostępniający port modelu sesji oraz sygnał przerwania.
 * @param file Opis zweryfikowanego pliku wejściowego.
 * @param question Polecenie określające zakres opisu obrazu.
 * @returns Tekst opisu wraz ze znacznikiem, czy model sesji był podłączony i zwrócił opis.
 */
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

/**
 * Buduje wynik polecenia opisu obrazu: parametry pliku, opcjonalnie rozpoznany tekst oraz
 * opcjonalnie opis modelu sesji.
 *
 * @param context Kontekst narzędzia udostępniający port modelu sesji oraz zgłaszanie postępu.
 * @param backends Zestaw backendów przetwarzania.
 * @param file Opis zweryfikowanego pliku wejściowego.
 * @param input Parametry polecenia określające zakres rozpoznawania tekstu oraz opisu.
 * @param settings Konfiguracja narzędzi mediów.
 * @returns Wynik polecenia wraz z tekstem, danymi strukturalnymi oraz znacznikiem kompletności.
 * @throws ToolError, gdy plik nie jest obrazem.
 */
async function imageResult(context: ToolContext, backends: MediaBackends, file: InputFile, input: Record<string, unknown>, settings: MediaSettings): Promise<CachedResult> {
  if (file.type.kind !== "image") throw new ToolError("unsupported_type", "Plik " + file.path + " nie jest obrazem.", "Typ pliku podaje polecenie info.");
  const facts = await imageFacts(backends, file);
  const lines = [factsText(file, facts)];
  const data: Record<string, unknown> = { format: file.type.format, width: facts.width, height: facts.height, bytes: file.bytes, exif: facts.exif };
  let complete = true;
  if (input["ocr"] !== false) {
    const { pages } = await ocrFile(context, backends, file, { languages: settings.ocrLanguages, layout: "auto", pages: null, dpi: settings.pdfDpi, minConfidence: 0, textLayer: false }, settings);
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

/**
 * Ustala parametry dokumentu PDF: liczbę stron oraz obecność warstwy tekstowej pierwszej strony.
 *
 * @param backends Zestaw backendów przetwarzania udostępniający odczyt dokumentu PDF.
 * @param file Opis zweryfikowanego pliku wejściowego.
 * @returns Jednowierszowy opis parametrów dokumentu PDF.
 */
async function pdfFacts(backends: MediaBackends, file: InputFile): Promise<string> {
  const document = await openPdf(backends, file);
  try {
    const layer = document.pages > 0 && (await document.text(0)).length > 0;
    return "strony: " + document.pages + ", warstwa tekstowa pierwszej strony: " + (layer ? "jest" : "brak");
  } finally {
    document.close();
  }
}

/**
 * Wykrywa uszkodzenie widoczne w parametrach strumieni: brak strumieni dźwięku i obrazu albo
 * strumień obrazu pozbawiony wymiarów.
 *
 * @param probe Opis strumieni pliku multimedialnego.
 * @returns Opis uszkodzenia albo pusty tekst, gdy uszkodzenia nie wykryto.
 */
function probeDamage(probe: MediaProbe): string {
  if (probe.streams.length === 0) return "plik nie zawiera strumieni dźwięku ani obrazu";
  return probe.streams.some((stream) => stream.kind === "video" && ((stream.width ?? 0) === 0 || (stream.height ?? 0) === 0)) ? "strumień obrazu bez wymiarów" : "";
}

/**
 * Ustala parametry właściwe dla typu pliku oraz uszkodzenie wykryte przy ich odczycie, uzupełniając
 * przekazaną mapę danych strukturalnych.
 *
 * @param backends Zestaw backendów przetwarzania.
 * @param file Opis zweryfikowanego pliku wejściowego.
 * @param data Mapa danych strukturalnych uzupełniana o parametry właściwe dla typu pliku.
 * @returns Opis parametrów pliku wraz z opisem uszkodzenia albo pustym tekstem.
 */
async function typeFacts(backends: MediaBackends, file: InputFile, data: Record<string, unknown>): Promise<{ facts: string; damage: string }> {
  if (file.type.kind === "image") {
    const header = await imageFacts(backends, file);
    Object.assign(data, { width: header.width, height: header.height, exif: header.exif });
    return { facts: factsText(file, header), damage: header.width === 0 || header.height === 0 ? "obraz bez wymiarów" : "" };
  }
  if (file.type.kind === "pdf") return { facts: await pdfFacts(backends, file), damage: "" };
  if (file.type.kind !== "audio" && file.type.kind !== "video") return { facts: "", damage: "" };
  const probe = await (await backends.decode()).probe(file.path);
  data["probe"] = probe;
  return { facts: probeText(probe), damage: probeDamage(probe) };
}

/**
 * Buduje wynik polecenia rozpoznania typu pliku: typ ustalony na podstawie treści, parametry
 * właściwe dla typu oraz oznaczenie uszkodzenia.
 *
 * @param backends Zestaw backendów przetwarzania.
 * @param file Opis zweryfikowanego pliku wejściowego.
 * @returns Wynik polecenia wraz z tekstem, danymi strukturalnymi oraz znacznikiem kompletności.
 */
async function infoResult(backends: MediaBackends, file: InputFile): Promise<CachedResult> {
  const kinds: Record<string, string> = { image: "obraz", pdf: "dokument PDF", audio: "dźwięk", video: "wideo", text: "tekst", unknown: "typ nierozpoznany" };
  const head = (kinds[file.type.kind] ?? "") + (file.type.format !== "" && file.type.kind !== "pdf" ? " " + file.type.format : "") + " (" + file.type.mime + "), " + sizeText(file.bytes);
  const data: Record<string, unknown> = { kind: file.type.kind, format: file.type.format, mime: file.type.mime, bytes: file.bytes };
  let damage = await fileDamage(file.path, file.bytes, file.type);
  const found = await typeFacts(backends, file, data).catch((error: unknown) => {
    if (!(error instanceof ToolError) || error.code !== "decode_failed") throw error;
    return { facts: "", damage: error.message };
  });
  if (damage === "") damage = found.damage;
  data["damaged"] = damage !== "";
  if (damage !== "") data["damage"] = damage;
  const lines = [head, found.facts, damage !== "" ? "Uszkodzenie: " + damage : ""].filter((line) => line !== "");
  return { text: lines.join("\n"), data, artifacts: [], complete: damage === "" };
}

export { DEFAULT_QUESTION, imageResult, infoResult, sizeText };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
