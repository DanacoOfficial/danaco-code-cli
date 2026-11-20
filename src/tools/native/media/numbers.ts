// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0

const UNITS = ["zero", "jeden", "dwa", "trzy", "cztery", "pięć", "sześć", "siedem", "osiem", "dziewięć", "dziesięć", "jedenaście", "dwanaście", "trzynaście", "czternaście", "piętnaście", "szesnaście", "siedemnaście", "osiemnaście", "dziewiętnaście"];
const TENS = ["", "", "dwadzieścia", "trzydzieści", "czterdzieści", "pięćdziesiąt", "sześćdziesiąt", "siedemdziesiąt", "osiemdziesiąt", "dziewięćdziesiąt"];
const HUNDREDS = ["", "sto", "dwieście", "trzysta", "czterysta", "pięćset", "sześćset", "siedemset", "osiemset", "dziewięćset"];
/** Nazwy rzędów wielkości: liczba pojedyncza, mianownik liczby mnogiej, dopełniacz liczby mnogiej. */
const GROUPS: ReadonlyArray<readonly [string, string, string]> = [["", "", ""], ["tysiąc", "tysiące", "tysięcy"], ["milion", "miliony", "milionów"], ["miliard", "miliardy", "miliardów"]];
const MAX_DIGITS = 12;

function belowThousand(value: number): string[] {
  const words: string[] = [];
  const hundreds = HUNDREDS[Math.floor(value / 100)] ?? "";
  if (hundreds !== "") words.push(hundreds);
  const rest = value % 100;
  if (rest >= 20) {
    words.push(TENS[Math.floor(rest / 10)] ?? "");
    if (rest % 10 > 0) words.push(UNITS[rest % 10] ?? "");
  } else if (rest > 0) words.push(UNITS[rest] ?? "");
  return words;
}

function groupName(value: number, group: readonly [string, string, string]): string {
  if (value === 1) return group[0];
  const units = value % 10;
  const teens = value % 100 >= 12 && value % 100 <= 14;
  return units >= 2 && units <= 4 && !teens ? group[1] : group[2];
}

/** Liczebnik główny po polsku; liczby dłuższe niż 12 cyfr są odczytywane cyfra po cyfrze. */
function numberWords(digits: string): string {
  const clean = digits.replace(/^0+(?=\d)/, "");
  if (clean.length > MAX_DIGITS) return digitWords(clean);
  if (/^0+$/.test(clean)) return "zero";
  const words: string[] = [];
  const padded = clean.padStart(MAX_DIGITS, "0");
  for (let index = 0; index < GROUPS.length; index += 1) {
    const value = Number(padded.slice(index * 3, index * 3 + 3));
    const group = GROUPS[GROUPS.length - 1 - index] ?? GROUPS[0]!;
    if (value === 0) continue;
    if (!(value === 1 && group[0] !== "")) words.push(...belowThousand(value));
    const name = groupName(value, group);
    if (name !== "") words.push(name);
  }
  return words.join(" ");
}

function digitWords(digits: string): string {
  return [...digits].map((digit) => UNITS[Number(digit)] ?? "").join(" ");
}

/** Zamienia zapisy liczbowe i znaki walut na słowa. */
function expandNumbers(text: string): string {
  return text
    .replace(/(\d)[  ](?=\d{3}\b)/g, "$1")
    .replace(/(\d+)[,.](\d+)/g, (_match, whole: string, fraction: string) => numberWords(whole) + " przecinek " + (fraction.length <= 2 && !fraction.startsWith("0") ? numberWords(fraction) : digitWords(fraction)))
    .replace(/(\d)\s?zł(?!\p{L})/gu, "$1 złotych")
    .replace(/\d+/g, (digits) => numberWords(digits))
    .replace(/%/g, " procent ")
    .replace(/€/g, " euro ")
    .replace(/\$/g, " dolarów ")
    .replace(/&/g, " i ")
    .replace(/\+/g, " plus ")
    .replace(/=/g, " równa się ");
}

export { digitWords, expandNumbers, numberWords };
