// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0

import { expandNumbers } from "./numbers.ts";

/** Głoska w zapisie IPA; `yields` oznacza „w” i „rz”, które ubezdźwięczniają się po głosce bezdźwięcznej. */
interface Unit {
  s: string;
  yields?: boolean;
  /** Głoska z litery „ł”: zanika między spółgłoskami. */
  liquid?: boolean;
}

interface Scan {
  units: Unit[];
  length: number;
}

const VOWEL_LETTERS = "aeiouyóąę";
/** Początki zapisu samogłosek; „Ą” i „Ę” oznaczają samogłoski nosowe przed rozstrzygnięciem wymowy. */
const VOWEL_SOUNDS = "aɛiɔuɨĄĘ";
const PLAIN: Record<string, string> = {
  a: "a", e: "ɛ", i: "i", o: "ɔ", u: "u", ó: "u", y: "ɨ", ą: "Ą", ę: "Ę",
  b: "b", c: "ts", ć: "tɕ", d: "d", f: "f", g: "ɡ", h: "x", j: "j", k: "k", l: "l", m: "m", n: "n", ń: "ɲ",
  p: "p", q: "k", r: "r", s: "s", ś: "ɕ", t: "t", v: "v", z: "z", ź: "ʑ", ż: "ʒ",
};
/** Dwuznaki; „dz” ma zapis zgodny z danymi uczącymi głosów. */
const DIGRAPHS: ReadonlyArray<readonly [string, string]> = [["dź", "dʑ"], ["dż", "dʒ"], ["dz", "dʑ"], ["ch", "x"], ["cz", "tʃ"], ["sz", "ʃ"], ["rz", "ʒ"]];
/** Spółgłoski zmiękczane przez następującą literę „i”. */
const SOFT: ReadonlyArray<readonly [string, string]> = [["dz", "dʑ"], ["c", "tɕ"], ["s", "ɕ"], ["z", "ʑ"], ["n", "ɲ"]];
/** Spółgłoska przed „i” i samogłoską: litera „i” oznacza zmiękczenie albo głoskę „j”. */
const GLIDE: Record<string, string> = { p: "pʲ", b: "b j", m: "mʲ", w: "vʲ", f: "f j", k: "kʲ", g: "ɡʲ", h: "x j", l: "l j", r: "r j", t: "t j", d: "d j" };
/** Spółgłoska przed „i” będącym samogłoską sylaby. */
const BEFORE_I: Record<string, string> = { b: "bʲ", g: "ɡʲ", t: "tʲ", d: "dʲ", h: "ç" };
const DEVOICED: Record<string, string> = { b: "p", d: "t", ɡ: "k", v: "f", z: "s", ʒ: "ʃ", ʑ: "ɕ", dʑ: "tɕ", dʒ: "tʃ" };
const VOICED: Record<string, string> = Object.fromEntries(Object.entries(DEVOICED).map(([voiced, voiceless]) => [voiceless, voiced]));
const VOICELESS_ONLY: readonly string[] = ["x", "ts", "ç"];
/** Wyrazy bez akcentu własnego. */
const STRESSLESS: readonly string[] = ["się", "to", "i", "a", "o", "u", "na", "do", "od", "po", "za", "ze", "we", "że", "by", "no", "mi", "ci", "go", "mu", "je", "ją", "ich", "im", "nad", "pod", "przy", "przed", "dla", "ku", "czy"];
/** Przyimki zachowujące dźwięczność przed samogłoską i spółgłoską półotwartą. */
const PREPOSITIONS: readonly string[] = ["w", "z", "od", "pod", "nad", "przed", "bez", "przez", "spod", "znad", "sprzed"];
const ANTEPENULT = /(?:[iy]k(?:a|i|ę|ą|o|u|iem|ach|ami|om)|(?:li|ły)(?:śmy|ście))$/;
const LETTER_NAMES: Record<string, string> = {
  b: "be", c: "ce", d: "de", f: "ef", g: "gie", h: "ha", j: "jot", k: "ka", l: "el", m: "em", n: "en", p: "pe", q: "ku", r: "er", s: "es", t: "te", v: "fał", w: "wu", x: "iks", z: "zet", ł: "eł", ń: "eń", ś: "eś", ć: "cie", ź: "ziet", ż: "żet",
};
const SENTENCE_LIMIT = 280;

function isVowelLetter(letter: string | undefined): boolean {
  return letter !== undefined && letter !== "" && VOWEL_LETTERS.includes(letter);
}

function isVowel(unit: Unit | undefined): boolean {
  return unit !== undefined && VOWEL_SOUNDS.includes(unit.s[0] ?? " ");
}

function units(text: string, flags: Partial<Unit> = {}): Unit[] {
  return text.split(" ").map((s) => ({ s, ...flags }));
}

