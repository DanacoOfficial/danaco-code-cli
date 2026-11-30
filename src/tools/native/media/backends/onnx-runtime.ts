// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: backends/onnx-runtime (sektor narzędzi natywnych mediów Danaco Code).
// Odpowiedzialność: moduł ładuje bibliotekę ONNX Runtime z katalogu komponentów, tworzy sesje modeli na procesorze
//   i odczytuje metadane zapisane w pliku modelu, na przykład słownik znaków modelu rozpoznawania tekstu.
//   Wszystkie modele rozpoznawania tekstu i poprawy obrazu korzystają z tej samej biblioteki.
// Zależności: moduł `components/paths` oraz moduł `node:fs/promises`.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { open } from "node:fs/promises";
import { requireLibrary } from "../../../../components/paths.ts";

/** Interfejs opisuje tensor biblioteki ONNX Runtime: dane liczbowe i wymiary. */
interface OnnxTensor {
  readonly data: Float32Array | Int32Array | BigInt64Array;
  readonly dims: readonly number[];
}

/** Interfejs opisuje sesję modelu: nazwy wejść i wyjść oraz uruchomienie obliczeń. */
interface OnnxSession {
  readonly inputNames: readonly string[];
  readonly outputNames: readonly string[];
  run(feeds: Record<string, OnnxTensor>): Promise<Record<string, OnnxTensor>>;
  release?(): Promise<void>;
}

/** Interfejs opisuje zakres biblioteki ONNX Runtime używany przez program. */
interface OnnxModule {
  InferenceSession: { create(path: string, options?: Record<string, unknown>): Promise<OnnxSession> };
  Tensor: new (type: "float32", data: Float32Array, dims: readonly number[]) => OnnxTensor;
}

let loaded: OnnxModule | null = null;

/**
 * Ładuje bibliotekę ONNX Runtime do procesu przy pierwszym użyciu.
 *
 * @returns Moduł biblioteki.
 */
function onnxModule(): OnnxModule {
  loaded ??= requireLibrary<OnnxModule>("onnxruntime-node");
  return loaded;
}

/**
 * Tworzy sesję modelu na procesorze.
 *
 * @param path Bezwzględna ścieżka pliku modelu ONNX.
 * @param threads Liczba wątków obliczeń.
 * @returns Sesja modelu.
 */
async function createOnnxSession(path: string, threads: number): Promise<OnnxSession> {
  return onnxModule().InferenceSession.create(path, { executionProviders: ["cpu"], graphOptimizationLevel: "all", intraOpNumThreads: threads, interOpNumThreads: 1, logSeverityLevel: 4 });
}

/**
 * Tworzy tensor liczb zmiennoprzecinkowych.
 *
 * @param data Dane tensora w kolejności wierszy.
 * @param dims Wymiary tensora.
 * @returns Tensor gotowy do podania jako wejście modelu.
 */
function floatTensor(data: Float32Array, dims: readonly number[]): OnnxTensor {
  return new (onnxModule().Tensor)("float32", data, dims);
}

function readVarint(bytes: Uint8Array, start: number): { value: number; next: number } {
  let value = 0;
  let shift = 0;
  let position = start;
  for (;;) {
    const byte = bytes[position++] ?? 0;
    value += (byte & 0x7f) * 2 ** shift;
    if ((byte & 0x80) === 0) return { value, next: position };
    shift += 7;
    if (shift > 63) throw new Error("niepoprawna liczba w nagłówku modelu");
  }
}

function parseEntry(bytes: Uint8Array): [string, string] {
  let key = "";
  let value = "";
  let position = 0;
  while (position < bytes.length) {
    const tag = readVarint(bytes, position);
    const length = readVarint(bytes, tag.next);
    const text = new TextDecoder().decode(bytes.subarray(length.next, length.next + length.value));
    if (tag.value === 0x0a) key = text;
    else if (tag.value === 0x12) value = text;
    position = length.next + length.value;
  }
  return [key, value];
}

/**
 * Odczytuje metadane zapisane w pliku modelu ONNX, czyli pola `metadata_props` głównego komunikatu pliku.
 * Funkcja przegląda wyłącznie nagłówki pól najwyższego poziomu i pomija treść grafu, więc nie wczytuje wag modelu.
 *
 * @param path Bezwzględna ścieżka pliku modelu ONNX.
 * @returns Mapa nazw metadanych na ich wartości.
 */
async function readOnnxMetadata(path: string): Promise<Map<string, string>> {
  const handle = await open(path, "r");
  const result = new Map<string, string>();
  try {
    const size = (await handle.stat()).size;
    let offset = 0;
    const head = new Uint8Array(24);
    while (offset < size) {
      const { bytesRead } = await handle.read(head, 0, head.length, offset);
      if (bytesRead === 0) break;
      const tag = readVarint(head, 0);
      const wire = tag.value & 7;
      const field = Math.floor(tag.value / 8);
      if (wire === 0) {
        offset += readVarint(head, tag.next).next;
      } else if (wire === 2) {
        const length = readVarint(head, tag.next);
        const start = offset + length.next;
        if (field === 14) {
          const body = new Uint8Array(length.value);
          await handle.read(body, 0, length.value, start);
          const [key, value] = parseEntry(body);
          result.set(key, value);
        }
        offset = start + length.value;
      } else if (wire === 1) {
        offset += tag.next + 8;
      } else if (wire === 5) {
        offset += tag.next + 4;
      } else {
        throw new Error("nieobsługiwany rodzaj pola w nagłówku modelu");
      }
    }
  } finally {
    await handle.close();
  }
  return result;
}

export { createOnnxSession, floatTensor, onnxModule, readOnnxMetadata };
export type { OnnxModule, OnnxSession, OnnxTensor };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
