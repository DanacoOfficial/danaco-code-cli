// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł: odczyt zawartości archiwów ZIP i TAR przyjmowanych załączników Code CLI.
// Odpowiedzialność: moduł czyta katalog centralny archiwum ZIP bez dekompresji oraz nagłówki archiwum TAR bez
// wypakowania treści i zwraca wykaz wpisów archiwum.
// Zależności: moduł nie korzysta z innych modułów produktu.

/** Wpis archiwum: nazwa, rozmiar i pozostałe dane wpisu. */
interface ArchiveEntry {
  name: string;
  size: number;
}

/** Wykaz zawartości archiwum: wpisy oraz liczba pozycji zadeklarowana w archiwum. */
interface ArchiveListing {
  entries: ArchiveEntry[];
  /** Liczba pozycji zadeklarowana w archiwum; może przekraczać długość `entries`. */
  total: number;
}

const ENTRY_LIMIT = 2000;
const END_RECORD = 0x06054b50;
const CENTRAL_HEADER = 0x02014b50;
const END_SEARCH = 65_557;
const BLOCK = 512;

function view(bytes: Uint8Array): DataView {
  return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
}

function findEndRecord(data: DataView): number {
  const lowest = Math.max(0, data.byteLength - END_SEARCH);
  for (let offset = data.byteLength - 22; offset >= lowest; offset -= 1) {
    if (data.getUint32(offset, true) === END_RECORD) return offset;
  }
  return -1;
}

/** Czyta katalog centralny ZIP bez dekompresji; archiwum uszkodzone albo ZIP64 daje `null`. */
function listZip(bytes: Uint8Array): ArchiveListing | null {
  const data = view(bytes);
  const end = findEndRecord(data);
  if (end < 0) return null;
  const total = data.getUint16(end + 10, true);
  let offset = data.getUint32(end + 16, true);
  if (offset === 0xffffffff) return null;
  const decoder = new TextDecoder("utf-8");
  const entries: ArchiveEntry[] = [];
  while (entries.length < Math.min(total, ENTRY_LIMIT) && offset + 46 <= bytes.length && data.getUint32(offset, true) === CENTRAL_HEADER) {
    const nameLength = data.getUint16(offset + 28, true);
    const name = decoder.decode(bytes.subarray(offset + 46, offset + 46 + nameLength));
    entries.push({ name, size: data.getUint32(offset + 24, true) });
    offset += 46 + nameLength + data.getUint16(offset + 30, true) + data.getUint16(offset + 32, true);
  }
  return { entries, total };
}

function field(bytes: Uint8Array, start: number, length: number): string {
  const slice = bytes.subarray(start, start + length);
  const end = slice.indexOf(0);
  return new TextDecoder("utf-8").decode(end < 0 ? slice : slice.subarray(0, end));
}

/** Czyta nagłówki TAR bez wypakowania treści; treść niebędąca archiwum TAR daje `null`. */
function listTar(bytes: Uint8Array): ArchiveListing | null {
  const entries: ArchiveEntry[] = [];
  let total = 0;
  for (let offset = 0; offset + BLOCK <= bytes.length; ) {
    const name = field(bytes, offset, 100);
    if (name === "") break;
    const size = Number.parseInt(field(bytes, offset + 124, 12).trim() || "0", 8);
    if (!Number.isFinite(size)) return null;
    const prefix = field(bytes, offset + 345, 155);
    total += 1;
    if (entries.length < ENTRY_LIMIT) entries.push({ name: prefix === "" ? name : prefix + "/" + name, size });
    offset += BLOCK + Math.ceil(size / BLOCK) * BLOCK;
  }
  return total === 0 ? null : { entries, total };
}

/** Spis treści archiwum odczytany w procesie; format bez spisu jawnego daje `null`. */
function listArchive(format: string, bytes: Uint8Array): ArchiveListing | null {
  try {
    if (format === "zip") return listZip(bytes);
    if (format === "tar") return listTar(bytes);
  } catch {
    return null;
  }
  return null;
}

export { listArchive, listZip, listTar };
export type { ArchiveEntry, ArchiveListing };

// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe produktu Danaco Code udostępniane na warunkach licencji własnościowej;
// redystrybucja oraz modyfikacja bez pisemnej zgody podmiotu uprawnionego są zabronione.
// Wsparcie: support@danaco-group.pl.
// Koniec pliku.