function scanSoft(word: string, index: number): Scan | null {
  for (const [letters, soft] of SOFT) {
    if (!word.startsWith(letters + "i", index)) continue;
    const beforeVowel = isVowelLetter(word[index + letters.length + 1]);
    return { units: units(soft === "ɲ" && beforeVowel ? "ɲʲ" : soft), length: letters.length + (beforeVowel ? 1 : 0) };
  }
  return null;
}

function scanDigraph(word: string, index: number): Scan | null {
  for (const [letters, sound] of DIGRAPHS) {
    if (!word.startsWith(letters, index)) continue;
    if (letters === "rz" && /marz[nłl]/.test(word.slice(Math.max(0, index - 2), index + 3))) return null;
    if (letters === "ch" && word[index + 2] === "i") return isVowelLetter(word[index + 3]) ? { units: units("x j"), length: 3 } : { units: units("ç"), length: 2 };
    return { units: units(sound, letters === "rz" ? { yields: true } : {}), length: 2 };
  }
  return null;
}

function scanGlide(word: string, index: number): Scan | null {
  const letter = word[index] ?? "";
  if (word[index + 1] !== "i") return null;
  const beforeVowel = isVowelLetter(word[index + 2]);
  const sound = beforeVowel ? GLIDE[letter] : BEFORE_I[letter];
  if (sound === undefined) return null;
  return { units: units(sound, letter === "w" ? { yields: true } : {}), length: beforeVowel ? 2 : 1 };
}

/** Połączenia „au” i „eu” wymawiane jak dwugłoska w wyrazach zapożyczonych. */
function isDiphthong(word: string, index: number): boolean {
  const letter = word[index];
  if (word[index + 1] !== "u") return false;
  if (letter === "a") return !/^(?:na|za|prze|do|wy)u/.test(word);
  return letter === "e" && word[index - 1] !== "i" && !word.endsWith("eum") && !word.startsWith("eusz", index);
}

function scanPlain(word: string, index: number): Scan {
  const letter = word[index] ?? "";
  if (letter === "x") return { units: units("k s"), length: 1 };
  if (letter === "i" && index === 0 && isVowelLetter(word[1])) return { units: units("j"), length: 1 };
  if (isDiphthong(word, index)) return { units: units((PLAIN[letter] ?? "") + " w"), length: 2 };
  if (letter === "ł") return { units: units("w", { liquid: true }), length: 1 };
  if (letter === "w") return { units: units("v", { yields: true }), length: 1 };
  const sound = PLAIN[letter];
  return { units: sound === undefined ? [] : units(sound), length: 1 };
}

function scanWord(word: string): Unit[] {
  const found: Unit[] = [];
  let index = 0;
  while (index < word.length) {
    const scan = scanSoft(word, index) ?? scanDigraph(word, index) ?? scanGlide(word, index) ?? scanPlain(word, index);
    found.push(...scan.units);
    index += scan.length;
  }
  return found;
}

function base(unit: Unit): string {
  return unit.s.endsWith("ʲ") ? unit.s.slice(0, -1) : unit.s;
}

/** Dźwięczność spółgłoski właściwej; `null` dla samogłosek i spółgłosek półotwartych. */
function voicing(unit: Unit | undefined): boolean | null {
  if (unit === undefined) return null;
  const sound = base(unit);
  if (DEVOICED[sound] !== undefined) return true;
  return VOICED[sound] !== undefined || VOICELESS_ONLY.includes(sound) ? false : null;
}

function setVoicing(unit: Unit, voiced: boolean): void {
  const sound = base(unit);
  const changed = voiced ? VOICED[sound] : DEVOICED[sound];
  if (changed !== undefined) unit.s = changed + unit.s.slice(sound.length);
}

function dropLiquid(found: Unit[]): Unit[] {
  return found.filter((unit, index) => {
    if (unit.liquid !== true || index === 0 || isVowel(found[index - 1])) return true;
    return isVowel(found[index + 1]);
  });
}

/** Zapis samogłoski nosowej zależnie od następnej głoski. */
function nasal(vowel: string, next: Unit | undefined, final: boolean): string {
  if (next === undefined) return final && vowel === "ɛ" ? "ɛ" : vowel + "̃";
  const sound = base(next);
  if (sound === "p" || sound === "b") return vowel + " m";
  if (["tɕ", "dʑ", "ɕ", "ʑ"].includes(sound)) return vowel + " ɲ";
  if (["t", "d", "ts", "tʃ", "dʒ", "x"].includes(sound)) return vowel + " n";
  if (sound === "k" || sound === "ɡ") return vowel + " ŋ";
  return sound === "l" || sound === "w" ? vowel : vowel + "̃";
}

function resolveNasals(found: Unit[]): Unit[] {
  const resolved: Unit[] = [];
  found.forEach((unit, index) => {
    if (unit.s !== "Ą" && unit.s !== "Ę") resolved.push(unit);
    else resolved.push(...units(nasal(unit.s === "Ą" ? "ɔ" : "ɛ", found[index + 1], index === found.length - 1)));
  });
  resolved.forEach((unit, index) => {
    const next = resolved[index + 1];
    if (unit.s === "n" && next !== undefined && ["k", "ɡ"].includes(base(next))) unit.s = "ŋ";
  });
  return resolved;
}

