// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: text (grupa programów katalogu Danaco Code).
// Odpowiedzialność: moduł udostępnia funkcje pomocnicze przetwarzania tekstu wspólne dla grupy
//   programów katalogu: normalizację znaków, wyodrębnianie słów zapytania, skracanie oraz
//   formatowanie tekstu, formatowanie rozmiaru i czasu trwania, cytowanie argumentów powłoki,
//   translację wzorców nazw plików na wyrażenia regularne oraz dobór form liczby mnogiej.
// Zależności: moduł korzysta wyłącznie ze standardowych mechanizmów środowiska wykonawczego.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

/**
 * Sprowadza tekst do postaci znormalizowanej złożonej z małych liter pozbawionych znaków
 * diakrytycznych. Litera „ł” jest zastępowana literą „l”, a pozostałe znaki są rozkładane
 * normalizacją NFKD i oczyszczane ze znaków łączących, dzięki czemu zapis „dźwięk” odpowiada
 * zapisowi „dzwiek”.
 *
 * @param text Tekst wejściowy w dowolnym rejestrze i z dowolną diakrytyką.
 * @returns Tekst złożony z małych liter pozbawionych znaków diakrytycznych.
 */
function fold(text: string): string {
  return text
    .toLowerCase()
    .replaceAll("ł", "l")
    .normalize("NFKD")
    .replace(/\p{M}/gu, "");
}

const STOP_WORDS = new Set(["a", "i", "o", "w", "z", "ze", "we", "na", "do", "od", "po", "dla", "sie", "oraz", "the", "of", "to", "for", "and"]);

/**
 * Wyodrębnia słowa zapytania w postaci znormalizowanej, bez powtórzeń. Spójniki oraz przyimki
 * z listy słów nieznaczących są pomijane, o ile po ich usunięciu pozostaje przynajmniej jedno
 * słowo; w przeciwnym razie zwracany jest pełny zbiór słów zapytania.
 *
 * @param query Tekst zapytania wyszukiwania.
 * @returns Lista unikatowych słów znaczących po złożeniu znaków.
 */
function queryWords(query: string): string[] {
  const words = [...new Set(fold(query).split(/\s+/).filter((word) => word !== ""))];
  const meaningful = words.filter((word) => !STOP_WORDS.has(word));
  return meaningful.length > 0 ? meaningful : words;
}

/**
 * Skraca tekst do jednego wiersza o długości nieprzekraczającej zadanego limitu, ucinając go na
 * granicy słowa i dodając znak wielokropka, gdy tekst został skrócony. Wielokrotne odstępy są
 * wcześniej zwijane do pojedynczej spacji.
 *
 * @param text Tekst wejściowy, także wielowierszowy.
 * @param limit Najwyższa dopuszczalna długość wyniku w znakach.
 * @returns Tekst w jednym wierszu, skrócony na granicy słowa, gdy przekraczał limit.
 */
function clip(text: string, limit: number): string {
  const flat = text.split(/\s+/).filter((part) => part !== "").join(" ");
  if (flat.length <= limit) return flat;
  const cut = flat.slice(0, Math.max(limit - 1, 1));
  const space = cut.lastIndexOf(" ");
  if (space < Math.floor(limit / 2)) return cut + "…";
  return cut.slice(0, space).replace(/[ ,;:—-]+$/, "") + "…";
}

/**
 * Zwraca pierwsze zdanie tekstu, rozpoznane po znaku kończącym zdanie, po którym następuje
 * odstęp. Wielokrotne odstępy są wcześniej zwijane do pojedynczej spacji.
 *
 * @param text Tekst wejściowy, także wielowierszowy.
 * @returns Pierwsze zdanie tekstu albo cały tekst, gdy nie zawiera granicy zdania.
 */
function firstSentence(text: string): string {
  const flat = text.split(/\s+/).filter((part) => part !== "").join(" ");
  return flat.split(/(?<=[.!?])\s/, 1)[0] ?? flat;
}

/**
 * Formatuje rozmiar wyrażony w bajtach do zapisu zwięzłego z jednostką dobraną do rzędu wielkości
 * (B, kB, MB albo GB). Separatorem dziesiętnym jest przecinek zgodnie z konwencją polską.
 *
 * @param size Rozmiar wyrażony w bajtach.
 * @returns Rozmiar w zapisie zwięzłym wraz z jednostką.
 */
function humanSize(size: number): string {
  if (size < 1000) return String(size) + " B";
  if (size < 1_000_000) return (size / 1000).toFixed(0) + " kB";
  if (size < 1_000_000_000) return (size / 1e6).toFixed(1).replace(".", ",") + " MB";
  return (size / 1e9).toFixed(1).replace(".", ",") + " GB";
}

/**
 * Formatuje czas trwania podany w milisekundach jako liczbę sekund z jednym miejscem po przecinku
 * oraz jednostką sekundy.
 *
 * @param durationMs Czas trwania wyrażony w milisekundach.
 * @returns Czas trwania w sekundach w zapisie zwięzłym.
 */
function seconds(durationMs: number): string {
  return (durationMs / 1000).toFixed(1).replace(".", ",") + " s";
}

/**
 * Ujmuje wartość w apostrofy w sposób bezpieczny dla powłoki, poprzedzając wewnętrzne apostrofy
 * sekwencją zamykającą i otwierającą cytowanie. Wynik można bezpiecznie wstawić do polecenia
 * powłoki jako pojedynczy argument.
 *
 * @param value Wartość przeznaczona do wstawienia do polecenia powłoki.
 * @returns Wartość ujęta w apostrofy, odporna na interpretację przez powłokę.
 */
function quote(value: string): string {
  return "'" + value.replaceAll("'", "'\\''") + "'";
}

/**
 * Przekształca wzorzec nazw plików zapisany w składni glob na równoważne wyrażenie regularne.
 * Sekwencja „**” dopasowuje dowolną liczbę znaków wraz z separatorami ścieżki, znak „*” dowolny
 * ciąg bez separatora, a znak „?” pojedynczy znak bez separatora; pozostałe znaki są traktowane
 * dosłownie.
 *
 * @param glob Wzorzec nazw plików w składni glob.
 * @returns Wyrażenie regularne dopasowujące w całości nazwy zgodne z wzorcem.
 */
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

/**
 * Wybiera poprawną formę gramatyczną rzeczownika zależnie od liczby, zgodnie z zasadami języka
 * polskiego dla liczebników: forma pojedyncza, forma małej mnogości oraz forma dopełniacza
 * mnogiego.
 *
 * @param count Liczba określająca wybór formy.
 * @param one Forma dla liczby jeden.
 * @param few Forma dla liczb zakończonych cyfrą od dwóch do czterech poza zakresem nastek.
 * @param many Forma dopełniacza mnogiego dla pozostałych liczb.
 * @returns Forma rzeczownika dopasowana do podanej liczby.
 */
function plural(count: number, one: string, few: string, many: string): string {
  if (count === 1) return one;
  const unit = count % 10;
  const tens = count % 100;
  return unit >= 2 && unit <= 4 && (tens < 12 || tens > 14) ? few : many;
}

export { fold, queryWords, clip, firstSentence, humanSize, seconds, quote, globPattern, plural };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
