// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Zapis JSON w formacie `json.dumps` Pythona, aby pliki stanu i odciski wywołań miały identyczną
// postać: separatory `, ` i `: `, znaki spoza ASCII bez ucieczki, opcjonalne sortowanie kluczy.
// Liczba całkowita zapisana jako 1.0 jest zapisywana jak całkowita, bo po odczycie JSON są nieodróżnialne.

/** Porównuje napisy w kolejności punktów kodowych, tak jak sortowanie kluczy w Pythonie. */
function compareCodePoints(left: string, right: string): number {
  const a = Array.from(left);
  const b = Array.from(right);
  const shared = Math.min(a.length, b.length);
  for (let index = 0; index < shared; index++) {
    const difference = (a[index]?.codePointAt(0) ?? 0) - (b[index]?.codePointAt(0) ?? 0);
    if (difference !== 0) return difference;
  }
  return a.length - b.length;
}

function pythonNumber(value: number): string {
  if (Number.isNaN(value)) return "NaN";
  if (value === Number.POSITIVE_INFINITY) return "Infinity";
  if (value === Number.NEGATIVE_INFINITY) return "-Infinity";
  if (Number.isSafeInteger(value)) return String(value);
  if (Number.isInteger(value)) return BigInt(value).toString();
  if (Math.abs(value) >= 1e-4) return String(value);
  const [mantissa = "0", exponent = "0"] = value.toExponential().split("e");
  const power = Number(exponent);
  return mantissa + "e" + (power < 0 ? "-" : "+") + String(Math.abs(power)).padStart(2, "0");
}

function pythonString(text: string, ensureAscii: boolean): string {
  const quoted = JSON.stringify(text);
  if (!ensureAscii) return quoted;
  return quoted.replace(/[\u0080-\uffff]/g, (unit) => "\\u" + unit.charCodeAt(0).toString(16).padStart(4, "0"));
}

/** Zapisuje wartość jak `json.dumps`; wartość nieserializowalna trafia jako tekst. */
function pythonJson(value: unknown, sortKeys = false, ensureAscii = false): string {
  if (value === null || value === undefined) return "null";
  if (typeof value === "boolean") return value ? "true" : "false";
  if (typeof value === "number") return pythonNumber(value);
  if (typeof value === "string") return pythonString(value, ensureAscii);
  if (Array.isArray(value)) return "[" + value.map((item) => pythonJson(item, sortKeys, ensureAscii)).join(", ") + "]";
  if (typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>);
    if (sortKeys) entries.sort(([left], [right]) => compareCodePoints(left, right));
    const members = entries.map(([key, item]) => pythonString(key, ensureAscii) + ": " + pythonJson(item, sortKeys, ensureAscii));
    return "{" + members.join(", ") + "}";
  }
  return pythonString(String(value), ensureAscii);
}

/** Wariant z wcięciem: element w osobnym wierszu, separator `,` bez spacji, puste `[]` i `{}`. */
function pythonJsonPretty(value: unknown, indent = 1, ensureAscii = false, level = 0): string {
  const inner = "\n" + " ".repeat(indent * (level + 1));
  const outer = "\n" + " ".repeat(indent * level);
  if (Array.isArray(value)) {
    if (value.length === 0) return "[]";
    return "[" + inner + value.map((item) => pythonJsonPretty(item, indent, ensureAscii, level + 1)).join("," + inner) + outer + "]";
  }
  if (typeof value === "object" && value !== null) {
    const entries = Object.entries(value as Record<string, unknown>);
    if (entries.length === 0) return "{}";
    const members = entries.map(([key, item]) => pythonJson(key, false, ensureAscii) + ": " + pythonJsonPretty(item, indent, ensureAscii, level + 1));
    return "{" + inner + members.join("," + inner) + outer + "}";
  }
  return pythonJson(value, false, ensureAscii);
}

export { compareCodePoints, pythonJson, pythonJsonPretty };
