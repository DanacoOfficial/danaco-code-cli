// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł: pakowanie, rozpakowywanie i kopiowanie plików na potrzeby przesyłu maszyn wirtualnych.
// Odpowiedzialność: moduł pakuje zwykłe pliki katalogu do archiwum tar lub tar.gz bez podążania za
// dowiązaniami, rozpakowuje archiwa strumieniowo w dwóch przebiegach z kontrolą nazw, typów i limitów,
// odczytuje nazwy wpisów archiwum oraz kopiuje pliki katalogu i pojedyncze pliki z ograniczeniem rozmiaru.
// Zależności: moduł korzysta z funkcji losowego identyfikatora, systemu plików, strumieni oraz kompresji
// środowiska wykonawczego.

import { randomUUID } from "node:crypto";
import { closeSync, constants, createReadStream, createWriteStream, fstatSync, lstatSync, mkdirSync, openSync, readdirSync, readSync, renameSync, rmSync, writeSync } from "node:fs";
import { join } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { createGunzip, createGzip } from "node:zlib";

const FORBIDDEN_CHARACTERS = /[\x00-\x1f<>:"|?*\\]/;
const NAME_MAX = 200;
const MEGABYTE = 1024 * 1024;
const GZIP_LEVEL = 3;
const FILE_MODE = 0o664;
const ARCHIVE_MODE = 0o600;
const ENTRY_MODE = 0o644;
const BLOCK = 512;
/** Porcja odczytu pliku przy pakowaniu i kopiowaniu; pamięć przesyłu nie zależy od rozmiaru plików. */
const CHUNK = MEGABYTE;
/** Najdłuższe dane wpisu metadanych (nagłówek PAX, długa nazwa GNU); dłuższe oznaczają archiwum uszkodzone. */
const META_MAX = MEGABYTE;
const NAME_FIELD = { start: 0, length: 100 };
const MODE_FIELD = { start: 100, length: 8 };
const SIZE_FIELD = { start: 124, length: 12 };
const MTIME_FIELD = { start: 136, length: 12 };
const CHECKSUM_FIELD = { start: 148, length: 8 };
const TYPE_OFFSET = 156;
const MAGIC_OFFSET = 257;
const PREFIX_FIELD = { start: 345, length: 155 };
/** Największy rozmiar zapisywany ósemkowo w polu rozmiaru; większy idzie zapisem binarnym GNU. */
const OCTAL_SIZE_MAX = 8 ** 11 - 1;
const FILE_TYPES = new Set(["0", "\0", "7"]);
/** Typy wpisów odrzucane razem z całym archiwum: dowiązanie twarde i symboliczne, urządzenia, potok. */
const REFUSED_TYPES = new Set(["1", "2", "3", "4", "6"]);
const encoder = new TextEncoder();
const decoder = new TextDecoder();

/** Błąd operacji archiwum: nieprawidłowa ścieżka, przekroczony limit, uszkodzone dane albo niedozwolony rodzaj wpisu. */
class ArchiveError extends Error {}

/** Limity operacji archiwum: łączny rozmiar w bajtach oraz liczba plików. */
interface ArchiveLimits {
  maxBytes: number;
  maxFiles: number;
}

/** Archiwum zapisane w pliku: liczba i suma rozmiarów plików, rozmiar archiwum i pominięte dowiązania. */
interface PackResult {
  path: string;
  files: number;
  size: number;
  bytes: number;
  skipped: string[];
}

/** Wynik rozpakowania: liczba plików oraz suma ich rozmiarów. */
interface UnpackResult {
  files: number;
  size: number;
}

/** Wynik kopiowania katalogu: liczba i suma rozmiarów plików oraz wykaz pozycji pominiętych. */
interface CopyResult extends UnpackResult {
  skipped: string[];
}

interface Listed {
  relative: string;
  path: string;
  size: number;
}

interface Collected {
  entries: Listed[];
  files: number;
  size: number;
  skipped: string[];
}

/** Ścieżka względna bez `..`, bez korzenia i bez znaków, których Windows nie przyjmie w nazwie. */
function relativeParts(text: string): string[] {
  const normalized = text.replaceAll("\\", "/").trim();
  if (normalized === "" || normalized.startsWith("/") || /^[A-Za-z]:/.test(normalized)) throw new ArchiveError("ścieżka musi być względna: " + JSON.stringify(text));
  const parts = normalized.split("/").filter((part) => part !== "" && part !== ".");
  if (parts.length === 0 || parts.includes("..")) throw new ArchiveError("ścieżka nie może wychodzić poza katalog: " + JSON.stringify(text));
  for (const part of parts) {
    if (FORBIDDEN_CHARACTERS.test(part) || part.endsWith(" ") || part.endsWith(".") || part.length > NAME_MAX) throw new ArchiveError("niedozwolona nazwa w ścieżce: " + JSON.stringify(part));
  }
  return parts;
}

function megabytes(bytes: number): number {
  return Math.floor(bytes / MEGABYTE);
}

/** Zwykłe pliki katalogu w porządku nazw (bez odczytu treści); dowiązania i pliki specjalne trafiają do wykazu pominiętych. */
function collect(source: string, prefix: string, limits: ArchiveLimits, found: Collected): Collected {
  for (const name of readdirSync(source).sort()) {
    const path = join(source, name);
    const relative = prefix === "" ? name : prefix + "/" + name;
    const stat = lstatSync(path);
    if (stat.isDirectory()) {
      collect(path, relative, limits, found);
      continue;
    }
    if (!stat.isFile()) {
      found.skipped.push(relative);
      continue;
    }
    found.size += stat.size;
    if (found.size > limits.maxBytes) throw new ArchiveError("pliki przekraczają limit " + megabytes(limits.maxBytes) + " MB");
    found.files += 1;
    if (found.files > limits.maxFiles) throw new ArchiveError("za dużo plików (ponad " + limits.maxFiles + ")");
    found.entries.push({ relative, path, size: stat.size });
  }
  return found;
}

function collected(source: string, limits: ArchiveLimits): Collected {
  return collect(source, "", limits, { entries: [], files: 0, size: 0, skipped: [] });
}

/** Wykaz zwykłych plików katalogu (ścieżki względne w porządku nazw) po kontroli limitów i nazw. */
function listTree(source: string, limits: ArchiveLimits): CopyResult & { names: string[] } {
  const found = collected(source, limits);
  const names = found.entries.map((entry) => relativeParts(entry.relative).join("/"));
  return { names, files: found.files, size: found.size, skipped: found.skipped };
}

/** Deskryptor zwykłego pliku otwartego bez podążania za dowiązaniem; plik zmieniony od wykazu jest błędem. */
function openListed(entry: Listed): number {
  const descriptor = openSync(entry.path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  const stat = fstatSync(descriptor);
  if (!stat.isFile() || stat.size !== entry.size) {
    closeSync(descriptor);
    throw new ArchiveError("plik zmienił się w trakcie przesyłu: " + JSON.stringify(entry.relative));
  }
  return descriptor;
}

function putText(header: Uint8Array, field: { start: number; length: number }, text: string): void {
  header.set(encoder.encode(text).subarray(0, field.length), field.start);
}

function putOctal(header: Uint8Array, field: { start: number; length: number }, value: number): void {
  putText(header, field, value.toString(8).padStart(field.length - 1, "0") + "\0");
}

function putSize(header: Uint8Array, size: number): void {
  if (size <= OCTAL_SIZE_MAX) return putOctal(header, SIZE_FIELD, size);
  let rest = size;
  for (let index = SIZE_FIELD.length - 1; index > 0; index -= 1) {
    header[SIZE_FIELD.start + index] = rest % 256;
    rest = Math.floor(rest / 256);
  }
  header[SIZE_FIELD.start] = 0x80;
}

function headerBlock(name: Uint8Array, type: string, size: number, mtime: number): Uint8Array {
  const header = new Uint8Array(BLOCK);
  header.set(name.subarray(0, NAME_FIELD.length), NAME_FIELD.start);
  putOctal(header, MODE_FIELD, ENTRY_MODE);
  putOctal(header, { start: 108, length: 8 }, 0);
  putOctal(header, { start: 116, length: 8 }, 0);
  putSize(header, size);
  putOctal(header, MTIME_FIELD, mtime);
  header[TYPE_OFFSET] = type.charCodeAt(0);
  putText(header, { start: MAGIC_OFFSET, length: 8 }, "ustar\u000000");
  header.fill(0x20, CHECKSUM_FIELD.start, CHECKSUM_FIELD.start + CHECKSUM_FIELD.length);
  putText(header, CHECKSUM_FIELD, header.reduce((total, byte) => total + byte, 0).toString(8).padStart(6, "0") + "\0 ");
  return header;
}

/** Rekord PAX `<długość> path=<nazwa>\n`; długość obejmuje cały rekord razem z samą sobą. */
function paxRecord(name: string): Uint8Array {
  const body = " path=" + name + "\n";
  const bodyBytes = encoder.encode(body).byteLength;
  let length = bodyBytes + 1;
  while (String(length).length + bodyBytes !== length) length = String(length).length + bodyBytes;
  return encoder.encode(String(length) + body);
}

function padding(size: number): Uint8Array {
  return new Uint8Array((BLOCK - (size % BLOCK)) % BLOCK);
}

/** Strumień tar wpisów: nagłówek (z rekordem PAX dla długiej nazwy) i treść czytana porcjami z deskryptora. */
async function* tarChunks(entries: readonly Listed[]): AsyncGenerator<Uint8Array> {
  for (const entry of entries) {
    const name = encoder.encode(entry.relative);
    const descriptor = openListed(entry);
    try {
      const mtime = Math.floor(fstatSync(descriptor).mtimeMs / 1000);
      if (name.byteLength > NAME_FIELD.length) {
        const record = paxRecord(entry.relative);
        yield headerBlock(encoder.encode("PaxHeader"), "x", record.byteLength, mtime);
        yield record;
        yield padding(record.byteLength);
      }
      yield headerBlock(name, "0", entry.size, mtime);
      let left = entry.size;
      while (left > 0) {
        const buffer = new Uint8Array(Math.min(CHUNK, left));
        const read = readSync(descriptor, buffer, 0, buffer.byteLength, null);
        if (read === 0) throw new ArchiveError("plik zmienił się w trakcie przesyłu: " + JSON.stringify(entry.relative));
        left -= read;
        yield buffer.subarray(0, read);
      }
      yield padding(entry.size);
    } finally {
      closeSync(descriptor);
    }
  }
  yield new Uint8Array(BLOCK * 2);
}

/**
 * Pakuje zwykłe pliki katalogu do pliku tar.gz (bez `compress` do zwykłego tar) bez wchodzenia w dowiązania. Plik
 * archiwum powstaje z prawami `mode` (domyślnie 0600) i nie może istnieć wcześniej; pamięć nie zależy od rozmiaru plików.
 */
async function packToFile(source: string, file: string, limits: ArchiveLimits, compress = true, mode = ARCHIVE_MODE): Promise<PackResult> {
  const found = collected(source, limits);
  const output = createWriteStream(file, { fd: openSync(file, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, mode) });
  try {
    if (compress) await pipeline(Readable.from(tarChunks(found.entries)), createGzip({ level: GZIP_LEVEL }), output);
    else await pipeline(Readable.from(tarChunks(found.entries)), output);
  } catch (error) {
    rmSync(file, { force: true });
    throw error;
  }
  return { path: file, files: found.files, size: found.size, bytes: lstatSync(file).size, skipped: found.skipped };
}

function fieldText(header: Uint8Array, field: { start: number; length: number }): string {
  const bytes = header.subarray(field.start, field.start + field.length);
  const end = bytes.indexOf(0);
  return decoder.decode(end < 0 ? bytes : bytes.subarray(0, end));
}

function entrySize(header: Uint8Array): number {
  const bytes = header.subarray(SIZE_FIELD.start, SIZE_FIELD.start + SIZE_FIELD.length);
  if (((bytes[0] ?? 0) & 0x80) !== 0) return bytes.subarray(1).reduce((total, byte) => total * 256 + byte, 0);
  const text = fieldText(header, SIZE_FIELD).trim();
  const size = text === "" ? 0 : Number.parseInt(text, 8);
  if (!Number.isFinite(size) || size < 0) throw new ArchiveError("uszkodzony nagłówek archiwum: " + JSON.stringify(fieldText(header, NAME_FIELD)));
  return size;
}

function checksumValid(header: Uint8Array): boolean {
  const expected = Number.parseInt(fieldText(header, CHECKSUM_FIELD).trim(), 8);
  let total = 0;
  for (let index = 0; index < BLOCK; index += 1) total += index >= CHECKSUM_FIELD.start && index < CHECKSUM_FIELD.start + CHECKSUM_FIELD.length ? 0x20 : (header[index] ?? 0);
  return total === expected;
}

/** Wartość `path` z rekordów PAX `<długość w bajtach> klucz=wartość\n`; pozostałe klucze nie zmieniają rozpakowania. */
function paxPath(data: Uint8Array): string | undefined {
  let path: string | undefined;
  for (let offset = 0; offset < data.byteLength; ) {
    const space = data.indexOf(0x20, offset);
    const length = space < 0 ? Number.NaN : Number(decoder.decode(data.subarray(offset, space)));
    if (!Number.isInteger(length) || length <= space - offset + 1 || offset + length > data.byteLength) throw new ArchiveError("uszkodzony nagłówek PAX archiwum");
    const record = decoder.decode(data.subarray(space + 1, offset + length - 1));
    const separator = record.indexOf("=");
    if (separator > 0 && record.slice(0, separator) === "path") path = record.slice(separator + 1);
    offset += length;
  }
  return path;
}

interface TarEntry {
  name: string;
  type: "file" | "directory";
  size: number;
}

/** Odbiór wpisów przeglądu: `entry` zwraca odbiorcę treści pliku albo `null`, gdy treść ma zostać pominięta. */
interface TarVisitor {
  entry(entry: TarEntry): ((chunk: Uint8Array) => void) | null;
  done(): void;
}

/** Bajty archiwum po rozpakowaniu gzip, gdy archiwum zaczyna się nagłówkiem gzip. */
async function* plainChunks(source: () => AsyncIterable<Uint8Array>): AsyncGenerator<Uint8Array> {
  const iterator = source()[Symbol.asyncIterator]();
  const first = await iterator.next();
  if (first.done === true) return;
  const head = first.value;
  async function* rest(): AsyncGenerator<Uint8Array> {
    try {
      yield head;
      for (let next = await iterator.next(); next.done !== true; next = await iterator.next()) yield next.value;
    } finally {
      await iterator.return?.();
    }
  }
  if (head[0] !== 0x1f || head[1] !== 0x8b) {
    yield* rest();
    return;
  }
  // Przerwanie odczytu niszczy gunzip, a pipeline zamyka wtedy źródło; jego własny błąd dociera przez gunzip.
  const gunzip = createGunzip();
  pipeline(Readable.from(rest()), gunzip).catch(() => undefined);
  for await (const chunk of gunzip) yield chunk as Uint8Array;
}

/** Stan przeglądu strumienia tar: nagłówek, dane wpisu, metadane i wyrównanie do bloku. */
class TarWalker {
  #header = new Uint8Array(BLOCK);
  #filled = 0;
  #left = 0;
  #pad = 0;
  #meta: Uint8Array[] | null = null;
  #metaKind = "";
  #sink: ((chunk: Uint8Array) => void) | null = null;
  #longName: string | undefined;
  #paxName: string | undefined;
  #ended = false;
  readonly #visitor: TarVisitor;

  constructor(visitor: TarVisitor) {
    this.#visitor = visitor;
  }

  get idle(): boolean {
    return this.#ended || (this.#filled === 0 && this.#left === 0 && this.#pad === 0);
  }

  push(chunk: Uint8Array): void {
    let offset = 0;
    while (offset < chunk.byteLength && !this.#ended) {
      if (this.#left > 0) {
        const part = chunk.subarray(offset, offset + Math.min(this.#left, chunk.byteLength - offset));
        if (this.#meta !== null) this.#meta.push(part.slice());
        else this.#sink?.(part);
        this.#left -= part.byteLength;
        offset += part.byteLength;
        if (this.#left === 0) this.#finishEntry();
        continue;
      }
      if (this.#pad > 0) {
        const part = Math.min(this.#pad, chunk.byteLength - offset);
        this.#pad -= part;
        offset += part;
        continue;
      }
      const part = Math.min(BLOCK - this.#filled, chunk.byteLength - offset);
      this.#header.set(chunk.subarray(offset, offset + part), this.#filled);
      this.#filled += part;
      offset += part;
      if (this.#filled === BLOCK) {
        this.#filled = 0;
        this.#readHeader(this.#header);
      }
    }
  }

  #readHeader(header: Uint8Array): void {
    if (header.every((byte) => byte === 0)) {
      this.#ended = true;
      return;
    }
    const raw = fieldText(header, NAME_FIELD);
    if (!checksumValid(header)) throw new ArchiveError("uszkodzony nagłówek archiwum: " + JSON.stringify(raw));
    const type = String.fromCharCode(header[TYPE_OFFSET] ?? 0);
    const size = entrySize(header);
    if (REFUSED_TYPES.has(type)) throw new ArchiveError("archiwum zawiera dowiązanie albo plik specjalny: " + JSON.stringify(this.#paxName ?? this.#longName ?? raw));
    this.#pad = (BLOCK - (size % BLOCK)) % BLOCK;
    if (type === "x" || type === "g" || type === "L" || type === "K") {
      if (size > META_MAX) throw new ArchiveError("uszkodzony nagłówek archiwum: metadane ponad " + META_MAX + " bajtów");
      this.#meta = [];
      this.#metaKind = type;
      this.#left = size;
      if (size === 0) this.#finishEntry();
      return;
    }
    const prefix = decoder.decode(header.subarray(MAGIC_OFFSET, MAGIC_OFFSET + 5)) === "ustar" ? fieldText(header, PREFIX_FIELD) : "";
    const name = this.#paxName ?? this.#longName ?? (prefix === "" ? raw : prefix + "/" + raw);
    this.#paxName = undefined;
    this.#longName = undefined;
    if (type === "5") {
      this.#visitor.entry({ name, type: "directory", size: 0 });
      this.#sink = null;
    } else if (FILE_TYPES.has(type)) this.#sink = this.#visitor.entry({ name, type: "file", size });
    else throw new ArchiveError("archiwum zawiera wpis nieobsługiwanego typu " + JSON.stringify(type) + ": " + JSON.stringify(name));
    this.#left = size;
    if (size === 0) this.#finishEntry();
  }

  #finishEntry(): void {
    if (this.#meta !== null) {
      const total = this.#meta.reduce((sum, part) => sum + part.byteLength, 0);
      const data = new Uint8Array(total);
      let offset = 0;
      for (const part of this.#meta) {
        data.set(part, offset);
        offset += part.byteLength;
      }
      if (this.#metaKind === "x") this.#paxName = paxPath(data) ?? this.#paxName;
      if (this.#metaKind === "L") this.#longName = fieldText(data, { start: 0, length: data.byteLength });
      this.#meta = null;
      return;
    }
    if (this.#sink !== null) this.#visitor.done();
    this.#sink = null;
  }
}

/** Przegląd wszystkich wpisów archiwum ze strumienia; urwane archiwum albo dane nie-tar są błędem archiwum. */
async function walkTar(source: () => AsyncIterable<Uint8Array>, visitor: TarVisitor): Promise<void> {
  const walker = new TarWalker(visitor);
  let seen = false;
  try {
    for await (const chunk of plainChunks(source)) {
      seen = true;
      walker.push(chunk);
    }
  } catch (error) {
    if (error instanceof ArchiveError) throw error;
    throw new ArchiveError("archiwum nieczytelne: " + (error instanceof Error ? error.message : String(error)));
  }
  if (!seen || !walker.idle) throw new ArchiveError("archiwum nieczytelne: urwane dane archiwum");
}

/** Przegląd przed zapisem czegokolwiek: nazwy, typy, liczba plików i suma rozmiarów z nagłówków w limitach. */
async function checkArchive(source: () => AsyncIterable<Uint8Array>, limits: ArchiveLimits): Promise<UnpackResult> {
  const result: UnpackResult = { files: 0, size: 0 };
  await walkTar(source, {
    entry(entry) {
      relativeParts(entry.name);
      if (entry.type === "directory") return null;
      result.files += 1;
      if (result.files > limits.maxFiles) throw new ArchiveError("za dużo plików w archiwum (ponad " + limits.maxFiles + ")");
      result.size += entry.size;
      if (result.size > limits.maxBytes) throw new ArchiveError("archiwum przekracza limit " + megabytes(limits.maxBytes) + " MB");
      return null;
    },
    done: () => undefined,
  });
  return result;
}

function refuseLinks(target: string, parts: readonly string[]): void {
  let current = target;
  for (const part of parts.slice(0, -1)) {
    current = join(current, part);
    const stat = lstatSync(current, { throwIfNoEntry: false });
    if (stat === undefined) return;
    if (stat.isSymbolicLink()) throw new ArchiveError("dowiązanie na ścieżce: " + current);
  }
}

function openExclusive(path: string): number {
  return openSync(path, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, FILE_MODE);
}

function writeAll(descriptor: number, data: Uint8Array): void {
  let offset = 0;
  while (offset < data.byteLength) offset += writeSync(descriptor, data, offset);
}

/**
 * Zapis jednego pliku porcjami. Zastąpienie idzie przez plik tymczasowy i zmianę nazwy, więc dowiązanie twarde
 * w katalogu docelowym nie przenosi zapisu dalej; bez zastąpienia istniejąca ścieżka jest błędem.
 */
class EntryWriter {
  readonly #path: string;
  readonly #temporary: string | null;
  readonly #descriptor: number;

  constructor(path: string, overwrite: boolean) {
    this.#path = path;
    this.#temporary = overwrite && lstatSync(path, { throwIfNoEntry: false })?.isFile() === true ? path + ".part-" + randomUUID() : null;
    this.#descriptor = openExclusive(this.#temporary ?? path);
  }

  write(chunk: Uint8Array): void {
    writeAll(this.#descriptor, chunk);
  }

  close(): void {
    closeSync(this.#descriptor);
    if (this.#temporary !== null) renameSync(this.#temporary, this.#path);
  }

  abort(): void {
    closeSync(this.#descriptor);
    rmSync(this.#temporary ?? this.#path, { force: true });
  }
}

function prepareEntry(target: string, name: string, overwrite: boolean): EntryWriter {
  const parts = relativeParts(name);
  refuseLinks(target, parts);
  mkdirSync(join(target, ...parts.slice(0, -1)), { recursive: true });
  return new EntryWriter(join(target, ...parts), overwrite);
}

/**
 * Rozpakowuje tar albo tar.gz strumieniowo w dwóch przebiegach: pierwszy sprawdza wszystkie nazwy, typy i limity
 * z nagłówków (bomba gzip kończy się na limicie bez zapisu), drugi zapisuje pliki; `overwrite` zastępuje wyłącznie
 * zwykłe pliki, a plik powtórzony w archiwum zastępuje swoją wcześniejszą kopię.
 */
async function unpackChunks(source: () => AsyncIterable<Uint8Array>, target: string, limits: ArchiveLimits, overwrite: boolean): Promise<UnpackResult> {
  const checked = await checkArchive(source, limits);
  mkdirSync(target, { recursive: true });
  const written = new Set<string>();
  let current: EntryWriter | null = null;
  try {
    await walkTar(source, {
      entry(entry) {
        if (entry.type === "directory") return null;
        const key = relativeParts(entry.name).join("/");
        const writer = prepareEntry(target, entry.name, overwrite || written.has(key));
        written.add(key);
        current = writer;
        return (chunk) => writer.write(chunk);
      },
      done() {
        const writer = current;
        current = null;
        writer?.close();
      },
    });
  } catch (error) {
    (current as EntryWriter | null)?.abort();
    throw error;
  }
  return checked;
}

function fileChunks(path: string): () => AsyncIterable<Uint8Array> {
  return () => createReadStream(path, { highWaterMark: CHUNK }) as AsyncIterable<Uint8Array>;
}

/** Rozpakowuje archiwum z pliku; plik czytany jest porcjami w obu przebiegach. */
function unpackFile(file: string, target: string, limits: ArchiveLimits, overwrite: boolean): Promise<UnpackResult> {
  return unpackChunks(fileChunks(file), target, limits, overwrite);
}

/** Rozpakowuje archiwum przekazane w pamięci (małe odpowiedzi i testy) tym samym torem co archiwum z pliku. */
function unpackArchive(data: Uint8Array, target: string, limits: ArchiveLimits, overwrite: boolean): Promise<UnpackResult> {
  return unpackChunks(
    async function* () {
      yield data;
    },
    target,
    limits,
    overwrite,
  );
}

/** Nazwy plików archiwum w porządku archiwum po kontroli limitów. */
async function archiveNames(file: string, limits: ArchiveLimits): Promise<string[]> {
  await checkArchive(fileChunks(file), limits);
  const names: string[] = [];
  await walkTar(fileChunks(file), {
    entry(entry) {
      if (entry.type === "file") names.push(relativeParts(entry.name).join("/"));
      return null;
    },
    done: () => undefined,
  });
  return names;
}

/** Kopia treści z deskryptora porcjami; więcej bajtów niż `expected` (plik rośnie w trakcie kopii) jest błędem. */
function copyDescriptor(source: number, writer: EntryWriter, expected: number, what: string): number {
  let copied = 0;
  for (;;) {
    const buffer = new Uint8Array(CHUNK);
    const read = readSync(source, buffer, 0, buffer.byteLength, null);
    if (read === 0) return copied;
    copied += read;
    if (copied > expected) throw new ArchiveError(what);
    writer.write(buffer.subarray(0, read));
  }
}

/**
 * Kopiuje zwykłe pliki katalogu do katalogu docelowego z tymi samymi kontrolami co para pakowanie–rozpakowanie
 * (nazwy, limity, dowiązania na ścieżce, zastępowanie wyłącznie zwykłych plików), plik po pliku porcjami.
 */
function copyTree(source: string, target: string, limits: ArchiveLimits, overwrite: boolean): CopyResult {
  const found = collected(source, limits);
  for (const entry of found.entries) relativeParts(entry.relative);
  mkdirSync(target, { recursive: true });
  for (const entry of found.entries) {
    const descriptor = openListed(entry);
    try {
      const writer = prepareEntry(target, entry.relative, overwrite);
      try {
        copyDescriptor(descriptor, writer, entry.size, "plik zmienił się w trakcie przesyłu: " + JSON.stringify(entry.relative));
      } catch (error) {
        writer.abort();
        throw error;
      }
      writer.close();
    } finally {
      closeSync(descriptor);
    }
  }
  return { files: found.files, size: found.size, skipped: found.skipped };
}

/**
 * Kopia pliku zapisanego przez maszynę do nowego pliku hosta z prawami 0600: bez podążania za dowiązaniem, bez
 * blokady na potoku, wyłącznie zwykły plik i najwyżej `maxBytes` bajtów, także gdy maszyna dopisuje w trakcie kopii.
 */
function copyLimited(path: string, destination: string, maxBytes: number): number {
  const descriptor = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const stat = fstatSync(descriptor);
    if (!stat.isFile()) throw new ArchiveError("plik nie jest zwykłym plikiem: " + path);
    if (stat.size > maxBytes) throw new ArchiveError("plik przekracza limit " + megabytes(maxBytes) + " MB");
    const output = openSync(destination, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, ARCHIVE_MODE);
    let copied = 0;
    let complete = false;
    try {
      for (;;) {
        const buffer = new Uint8Array(CHUNK);
        const read = readSync(descriptor, buffer, 0, buffer.byteLength, null);
        if (read === 0) break;
        copied += read;
        if (copied > maxBytes) throw new ArchiveError("plik przekracza limit " + megabytes(maxBytes) + " MB");
        writeAll(output, buffer.subarray(0, read));
      }
      complete = true;
      return copied;
    } finally {
      closeSync(output);
      if (!complete) rmSync(destination, { force: true });
    }
  } finally {
    closeSync(descriptor);
  }
}

export { ArchiveError, relativeParts, listTree, packToFile, unpackFile, unpackArchive, archiveNames, copyTree, copyLimited, CHUNK };
export type { ArchiveLimits, PackResult, UnpackResult, CopyResult };

// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe produktu Danaco Code udostępniane na warunkach licencji własnościowej;
// redystrybucja oraz modyfikacja bez pisemnej zgody podmiotu uprawnionego są zabronione.
// Wsparcie: support@danaco-group.pl.
// Koniec pliku.
