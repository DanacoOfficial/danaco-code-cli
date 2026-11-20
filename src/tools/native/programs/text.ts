// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0

/** Małe litery bez znaków diakrytycznych: „dźwięk” pasuje do „dzwiek”. */
function fold(text: string): string {
  return text
    .toLowerCase()
    .replaceAll("ł", "l")
    .normalize("NFKD")
    .replace(/\p{M}/gu, "");
}

const STOP_WORDS = new Set(["a", "i", "o", "w", "z", "ze", "we", "na", "do", "od", "po", "dla", "sie", "oraz", "the", "of", "to", "for", "and"]);

/** Słowa zapytania po złożeniu znaków, bez powtórzeń; spójniki i przyimki odpadają, gdy zostają inne słowa. */
function queryWords(query: string): string[] {
  const words = [...new Set(fold(query).split(/\s+/).filter((word) => word !== ""))];
  const meaningful = words.filter((word) => !STOP_WORDS.has(word));
  return meaningful.length > 0 ? meaningful : words;
}

/** Tekst w jednym wierszu ucięty na granicy słowa. */
function clip(text: string, limit: number): string {
  const flat = text.split(/\s+/).filter((part) => part !== "").join(" ");
  if (flat.length <= limit) return flat;
  const cut = flat.slice(0, Math.max(limit - 1, 1));
  const space = cut.lastIndexOf(" ");
  if (space < Math.floor(limit / 2)) return cut + "…";
  return cut.slice(0, space).replace(/[ ,;:—-]+$/, "") + "…";
}

function firstSentence(text: string): string {
  const flat = text.split(/\s+/).filter((part) => part !== "").join(" ");
  return flat.split(/(?<=[.!?])\s/, 1)[0] ?? flat;
}

/** Rozmiar pliku w zapisie zwięzłym. */
function humanSize(size: number): string {
  if (size < 1000) return String(size) + " B";
  if (size < 1_000_000) return (size / 1000).toFixed(0) + " kB";
  if (size < 1_000_000_000) return (size / 1e6).toFixed(1).replace(".", ",") + " MB";
  return (size / 1e9).toFixed(1).replace(".", ",") + " GB";
}

function seconds(durationMs: number): string {
  return (durationMs / 1000).toFixed(1).replace(".", ",") + " s";
}

function quote(value: string): string {
  return "'" + value.replaceAll("'", "'\\''") + "'";
}

/** Wzorzec nazw plików jako wyrażenie regularne. */
function globPattern(glob: string): RegExp {
  let source = "";
  for (let index = 0; index < glob.length; index += 1) {
    const char = glob[index] ?? "";
    if (char === "*" && glob[index + 1] === "*") {
      source += ".*";
      index += glob[index + 2] === "/" ? 2 : 1;
    } else if (char === "*") source += "[^/]*";
    else if (char === "?") source += "[^/]";
    else source += char.replace(/[.+^${}()|[\]\\]/g, "\\$&");
  }
  return new RegExp("^" + source + "$");
}

function plural(count: number, one: string, few: string, many: string): string {
  if (count === 1) return one;
  const unit = count % 10;
  const tens = count % 100;
  return unit >= 2 && unit <= 4 && (tens < 12 || tens > 14) ? few : many;
}

export { fold, queryWords, clip, firstSentence, humanSize, seconds, quote, globPattern, plural };
