// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// -----------------------------------------------------------------------------
// Moduł: gateway/local/json-format (sektor bramy Danaco Code).
// Odpowiedzialność: moduł serializuje wartości do postaci tekstowej zgodnej z formatem wpisów
//   dziennika bramy, odwzorowując konwencję znaną z biblioteki standardowej języka Python:
//   wartości puste jako `None`, wartości logiczne jako `True` oraz `False`, separatory `, ` i
//   `: ` w strukturach złożonych, a znaki spoza zakresu ASCII jako sekwencje ucieczki `\u`.
// Zależności: brak zależności zewnętrznych.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

/**
 * Ujmuje tekst w cudzysłów w stylu literału łańcuchowego języka Python, dobierając znak cudzysłowu
 * i poprzedzając znakiem ucieczki cudzysłów, odwrotny ukośnik oraz znaki sterujące nowego wiersza,
 * powrotu karetki i tabulacji.
 *
 * @param text Tekst źródłowy do ujęcia w cudzysłów.
 * @returns Reprezentacja tekstowa ujęta w cudzysłów wraz z zastosowanymi znakami ucieczki.
 */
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

/**
 * Formatuje wartość zagnieżdżoną wewnątrz struktury złożonej, ujmując łańcuch znaków w cudzysłów,
 * a pozostałe rodzaje wartości przekazując do procedury `formatValue`.
 *
 * @param value Wartość zagnieżdżona do sformatowania.
 * @returns Reprezentacja tekstowa wartości zagnieżdżonej.
 */
function formatNested(value: unknown): string {
  return typeof value === "string" ? quoteText(value) : formatValue(value);
}

/**
 * Formatuje dowolną wartość do postaci tekstowej zgodnej z konwencją dziennika bramy. Wartości
 * puste zwracane są jako `None`, wartości logiczne jako `True` oraz `False`, łańcuchy znaków bez
 * dodatkowego cudzysłowu, a tablice i obiekty jako struktury z elementami rozdzielonymi separatorem.
 *
 * @param value Wartość do sformatowania.
 * @returns Reprezentacja tekstowa wartości.
 */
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

/**
 * Koduje tekst jako literał łańcuchowy JSON, poprzedzając znakiem ucieczki cudzysłów, odwrotny
 * ukośnik oraz znaki sterujące, a znaki spoza drukowalnego zakresu ASCII zapisując jako sekwencje
 * ucieczki `\u` z czterocyfrowym kodem szesnastkowym.
 *
 * @param text Tekst źródłowy do zakodowania.
 * @returns Literał łańcuchowy JSON ujęty w cudzysłów podwójny.
 */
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

/**
 * Zwraca długość tekstową serializacji JSON wartości, czyli liczbę znaków, jaką zajęłaby wartość
 * po zapisaniu procedurą `dumpJson`. Procedura służy do pomiaru rozmiaru wpisu bez utrwalania jego
 * treści.
 *
 * @param value Wartość, której długość serializacji jest mierzona.
 * @returns Liczba znaków serializacji JSON wartości.
 */
function dumpedLength(value: unknown): number {
  return dumpJson(value).length;
}

export { dumpJson, dumpedLength, formatValue };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
