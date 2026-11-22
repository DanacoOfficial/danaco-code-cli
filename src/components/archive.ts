// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł: components/archive.
// Odpowiedzialność: zapisuje i odczytuje archiwa paczek komponentów w formacie tar skompresowanym algorytmem gzip.
//   Zapis służy skryptowi wydania, który buduje paczki. Odczyt jest strumieniowy: każdy plik trafia do katalogu
//   tymczasowego, a jego rozmiar i suma SHA-256 są porównywane z manifestem jeszcze w trakcie zapisu, więc
//   archiwum o zawartości innej niż w manifeście nie zostawia na dysku żadnego pliku poza katalogiem tymczasowym.
// Zależności: components/manifest oraz moduły node:crypto, node:fs, node:fs/promises, node:path i node:zlib.
// Autor: Danaco Official — Danaco Agent.
// Licencja: licencja własnościowa Danaco.

import { createHash } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import { chmod, mkdir, open, stat } from "node:fs/promises";
import { dirname, join } from "node:path";
import { createGunzip, createGzip } from "node:zlib";
import type { ComponentFile } from "./manifest.ts";
import { isSafeComponentPath } from "./manifest.ts";

/** Interfejs opisuje plik dodawany do archiwum: ścieżkę w archiwum i ścieżkę pliku źródłowego na dysku. */
interface ArchiveEntry {
  readonly path: string;
  readonly source: string;
}

/** Interfejs opisuje wynik zapisu archiwum: rozmiar i sumę SHA-256 pliku archiwum. */
interface ArchiveSummary {
  readonly size: number;
  readonly sha256: string;
}

/** Klasa zgłasza archiwum, którego zawartość nie zgadza się z manifestem albo które jest uszkodzone. */
class ArchiveError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "ArchiveError";
  }
}

/** Stała określa rozmiar bloku formatu tar w bajtach. */
const BLOCK = 512;

/** Stała określa największy rozmiar kawałka danych czytanego jednorazowo z archiwum w bajtach. */
const PIECE = 1024 * 1024;

function octal(value: number, length: number): string {
  return `${value.toString(8).padStart(length - 1, "0")}\0`;
}

function field(target: Buffer, offset: number, text: string, length: number): void {
  target.write(text, offset, Math.min(Buffer.byteLength(text), length), "utf8");
}

function header(name: string, size: number, mode: number, type: string): Buffer {
  const block = Buffer.alloc(BLOCK);
  field(block, 0, name, 100);
  field(block, 100, octal(mode, 8), 8);
  field(block, 108, octal(0, 8), 8);
  field(block, 116, octal(0, 8), 8);
  field(block, 124, octal(size, 12), 12);
  field(block, 136, octal(0, 12), 12);
  block.fill(0x20, 148, 156);
  field(block, 156, type, 1);
  field(block, 257, "ustar\0", 6);
  field(block, 263, "00", 2);
  let sum = 0;
  for (const byte of block) sum += byte;
  field(block, 148, `${sum.toString(8).padStart(6, "0")}\0 `, 8);
  return block;
}

function paxRecord(key: string, value: string): Buffer {
  const body = ` ${key}=${value}\n`;
  let length = Buffer.byteLength(body) + 1;
  while (String(length).length + Buffer.byteLength(body) !== length) length = String(length).length + Buffer.byteLength(body);
  return Buffer.from(`${length}${body}`);
}

/**
 * Zapisuje archiwum tar skompresowane algorytmem gzip. Kolejność plików jest zachowana, a metadane są stałe,
 * więc to samo wejście daje to samo archiwum.
 *
 * @param destination Ścieżka tworzonego archiwum.
 * @param entries Pliki dodawane do archiwum.
 * @returns Rozmiar i suma SHA-256 zapisanego archiwum.
 */
