// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł oznaczenia Danaco w plikach zapisywanych na polecenie. Odpowiada za wiersz komentarza
// w formatach z komentarzem, pole `_danaco` w JSON-obiekcie i plik obok dla pozostałych formatów.

import { statSync } from "node:fs";
import { basename, extname } from "node:path";
import { atomicWrite } from "./write-io.ts";
import { encodeDocument, loadDoc } from "./write-doc.ts";

// --- Oznaczenie plików zapisywanych na polecenie ---
/** Pełne oznaczenie wpisywane do plików. */
const MARK_FULL = "Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official";
/** Pole `_danaco` w JSON i `danaco` w metadanych notatnika. */
const DANACO_META = { agent: "Danaco Agent [danaco-agent-5-0]", client: "Danaco Code CLI", by: "Danaco Official" };
/** Rozszerzenia plików z komentarzem `#`. */
const HASH_COMMENT = new Set([".py", ".sh", ".bash", ".toml", ".yaml", ".yml", ".ini", ".cfg", ".conf"]);
/** Rozszerzenia plików z komentarzem w znacznikach HTML. */
const MARKUP_COMMENT = new Set([".md", ".html", ".htm", ".xml", ".svg"]);
/** Rozszerzenia plików z komentarzem `//`. */
const SLASH_COMMENT = new Set([".js", ".ts", ".jsx", ".tsx", ".scss", ".go", ".rs", ".c", ".h", ".cpp", ".java", ".kt", ".swift", ".php"]);
/** Rozszerzenia plików z komentarzem `--`. */
const DASH_COMMENT = new Set([".sql", ".lua"]);
/** Końcówka nazwy pliku obok, który niesie oznaczenie. */
const SIDECAR_SUFFIX = ".danaco.txt";
/** Rozszerzenia tekstowe, dla których oznaczenie trafia do pliku obok. */
const SIDECAR_TEXT_EXTENSIONS = new Set([".csv", ".tsv"]);
/** Liczba pierwszych wierszy sprawdzanych na obecność oznaczenia. */
const MARK_SCAN_LINES = 10;

/** Wiersz komentarza z oznaczeniem w składni rozszerzenia; pusty, gdy format nie ma komentarza. */
function markLine(extension: string): string {
  if (HASH_COMMENT.has(extension)) return "# " + MARK_FULL;
  if (MARKUP_COMMENT.has(extension)) return "<!-- " + MARK_FULL + " -->";
  if (SLASH_COMMENT.has(extension)) return "// " + MARK_FULL;
  if (extension === ".css") return "/* " + MARK_FULL + " */";
  if (DASH_COMMENT.has(extension)) return "-- " + MARK_FULL;
  return "";
}

/**
 * Indeks wiersza, przed którym wchodzi oznaczenie: po shebangu, kodowaniu, frontmatter, DOCTYPE,
 * `<?xml`, `<?php`.
 */
