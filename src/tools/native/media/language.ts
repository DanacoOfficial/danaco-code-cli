// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0

/** Najczęstsze słowa funkcyjne języków rozpoznawanych w tekście transkrypcji. */
const PROFILES: Record<string, readonly string[]> = {
  pl: ["i", "w", "nie", "na", "to", "się", "że", "z", "do", "jest", "jak", "ale", "po", "co", "tak", "za", "od", "czy", "dla", "przez", "był", "są", "tego", "może", "już", "tylko", "bardzo", "oraz"],
  en: ["the", "and", "of", "to", "in", "is", "that", "it", "for", "was", "on", "with", "as", "are", "this", "be", "at", "have", "not", "you", "from", "but", "they", "which", "we", "can"],
  de: ["der", "die", "und", "das", "ist", "nicht", "ein", "eine", "zu", "den", "mit", "von", "auf", "für", "sich", "des", "dem", "auch", "es", "ich", "wir", "sie", "wird", "sind", "oder"],
  fr: ["le", "la", "les", "et", "des", "est", "un", "une", "que", "pour", "dans", "qui", "pas", "sur", "au", "avec", "ce", "il", "ne", "du", "nous", "vous", "sont", "mais", "ou"],
  es: ["el", "la", "los", "las", "y", "de", "que", "en", "un", "una", "es", "por", "con", "para", "no", "se", "del", "al", "como", "más", "pero", "sus", "este", "son", "muy"],
  it: ["il", "la", "le", "di", "che", "è", "un", "una", "per", "non", "con", "del", "della", "sono", "ma", "come", "più", "anche", "gli", "nel", "questo", "si", "ha", "dei", "io"],
  cs: ["a", "se", "na", "je", "že", "v", "to", "ale", "jako", "pro", "tak", "by", "jsem", "byl", "jsou", "nebo", "už", "jen", "když", "si", "ve", "být", "které", "také", "než"],
};
const MIN_WORDS = 3;

interface LanguageGuess {
  /** Kod języka albo `und`, gdy tekst nie daje podstaw do rozstrzygnięcia. */
  language: string;
  /** Udział słów funkcyjnych wskazanego języka wśród słów tekstu, od 0 do 1. */
  share: number;
}

/** Rozpoznaje język tekstu po słowach funkcyjnych. */
function detectLanguage(text: string): LanguageGuess {
  const words = text.toLowerCase().match(/\p{L}+/gu) ?? [];
  if (words.length < MIN_WORDS) return { language: "und", share: 0 };
  let best: LanguageGuess = { language: "und", share: 0 };
  for (const [language, profile] of Object.entries(PROFILES)) {
    const hits = words.filter((word) => profile.includes(word)).length;
    const share = hits / words.length;
    if (share > best.share) best = { language, share };
  }
  return best.share >= 0.05 ? { language: best.language, share: Math.round(best.share * 100) / 100 } : { language: "und", share: 0 };
}

export { detectLanguage };
export type { LanguageGuess };
