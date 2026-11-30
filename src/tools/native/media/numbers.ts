// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: numbers (sektor narzędzi natywnych mediów Danaco Code).
// Odpowiedzialność: moduł zamienia zapisy liczbowe oraz znaki walut i operatorów w tekście na
//   polskie liczebniki i wyrażenia słowne, przygotowując tekst do syntezy mowy; obsługuje
//   liczebniki główne z poprawną odmianą rzędów wielkości oraz odczyt cyfra po cyfrze.
// Zależności: moduł nie importuje innych modułów.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

const UNITS = ["zero", "jeden", "dwa", "trzy", "cztery", "pięć", "sześć", "siedem", "osiem", "dziewięć", "dziesięć", "jedenaście", "dwanaście", "trzynaście", "czternaście", "piętnaście", "szesnaście", "siedemnaście", "osiemnaście", "dziewiętnaście"];
const TENS = ["", "", "dwadzieścia", "trzydzieści", "czterdzieści", "pięćdziesiąt", "sześćdziesiąt", "siedemdziesiąt", "osiemdziesiąt", "dziewięćdziesiąt"];
const HUNDREDS = ["", "sto", "dwieście", "trzysta", "czterysta", "pięćset", "sześćset", "siedemset", "osiemset", "dziewięćset"];
/** Nazwy rzędów wielkości: liczba pojedyncza, mianownik liczby mnogiej, dopełniacz liczby mnogiej. */
const GROUPS: ReadonlyArray<readonly [string, string, string]> = [["", "", ""], ["tysiąc", "tysiące", "tysięcy"], ["milion", "miliony", "milionów"], ["miliard", "miliardy", "miliardów"]];
const MAX_DIGITS = 12;

/**
 * Zapisuje słownie liczbę mniejszą niż tysiąc jako uporządkowaną listę słów.
 *
 * @param value Liczba z zakresu od zera do dziewięćset dziewięćdziesięciu dziewięciu.
 * @returns Lista słów składających się na zapis liczebnika, bez elementów pustych.
 */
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

/**
 * Dobiera poprawną formę fleksyjną nazwy rzędu wielkości zależnie od liczby grup.
 *
 * @param value Liczba grup danego rzędu wielkości.
 * @param group Trzyelementowa krotka form: liczba pojedyncza, mianownik oraz dopełniacz liczby
 *   mnogiej.
 * @returns Nazwa rzędu wielkości w formie zgodnej z liczbą grup.
 */
function groupName(value: number, group: readonly [string, string, string]): string {
  if (value === 1) return group[0];
  const units = value % 10;
  const teens = value % 100 >= 12 && value % 100 <= 14;
  return units >= 2 && units <= 4 && !teens ? group[1] : group[2];
}

/**
 * Zapisuje słownie polski liczebnik główny odpowiadający ciągowi cyfr.
 *
 * Liczby o długości przekraczającej dwanaście cyfr są odczytywane cyfra po cyfrze. Wiodące zera
 * są usuwane, a ciąg złożony wyłącznie z zer daje słowo oznaczające zero.
 *
 * @param digits Ciąg cyfr dziesiętnych reprezentujący liczbę całkowitą bez znaku.
 * @returns Słowny zapis liczebnika, z poszczególnymi słowami oddzielonymi pojedynczą spacją.
 */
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

/**
 * Odczytuje ciąg cyfr pojedynczo, zamieniając każdą cyfrę na jej nazwę słowną.
 *
 * @param digits Ciąg cyfr dziesiętnych.
 * @returns Słowny zapis kolejnych cyfr oddzielonych pojedynczą spacją.
 */
function digitWords(digits: string): string {
  return [...digits].map((digit) => UNITS[Number(digit)] ?? "").join(" ");
}

/**
 * Zamienia zapisy liczbowe oraz znaki walut i operatorów w tekście na ich odpowiedniki słowne.
 *
 * Funkcja usuwa separatory tysięcy, odczytuje ułamki dziesiętne wraz ze słowem rozdzielającym
 * oraz zamienia symbole waluty, procentu i podstawowych operatorów na pełne wyrażenia słowne.
 *
 * @param text Tekst źródłowy zawierający zapisy liczbowe oraz znaki walut i operatorów.
 * @returns Tekst, w którym zapisy liczbowe i znaki zostały zastąpione wyrażeniami słownymi.
 */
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

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