async function writeArchive(destination: string, entries: readonly ArchiveEntry[]): Promise<ArchiveSummary> {
  await mkdir(dirname(destination), { recursive: true });
  const gzip = createGzip({ level: 6 });
  const output = createWriteStream(destination);
  const finished = new Promise<void>((resolve, reject) => {
    output.on("finish", resolve);
    output.on("error", reject);
    gzip.on("error", reject);
  });
  gzip.pipe(output);
  const push = async (chunk: Buffer | Uint8Array): Promise<void> => {
    if (!gzip.write(chunk)) await new Promise<void>((resolve) => gzip.once("drain", resolve));
  };
  for (const entry of entries) {
    const info = await stat(entry.source);
    const mode = (info.mode & 0o111) !== 0 ? 0o755 : 0o644;
    const long = Buffer.byteLength(entry.path) > 100;
    if (long) {
      const record = paxRecord("path", entry.path);
      await push(header("pax-header", record.length, 0o644, "x"));
      await push(record);
      await push(Buffer.alloc((BLOCK - (record.length % BLOCK)) % BLOCK));
    }
    await push(header(long ? entry.path.slice(-99) : entry.path, info.size, mode, "0"));
    for await (const chunk of createReadStream(entry.source, { highWaterMark: PIECE })) await push(chunk as Uint8Array);
    await push(Buffer.alloc((BLOCK - (info.size % BLOCK)) % BLOCK));
  }
  await push(Buffer.alloc(BLOCK * 2));
  gzip.end();
  await finished;
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(destination, { highWaterMark: PIECE })) hash.update(chunk as Uint8Array);
  return { size: (await stat(destination)).size, sha256: hash.digest("hex") };
}

/** Klasa czyta ze strumienia kawałki o żądanej długości, składając je z kolejnych porcji danych. */
class ChunkReader {
  private readonly iterator: AsyncIterator<Buffer>;
  private chunks: Buffer[] = [];
  private available = 0;

  constructor(source: AsyncIterable<Buffer>) {
    this.iterator = source[Symbol.asyncIterator]();
  }

  /** Czyta dokładnie podaną liczbę bajtów albo mniej, gdy strumień się skończył; pusty wynik oznacza koniec. */
  async read(length: number): Promise<Buffer> {
    while (this.available < length) {
      const next = await this.iterator.next();
      if (next.done === true) break;
      this.chunks.push(next.value);
      this.available += next.value.length;
    }
    if (this.available === 0) return Buffer.alloc(0);
    const joined = this.chunks.length === 1 ? (this.chunks[0] as Buffer) : Buffer.concat(this.chunks, this.available);
    const taken = joined.subarray(0, Math.min(length, this.available));
    const rest = joined.subarray(taken.length);
    this.chunks = rest.length > 0 ? [rest] : [];
    this.available = rest.length;
    return taken;
  }
}

function parseOctal(block: Buffer, offset: number, length: number): number {
  const text = block.toString("ascii", offset, offset + length).replace(/\0.*$/, "").trim();
  return text === "" ? 0 : Number.parseInt(text, 8);
}

function paxPath(body: Buffer): string | undefined {
  let position = 0;
  while (position < body.length) {
    const space = body.indexOf(0x20, position);
    if (space < 0) return undefined;
    const length = Number.parseInt(body.toString("ascii", position, space), 10);
    if (!Number.isFinite(length) || length <= 0) return undefined;
    const record = body.toString("utf8", space + 1, position + length - 1);
    if (record.startsWith("path=")) return record.slice(5);
    position += length;
  }
  return undefined;
}

/**
 * Rozpakowuje archiwum do katalogu tymczasowego i sprawdza każdy plik z manifestem. Archiwum musi zawierać
 * dokładnie pliki z manifestu: brakujący, dodatkowy, powtórzony, niezgodny rozmiarem albo sumą plik kończy
 * rozpakowanie błędem.
 *
 * @param archive Ścieżka archiwum tar.gz.
 * @param expected Pliki, które archiwum ma zawierać.
 * @param staging Katalog tymczasowy, do którego trafiają pliki.
 * @throws ArchiveError Gdy archiwum jest uszkodzone albo jego zawartość różni się od manifestu.
 */