function insertPosition(extension: string, lines: string[]): number {
  const first = lines[0] ?? "";
  if (HASH_COMMENT.has(extension)) {
    let index = first.startsWith("#!") ? 1 : 0;
    if (extension === ".py" && index < lines.length && /^[ \t\f]*#.*?coding[:=][ \t]*[-\w.]+/.test(lines[index]!)) index++;
    return index;
  }
  if (extension === ".md" && first.trim() === "---") {
    for (let position = 1; position < lines.length; position++) if (["---", "..."].includes(lines[position]!.trim())) return position + 1;
    return 0;
  }
  if ((extension === ".html" || extension === ".htm") && first.trimStart().toLowerCase().startsWith("<!doctype")) return 1;
  if ((extension === ".xml" || extension === ".svg") && first.trimStart().startsWith("<?xml")) return 1;
  if (extension === ".php" && first.trimStart().startsWith("<?php")) return 1;
  return 0;
}

/**
 * Dopisuje wiersz oznaczenia do pliku tekstowego z komentarzem; idempotentnie, z zachowaniem stylu.
 */
function stampHeader(extension: string, data: Uint8Array, fallback: readonly string[]): Uint8Array {
  const line = markLine(extension);
  if (line === "") return data;
  let doc;
  try {
    doc = loadDoc(data, fallback);
  } catch {
    return data;
  }
  const lines = doc.text.split("\n");
  if (lines.slice(0, MARK_SCAN_LINES).some((item) => item.includes(MARK_FULL))) return data;
  const index = insertPosition(extension, lines);
  lines.splice(index, 0, line);
  if (index === 0 && lines.length === 1) lines.push("");
  try {
    return encodeDocument(doc, lines.join("\n"));
  } catch {
    return data;
  }
}

/** JSON-obiekt dostaje pole `_danaco` jako pierwsze; inny JSON wraca bez zmian. */
function stampJson(data: Uint8Array): Uint8Array {
  let text: string;
  let parsed: unknown;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(data);
    parsed = JSON.parse(text);
  } catch {
    return data;
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed) || "_danaco" in parsed) return data;
  const match = /^(\s*\{)(\s*)/.exec(text);
  if (match === null) return data;
  const rest = text.slice(match[0].length);
  const head = match[1] ?? "";
  const separator = match[2] ?? "";
  const candidate = head + separator + '"_danaco": ' + JSON.stringify(DANACO_META) + (rest.startsWith("}") ? "" : ",") + separator + rest;
  try {
    const again = JSON.parse(candidate) as Record<string, unknown>;
    const withoutMark = Object.fromEntries(Object.entries(again).filter(([key]) => key !== "_danaco"));
    if (JSON.stringify(again["_danaco"]) !== JSON.stringify(DANACO_META) || JSON.stringify(withoutMark) !== JSON.stringify(parsed)) return data;
  } catch {
    return data;
  }
  return Buffer.from(candidate, "utf-8");
}

/** Zawartość z oznaczeniem wewnątrz, gdy format je dopuszcza; inne formaty bez zmian. */
function stampBytes(path: string, data: Uint8Array, fallback: readonly string[]): Uint8Array {
  const extension = extname(path).toLowerCase();
  return extension === ".json" ? stampJson(data) : stampHeader(extension, data, fallback);
}

/** Czy oznaczenie ma trafić do pliku obok: JSON bez `_danaco`, CSV/TSV i pliki binarne. */
function sidecarNeeded(path: string, data: Uint8Array): boolean {
  if (path.endsWith(SIDECAR_SUFFIX)) return false;
  const extension = extname(path).toLowerCase();
  if (extension === ".json") {
    try {
      const parsed = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(data)) as unknown;
      return !(typeof parsed === "object" && parsed !== null && !Array.isArray(parsed) && "_danaco" in parsed);
    } catch {
      return true;
    }
  }
  if (SIDECAR_TEXT_EXTENSIONS.has(extension)) return true;
  if (HASH_COMMENT.has(extension) || MARKUP_COMMENT.has(extension) || SLASH_COMMENT.has(extension) || DASH_COMMENT.has(extension) || [".css", ".ipynb", ".txt", ".lock"].includes(extension)) return false;
  const head = data.subarray(0, 8192);
  let controls = 0;
  for (const byte of head) if (byte < 9 || (byte > 13 && byte < 32)) controls++;
  return head.includes(0) || (head.length > 0 && controls / head.length > 0.1);
}

/**
 * Plik obok `<nazwa>.danaco.txt` z oznaczeniem dla formatów bez miejsca na nie; zwraca ostrzeżenia.
 */
function stampSidecar(path: string, data: Uint8Array): string[] {
  if (!sidecarNeeded(path, data)) return [];
  const target = path + SIDECAR_SUFFIX;
  try {
    statSync(target);
    return [];
  } catch {
    void 0;
  }
  try {
    atomicWrite(target, Buffer.from(MARK_FULL + "\n", "utf-8"), undefined);
  } catch {
    return ["warn: marking file " + basename(target) + " was not created"];
  }
  return [];
}

export { DANACO_META, MARK_FULL, stampBytes, stampSidecar };
