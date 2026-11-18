// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł raportu wykrywacza wad kodowania. Odpowiada za złożenie opisu trafień w dwóch językach:
// każda pozycja podaje wiersz, nazwę reguły, wskazówkę poprawy i fragment tekstu, a liczba pozycji
// jest ograniczona; pozostałe są zliczane.

import type { HookMessages } from "../../messages.ts";
import type { Defect } from "./types.ts";

// --- Opis trafień ---
/** Opis trafień w dwóch językach (angielski, polski). */
type Described = [english: string, polish: string];

/** Zwraca opis jednego trafienia w obu językach. */
function describeOne(messages: HookMessages, defect: Defect): Described {
  const [hintEnglish, hintPolish] = messages.parts("code_defects.rule." + defect.rule);
  const shared = { line: defect.line, rule: defect.rule, excerpt: defect.excerpt };
  const [english] = messages.parts("code_defects.item", { ...shared, hint: hintEnglish });
  const [, polish] = messages.parts("code_defects.item", { ...shared, hint: hintPolish });
  return [english, polish];
}

/**
 * Opisuje trafienia: do `limit` pozycji rozdzielonych średnikami, a resztę jako liczbę
 * pozostałych. Odmowy są przed ostrzeżeniami.
 */
function describeDefects(messages: HookMessages, defects: readonly Defect[], limit: number): Described {
  const ordered = [...defects].sort((a, b) => (a.severity === b.severity ? 0 : a.severity === "deny" ? -1 : 1));
  const shown = ordered.slice(0, limit).map((defect) => describeOne(messages, defect));
  let english = shown.map((item) => item[0]).join("; ");
  let polish = shown.map((item) => item[1]).join("; ");
  const more = ordered.length - shown.length;
  if (more > 0) {
    const [moreEnglish, morePolish] = messages.parts("code_defects.more", { count: more });
    english += "; " + moreEnglish;
    polish += "; " + morePolish;
  }
  return [english, polish];
}

export { describeDefects };