async function extractArchive(archive: string, expected: readonly ComponentFile[], staging: string): Promise<void> {
  const wanted = new Map(expected.map((file) => [file.path, file]));
  const seen = new Set<string>();
  const source = createReadStream(archive, { highWaterMark: PIECE });
  const gunzip = createGunzip({ chunkSize: PIECE });
  const failure = new Promise<never>((_resolve, reject) => {
    source.on("error", reject);
    gunzip.on("error", (cause) => reject(new ArchiveError(`archiwum ${archive} jest uszkodzone: ${cause.message}`, { cause })));
  });
  failure.catch(() => undefined);
  const reader = new ChunkReader(source.pipe(gunzip) as unknown as AsyncIterable<Buffer>);
  const work = async (): Promise<void> => {
    let longName: string | undefined;
    for (;;) {
      const block = await reader.read(BLOCK);
      if (block.length < BLOCK) throw new ArchiveError(`archiwum ${archive} kończy się przed znacznikiem końca`);
      if (block.every((byte) => byte === 0)) return;
      const type = String.fromCharCode(block[156] ?? 0x30);
      const size = parseOctal(block, 124, 12);
      const padding = (BLOCK - (size % BLOCK)) % BLOCK;
      if (type === "x" || type === "g") {
        const body = await reader.read(size);
        await reader.read(padding);
        if (type === "x") longName = paxPath(body);
        continue;
      }
      if (type !== "0" && type !== "\0") throw new ArchiveError(`archiwum ${archive} zawiera wpis niedozwolonego rodzaju ${JSON.stringify(type)}`);
      const prefix = block.toString("utf8", 345, 500).replace(/\0.*$/, "");
      const name = longName ?? `${prefix === "" ? "" : `${prefix}/`}${block.toString("utf8", 0, 100).replace(/\0.*$/, "")}`;
      longName = undefined;
      const file = wanted.get(name);
      if (!isSafeComponentPath(name) || file === undefined) throw new ArchiveError(`archiwum ${archive} zawiera plik spoza manifestu: ${name}`);
      if (seen.has(name)) throw new ArchiveError(`archiwum ${archive} zawiera plik ${name} więcej niż raz`);
      if (size !== file.size) throw new ArchiveError(`plik ${name} w archiwum ma rozmiar ${size} zamiast ${file.size}`);
      seen.add(name);
      const target = join(staging, name);
      await mkdir(dirname(target), { recursive: true });
      const handle = await open(target, "w");
      const hash = createHash("sha256");
      try {
        let left = size;
        while (left > 0) {
          const piece = await reader.read(Math.min(left, PIECE));
          if (piece.length === 0) throw new ArchiveError(`archiwum ${archive} kończy się w środku pliku ${name}`);
          hash.update(piece);
          await handle.write(piece);
          left -= piece.length;
        }
      } finally {
        await handle.close();
      }
      await reader.read(padding);
      if (hash.digest("hex") !== file.sha256) throw new ArchiveError(`suma SHA-256 pliku ${name} w archiwum różni się od manifestu`);
      if (parseOctal(block, 100, 8) & 0o111) await chmod(target, 0o755);
    }
  };
  await Promise.race([work(), failure]);
  const missing = expected.filter((file) => !seen.has(file.path)).map((file) => file.path);
  if (missing.length > 0) throw new ArchiveError(`archiwum ${archive} nie zawiera plików z manifestu: ${missing.slice(0, 3).join(", ")}${missing.length > 3 ? ` i ${missing.length - 3} innych` : ""}`);
}

export { ArchiveError, extractArchive, writeArchive };
export type { ArchiveEntry, ArchiveSummary };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Licencja własnościowa Danaco; użycie wyłącznie na warunkach licencji produktu Danaco Code.
// Wsparcie: support@danaco-group.pl
// Koniec pliku.
