// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Morfologia polska klasyfikatora wad kodowania. Rozpoznanie orzeczenia w komentarzu i odmienionych
// słów-obrazów wymaga wiedzy, od jakiego słowa pochodzi dana forma, a silnik nie może wołać programu
// Hunspell, dlatego odtwarzamy tu jego rozbiór końcówek na danych słownika pl_PL wbudowanych w silnik.

import morphologyText from "./polish-morphology.txt" with { type: "text" };

interface SuffixRule {
  flag: string;
  strip: string;
  add: string;
  condition: RegExp;
}

interface Morphology {
  rulesByAdd: Map<string, SuffixRule[]>;
  longestAdd: number;
  flagsByWord: Map<string, string>;
}

/** Wynik rozbioru jednej formy: słowo słownikowe i flaga reguły, która ją utworzyła (pusta dla formy podstawowej). */
interface Analysis {
  stem: string;
  flag: string;
}

// Flagi słownika pl_PL tworzące formy osobowe czasownika: czas teraźniejszy, przeszły, formy
// bezosobowe na -no i -to oraz tryb rozkazujący. Pozostałe flagi czasowników tworzą rzeczowniki
// odczasownikowe i imiesłowy, które orzeczeniem nie są.
const FINITE_FLAGS = new Set(["I", "J", "h", "H", "F", "e", "d", "k", "B"]);

let loaded: Morphology | undefined;

// Warunek reguły Hunspella to ciąg znaków i klas w nawiasach dopasowywany do końca słowa przed
// odcięciem końcówki; kropka oznacza dowolny znak.
function conditionPattern(condition: string): RegExp {
  if (condition === ".") return /(?:)/;
  return new RegExp("(?:" + condition.replace(/\[\^/g, "[^") + ")$", "u");
}

function load(): Morphology {
  if (loaded !== undefined) return loaded;
  const rulesByAdd = new Map<string, SuffixRule[]>();
  const flagsByWord = new Map<string, string>();
  let longestAdd = 0;
  for (const line of morphologyText.split("\n")) {
    if (line === "" || line.startsWith("#")) continue;
    if (line.startsWith("S ")) {
      const [, flag = "", strip = "", add = "", condition = "."] = line.split(" ");
      const rule = { flag, strip: strip === "0" ? "" : strip, add: add === "0" ? "" : add, condition: conditionPattern(condition) };
      const list = rulesByAdd.get(rule.add) ?? [];
      list.push(rule);
      rulesByAdd.set(rule.add, list);
      longestAdd = Math.max(longestAdd, Array.from(rule.add).length);
      continue;
    }
    const slash = line.indexOf("/");
    const word = slash < 0 ? line : line.slice(0, slash);
    const flags = slash < 0 ? "" : line.slice(slash + 1);
    flagsByWord.set(word, (flagsByWord.get(word) ?? "") + flags);
  }
  loaded = { rulesByAdd, longestAdd, flagsByWord };
  return loaded;
}

/**
 * Zwraca wszystkie rozbiory formy, tak jak `hunspell -m`: formę podstawową, gdy słowo jest w słowniku,
 * oraz słowa, z których forma powstaje jedną regułą końcówki. Wielka litera na początku jest
 * sprowadzana do małej, bo słownik zapisuje słowa pospolite małymi literami.
 */
function analyze(word: string): Analysis[] {
  const morphology = load();
  const found: Analysis[] = [];
  const forms = new Set([word, word.toLowerCase(), word.charAt(0).toLowerCase() + word.slice(1)]);
  for (const form of forms) {
    if (morphology.flagsByWord.has(form)) found.push({ stem: form, flag: "" });
    const characters = Array.from(form);
    for (let length = 0; length <= Math.min(morphology.longestAdd, characters.length - 1); length++) {
      const add = characters.slice(characters.length - length).join("");
      const base = characters.slice(0, characters.length - length).join("");
      for (const rule of morphology.rulesByAdd.get(add) ?? []) {
        const stem = base + rule.strip;
        if (!rule.condition.test(stem)) continue;
        if ((morphology.flagsByWord.get(stem) ?? "").includes(rule.flag)) found.push({ stem, flag: rule.flag });
      }
    }
  }
  return found;
}

/**
 * Czy słowo jest osobową formą czasownika. Słowa zapisane w słowniku bez odmiany, takie jak „jest”
 * czy „trzeba”, rozpoznaje lista z konfiguracji, bo słownik nie przypisuje im reguł czasownika.
 */
function isFiniteVerb(word: string, verbWords: ReadonlySet<string>): boolean {
  if (verbWords.has(word.toLowerCase())) return true;
  return analyze(word).some((item) => FINITE_FLAGS.has(item.flag) && /[ćc]$/.test(item.stem));
}

/** Czy forma pochodzi od podanego słowa słownikowego; słowa spoza słownika porównujemy z drobną końcówką. */
function formOf(word: string, base: string): boolean {
  const lower = word.toLowerCase();
  if (lower === base) return true;
  if (analyze(word).some((item) => item.stem === base)) return true;
  return !load().flagsByWord.has(base) && lower.startsWith(base) && lower.length - base.length <= 3;
}

/** Czy słowo występuje w słowniku w jakiejkolwiek formie; służy do odróżnienia tekstu polskiego. */
function isPolishWord(word: string): boolean {
  return analyze(word).length > 0;
}

export { analyze, formOf, isFiniteVerb, isPolishWord };
export type { Analysis };