/** Upodobnienie dźwięczności w grupie spółgłosek; `finalVoiced` ustala dźwięczność wygłosu. */
function assimilate(found: Unit[], finalVoiced: boolean | null): void {
  const last = found[found.length - 1];
  if (last !== undefined && finalVoiced !== null && voicing(last) !== null) setVoicing(last, finalVoiced);
  for (let index = found.length - 2; index >= 0; index -= 1) {
    const current = found[index]!;
    const next = found[index + 1]!;
    const left = voicing(current);
    const right = voicing(next);
    if (left === null || right === null) continue;
    if (next.yields === true && !left) setVoicing(next, false);
    else setVoicing(current, right);
  }
}

/** Dwie jednakowe zwarto-szczelinowe obok siebie wymawia się jak jedną. */
function mergeDoubles(found: Unit[]): Unit[] {
  return found.filter((unit, index) => !(["dʑ", "tɕ"].includes(unit.s) && found[index - 1]?.s === unit.s));
}

function stressIndex(word: string, found: Unit[]): number {
  const vowels: number[] = [];
  found.forEach((unit, index) => {
    if (isVowel(unit)) vowels.push(index);
  });
  if (vowels.length === 0 || STRESSLESS.includes(word)) return -1;
  if (vowels.length === 1) return vowels[0] ?? -1;
  const fromEnd = vowels.length >= 3 && ANTEPENULT.test(word) ? 3 : 2;
  return vowels[vowels.length - fromEnd] ?? -1;
}

function finalVoicing(word: string, next: Unit[] | undefined): boolean | null {
  const following = voicing(next?.[0]);
  if (PREPOSITIONS.includes(word)) return next === undefined || following === false ? false : null;
  return following === true;
}

/** Zamienia wyrazy jednej frazy na zapis IPA z akcentem; upodobnienia sięgają granic wyrazów. */
function phrasePhonemes(words: string[]): string[] {
  const scanned = words.map((word) => resolveNasals(dropLiquid(scanWord(word))));
  for (let index = scanned.length - 1; index >= 0; index -= 1) assimilate(scanned[index]!, finalVoicing(words[index]!, scanned[index + 1]));
  return scanned.map(mergeDoubles).map((found, index) => {
    const stressed = stressIndex(words[index]!, found);
    return found.map((unit, position) => (position === stressed ? "ˈ" : "") + unit.s).join("");
  });
}

/** Skrótowiec bez samogłosek jest odczytywany literami. */
function spellOut(token: string): string[] {
  const letters = token.toLowerCase();
  const acronym = token.length >= 2 && token.length <= 5 && token === token.toUpperCase() && ![...letters].some((letter) => isVowelLetter(letter));
  return acronym ? [...letters].map((letter) => LETTER_NAMES[letter] ?? letter) : [letters];
}

function sentencePhonemes(sentence: string): string {
  const tokens = sentence.match(/\p{L}+|[,.;:!?]/gu) ?? [];
  const parts: string[] = [];
  let phrase: string[] = [];
  const flush = (): void => {
    if (phrase.length > 0) parts.push(phrasePhonemes(phrase).filter((word) => word !== "").join(" "));
    phrase = [];
  };
  for (const token of tokens) {
    if (/\p{L}/u.test(token)) phrase.push(...spellOut(token));
    else {
      flush();
      if (parts.length > 0) parts[parts.length - 1] += token;
    }
  }
  flush();
  return parts.join(" ").trim();
}

/** Dzieli zdanie dłuższe niż limit w miejscach przecinków albo odstępów. */
function limitLength(sentence: string): string[] {
  const pieces: string[] = [];
  let rest = sentence;
  while (rest.length > SENTENCE_LIMIT) {
    const window = rest.slice(0, SENTENCE_LIMIT);
    const cut = Math.max(window.lastIndexOf(", "), window.lastIndexOf("; "));
    const at = cut > 40 ? cut + 1 : Math.max(40, window.lastIndexOf(" "));
    pieces.push(rest.slice(0, at).trim());
    rest = rest.slice(at).trim();
  }
  if (rest !== "") pieces.push(rest);
  return pieces;
}

function splitSentences(text: string): string[] {
  return text.split(/(?<=[.!?…])\s+|\n+/).map((sentence) => sentence.trim()).filter((sentence) => sentence !== "").flatMap(limitLength);
}

/** Zamienia tekst polski na zdania w zapisie fonemów IPA używanym przez głosy syntezy. */
function phonemize(text: string): string[] {
  return splitSentences(expandNumbers(text)).map(sentencePhonemes).filter((sentence) => /\p{L}/u.test(sentence));
}

export { phonemize, phrasePhonemes, splitSentences };
