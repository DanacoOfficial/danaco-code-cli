// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: language (sektor narzędzi natywnych mediów Danaco Code).
// Odpowiedzialność: moduł rozpoznaje język fragmentu tekstu, na przykład wyniku transkrypcji,
//   na podstawie udziału charakterystycznych słów funkcyjnych wśród wszystkich słów tekstu.
// Zależności: moduł nie importuje innych modułów.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

/** Najczęstsze słowa funkcyjne języków rozpoznawanych w tekście transkrypcji. */
const PROFILES: Record<string, readonly string[]> = {
  pl: ["i", "w", "nie", "na", "to", "się", "że", "z", "do", "jest", "jak", "ale", "po", "co", "tak", "za", "od", "czy", "dla", "przez", "był", "są", "tego", "może", "już", "tylko", "bardzo", "oraz"],
  en: ["the", "and", "of", "to", "in", "is", "that", "it", "for", "was", "on", "with", "as", "are", "this", "be", "at", "have", "not", "you", "from", "but", "they", "which", "we", "can"],
  de: ["der", "die", "und", "das", "ist", "nicht", "ein", "eine", "zu", "den", "mit", "von", "auf", "für", "sich", "des", "dem", "auch", "es", "ich", "wir", "sie", "wird", "sind", "oder"],
  fr: ["le", "la", "les", "et", "des", "est", "un", "une", "que", "pour", "dans", "qui", "pas", "sur", "au", "avec", "ce", "il", "ne", "du", "nous", "vous", "sont", "mais", "ou"],
  es: ["el", "la", "los", "las", "y", "de", "que", "en", "un", "una", "es", "por", "con", "para", "no", "se", "del", "al", "como", "más", "pero", "sus", "este", "son", "muy"],
  it: ["il", "la", "le", "di", "che", "è", "un", "una", "per", "non", "con", "del", "della", "sono", "ma", "come", "più", "anche", "gli", "nel", "questo", "si", "ha", "dei", "io"],
  cs: ["a", "se", "na", "je", "že", "v", "to", "ale", "jako", "pro", "tak", "by", "jsem", "byl", "jsou", "nebo", "už", "jen", "když", "si", "ve", "být", "které", "také", "než"],
  ru: ["и", "в", "не", "на", "что", "я", "с", "он", "как", "это", "по", "но", "они", "мы", "к", "у", "из", "за", "от", "то", "все", "так", "его", "только", "или", "был", "для", "же", "бы", "есть"],
  uk: ["і", "й", "в", "не", "на", "що", "я", "з", "він", "як", "це", "по", "але", "вони", "ми", "до", "у", "із", "за", "від", "то", "все", "так", "його", "тільки", "або", "та", "є", "був", "для", "чи", "які", "при", "також"],
};
/** Stała zawiera litery używane wyłącznie w piśmie ukraińskim, które odróżniają je od rosyjskiego. */
const UKRAINIAN_LETTERS = /[іїєґ]/gu;
/** Stała zawiera litery używane wyłącznie w piśmie rosyjskim, które odróżniają je od ukraińskiego. */
const RUSSIAN_LETTERS = /[ыэъё]/gu;
/** Stała określa minimalną liczbę słów wymaganą do podjęcia próby rozpoznania języka. */
const MIN_WORDS = 3;

/**
 * Interfejs opisuje wynik rozpoznania języka tekstu. Pole `language` zawiera kod rozpoznanego języka albo wartość
 * `und`, a pole `share` udział słów funkcyjnych tego języka wśród wszystkich słów tekstu.
 */
interface LanguageGuess {
  /** Kod języka albo `und`, gdy tekst nie daje podstaw do rozstrzygnięcia. */
  language: string;
  /** Pole zawiera udział słów funkcyjnych wskazanego języka wśród słów tekstu, od 0 do 1. */
  share: number;
}

/**
 * Rozpoznaje język tekstu na podstawie udziału charakterystycznych słów funkcyjnych.
 *
 * Tekst zostaje podzielony na słowa, a dla każdego obsługiwanego profilu języka obliczany jest
 * udział słów należących do jego zbioru słów funkcyjnych. Zwracany jest język o najwyższym udziale,
 * o ile udział ten osiąga przyjęty próg.
 *
 * @param text Tekst poddawany analizie.
 * @returns Rozpoznany język wraz z udziałem słów funkcyjnych albo wartość `und` z udziałem zero.
 */
function detectLanguage(text: string): LanguageGuess {
  const words = text.toLowerCase().match(/\p{L}+/gu) ?? [];
  if (words.length < MIN_WORDS) return { language: "und", share: 0 };
  let best: LanguageGuess = { language: "und", share: 0 };
  for (const [language, profile] of Object.entries(PROFILES)) {
    const hits = words.filter((word) => profile.includes(word)).length;
    const share = hits / words.length;
    if (share > best.share) best = { language, share };
  }
  if (best.share < 0.05) return { language: "und", share: 0 };
  const share = Math.round(best.share * 100) / 100;
  if (best.language !== "ru" && best.language !== "uk") return { language: best.language, share };
  const lowered = text.toLowerCase();
  const ukrainian = (lowered.match(UKRAINIAN_LETTERS) ?? []).length;
  const russian = (lowered.match(RUSSIAN_LETTERS) ?? []).length;
  return { language: ukrainian > russian ? "uk" : russian > ukrainian ? "ru" : best.language, share };
}

export { detectLanguage };
export type { LanguageGuess };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
