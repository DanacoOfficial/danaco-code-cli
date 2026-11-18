// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Format wartości JSON zgodny z wpisami dziennika bramy (zapis w stylu Pythona: None, True,
// False, separatory `, ` i `: `, znaki spoza ASCII jako sekwencje \u).

function quoteText(text: string): string {
  const quote = text.includes("'") && !text.includes('"') ? '"' : "'";
  let out = quote;
  for (const char of text) {
    if (char === quote || char === "\\") out += "\\" + char;
    else if (char === "\n") out += "\\n";
    else if (char === "\r") out += "\\r";
    else if (char === "\t") out += "\\t";
    else out += char;
  }
  return out + quote;
}

function formatNested(value: unknown): string {
  return typeof value === "string" ? quoteText(value) : formatValue(value);
}

function formatValue(value: unknown): string {
  if (value === null || value === undefined) return "None";
  if (value === true) return "True";
  if (value === false) return "False";
  if (typeof value === "string") return value;
  if (typeof value === "number") return String(value);
  if (Array.isArray(value)) return "[" + value.map(formatNested).join(", ") + "]";
  const entries = Object.entries(value as Record<string, unknown>);
  return "{" + entries.map(([key, item]) => quoteText(key) + ": " + formatNested(item)).join(", ") + "}";
}

function escapeText(text: string): string {
  let out = '"';
  for (let index = 0; index < text.length; index += 1) {
    const code = text.charCodeAt(index);
    const char = text.charAt(index);
    if (char === '"') out += '\\"';
    else if (char === "\\") out += "\\\\";
    else if (char === "\n") out += "\\n";
    else if (char === "\r") out += "\\r";
    else if (char === "\t") out += "\\t";
    else if (char === "\b") out += "\\b";
    else if (char === "\f") out += "\\f";
    else if (code < 32 || code > 126) out += "\\u" + code.toString(16).padStart(4, "0");
    else out += char;
  }
  return out + '"';
}

/** Zwraca serializację JSON z separatorami `, ` i `: ` oraz zapisem ASCII. */
function dumpJson(value: unknown): string {
  if (value === null || value === undefined) return "null";
  if (typeof value === "string") return escapeText(value);
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  if (Array.isArray(value)) return "[" + value.map(dumpJson).join(", ") + "]";
  const entries = Object.entries(value as Record<string, unknown>);
  return "{" + entries.map(([key, item]) => escapeText(key) + ": " + dumpJson(item)).join(", ") + "}";
}

function dumpedLength(value: unknown): number {
  return dumpJson(value).length;
}

export { dumpJson, dumpedLength, formatValue };
