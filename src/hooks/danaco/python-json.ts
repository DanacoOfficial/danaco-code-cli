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

// --- Zapis wartości ---
/**
 * Zapisuje wartość w formacie `json.dumps(wartość, ensure_ascii=False)`. Przy `sortKeys` klucze
 * obiektów są sortowane; wartość nieserializowalna jest zapisywana jako jej postać tekstowa.
 */
function pythonJson(value: unknown, sortKeys = false): string {
  if (value === null || value === undefined) return "null";
  if (typeof value === "boolean") return value ? "true" : "false";
  if (typeof value === "number") return pythonNumber(value);
  if (typeof value === "string") return JSON.stringify(value);
  if (Array.isArray(value)) return "[" + value.map((item) => pythonJson(item, sortKeys)).join(", ") + "]";
  if (typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>);
    if (sortKeys) entries.sort(([left], [right]) => compareCodePoints(left, right));
    return "{" + entries.map(([key, item]) => JSON.stringify(key) + ": " + pythonJson(item, sortKeys)).join(", ") + "}";
  }
  return JSON.stringify(String(value));
}

export { compareCodePoints, pythonJson };
