// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł JSON i notatników podsystemu files. Odpowiada za wycinek JSON po ścieżce, ograniczenie
// głębokości podglądu oraz zwinięcie komórek notatnika .ipynb do wierszy.

// --- JSON: wycinek po ścieżce i ograniczenie głębokości ---
/** Znacznik ścieżki JSON: klucz z kropką, indeks `[0]`, klucz w cudzysłowie. */
const JSON_TOKEN = /\.?([^.[\]]+)|\[(\d+)\]|\["([^"]*)"\]|\['([^']*)'\]/y;

/** Wybiera element po ścieżce `a.b[0].c`; brak elementu to `Error` z opisem miejsca urwania. */
function jsonSelect(data: unknown, path: string): unknown {
  const trimmed = path.trim();
  if (trimmed === "" || trimmed === "$") return data;
  const body = trimmed.replace(/^\$/, "");
  let position = 0;
  let current = data;
  let walked = "$";
  while (position < body.length) {
    JSON_TOKEN.lastIndex = position;
    const match = JSON_TOKEN.exec(body);
    if (match === null || match[0].length === 0) throw new Error("json_path has invalid syntax at position " + position + ": " + JSON.stringify(body));
    position = JSON_TOKEN.lastIndex;
    const [, key, index, double, single] = match;
    if (index !== undefined) {
      if (!Array.isArray(current) || Number(index) >= current.length) throw new Error("json_path stops at " + walked + ": no element [" + index + "]");
      current = current[Number(index)];
      walked += "[" + index + "]";
    } else {
      const name = key ?? double ?? single ?? "";
      if (typeof current !== "object" || current === null || Array.isArray(current) || !(name in current)) {
        const available = typeof current === "object" && current !== null && !Array.isArray(current) ? Object.keys(current).slice(0, 10).join(", ") : "";
        throw new Error("json_path stops at " + walked + ": no key " + name + (available !== "" ? ". Available: " + available : ""));
      }
      current = (current as Record<string, unknown>)[name];
      walked += "." + name;
    }
  }
  return current;
}

/** Zastępuje poddrzewa głębsze niż `depth` krótkimi znacznikami `{…N}` i `[…N]`. */
function jsonLimitDepth(value: unknown, depth: number): unknown {
  if (depth < 0) return value;
  if (Array.isArray(value)) return depth > 0 ? value.map((item) => jsonLimitDepth(item, depth - 1)) : "[…" + value.length + "]";
  if (typeof value === "object" && value !== null)
    return depth > 0 ? Object.fromEntries(Object.entries(value).map(([k, v]) => [k, jsonLimitDepth(v, depth - 1)])) : "{…" + Object.keys(value).length + "}";
  return value;
}

// --- Notatnik ---
/**
 * Komórki notatnika .ipynb jako wiersze: nagłówek komórki, źródło, liczba wyjść; zły kształt to
 * `Error`.
 */
function notebookLines(text: string): string[] {
  const data = JSON.parse(text) as { cells?: unknown };
  const cells = typeof data === "object" && data !== null ? data.cells ?? [] : null;
  if (!Array.isArray(cells) || !cells.every((cell) => typeof cell === "object" && cell !== null)) throw new Error("no notebook object with a list of cells");
  const rows: string[] = [];
  (cells as Record<string, unknown>[]).forEach((cell, index) => {
    const kind = typeof cell["cell_type"] === "string" ? cell["cell_type"] : "?";
    const rawSource = cell["source"];
    const source = Array.isArray(rawSource) ? rawSource.join("") : String(rawSource ?? "");
    const identifier = typeof cell["id"] === "string" ? cell["id"] : "";
    rows.push("[cell " + index + " " + kind + (identifier !== "" ? " id=" + identifier : "") + "]");
    if (source !== "") rows.push(...source.split("\n"));
    const outputs = Array.isArray(cell["outputs"]) ? (cell["outputs"] as Record<string, unknown>[]) : [];
    if (outputs.length > 0) {
      const kinds = [...new Set(outputs.map((o) => String(o["output_type"] ?? "?")))].sort();
      rows.push("[outputs: " + outputs.length + " (" + kinds.join(", ") + ")]");
    }
  });
  return rows;
}

export { jsonLimitDepth, jsonSelect, notebookLines };
