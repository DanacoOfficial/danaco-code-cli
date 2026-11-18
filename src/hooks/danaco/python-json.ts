// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł zapisu JSON w formacie `json.dumps` Pythona. Odpowiada za identyczną postać plików stanu
// i odcisków wywołań: separatory `, ` i `: `, znaki spoza ASCII bez ucieczki, opcjonalne sortowanie
// kluczy. Liczba całkowita o wartości zmiennoprzecinkowej (np. 1.0) jest zapisywana jak całkowita,
// bo po odczycie JSON w silniku nie da się ich odróżnić.

// --- Porównanie kluczy i zapis liczb ---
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

/** Zapisuje liczbę jak Python: małe ułamki w notacji wykładniczej z dwucyfrowym wykładnikiem. */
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

// --- Zapis napisu i wartości ---
/** Zapisuje napis; przy `ensureAscii` znaki spoza ASCII jako `\uXXXX`, jak domyślnie w Pythonie. */
function pythonString(text: string, ensureAscii: boolean): string {
  const quoted = JSON.stringify(text);
  if (!ensureAscii) return quoted;
  return quoted.replace(/[\u0080-\uffff]/g, (unit) => "\\u" + unit.charCodeAt(0).toString(16).padStart(4, "0"));
}

/**
 * Zapisuje wartość w formacie `json.dumps`. Przy `sortKeys` klucze obiektów są sortowane, przy
 * `ensureAscii` znaki spoza ASCII dostają ucieczkę; wartość nieserializowalna jest zapisywana
 * jako jej postać tekstowa.
 */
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

export { compareCodePoints, pythonJson };
