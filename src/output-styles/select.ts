// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł: budowa rejestru stylów wyjścia oraz wybór aktywnego stylu Code CLI.
// Odpowiedzialność: moduł składa rejestr stylów wyjścia ze stylów wbudowanych uzupełnionych o warstwy
// pochodzące z pluginów oraz z plików ustawień, wyznacza styl aktywny z uwzględnieniem stylu
// wymuszonego przez plugin, buduje wykaz dostępnych stylów z oznaczeniem stylu bieżącego oraz
// podpowiedzi przy pomyłce w nazwie, a także udostępnia funkcje pochodne odczytujące z wybranego stylu
// prompt, przypomnienia tury oraz informację o zachowaniu instrukcji kodu.
// Zależności: moduł korzysta z rejestru stylów wbudowanych oraz z typów OutputStyle i
// OutputStyleRegistry zdefiniowanych w module styles.

import { DEFAULT_STYLE_DESCRIPTION, builtinStyleRegistry } from "./styles.ts";
import type { OutputStyle, OutputStyleRegistry, OutputStyleSource } from "./styles.ts";

/**
 * Interfejs opisuje warstwy stylów nakładane na style wbudowane podczas budowy rejestru. Warstwy są stosowane w
 * kolejności rosnącego pierwszeństwa plugin, user, project, policy, zatem warstwa późniejsza nadpisuje
 * definicję stylu o tej samej nazwie pochodzącą z warstwy wcześniejszej.
 */
interface OutputStyleLayers {
  readonly plugin?: readonly OutputStyle[];
  readonly user?: readonly OutputStyle[];
  readonly project?: readonly OutputStyle[];
  readonly policy?: readonly OutputStyle[];
}

/**
 * Interfejs opisuje zwięźle aktywny styl na potrzeby prezentacji oraz telemetrii. Pole name zawiera nazwę
 * stylu, a pole isKeepingCodingInstructions wskazuje, czy obok stylu zachowywane są instrukcje kodu.
 */
interface OutputStyleFacts {
  readonly name: string;
  readonly isKeepingCodingInstructions: boolean;
}

/**
 * Buduje rejestr stylów wyjścia na podstawie stylów wbudowanych uzupełnionych o kolejne warstwy.
 * Warstwy są nakładane w kolejności plugin, user, project, policy, zatem definicja z warstwy
 * późniejszej zastępuje definicję stylu o tej samej nazwie z warstwy wcześniejszej.
 *
 * @param layers Zestaw warstw stylów nakładanych na style wbudowane; domyślnie pusty.
 * @returns Mapa nazwy stylu na jego definicję, w której styl domyślny jest reprezentowany wartością null.
 */
function buildOutputStyleRegistry(layers: OutputStyleLayers = {}): Map<string, OutputStyle | null> {
  const registry = builtinStyleRegistry();
  for (const group of [layers.plugin, layers.user, layers.project, layers.policy]) {
    if (group === undefined) continue;
    for (const style of group) registry.set(style.name, style);
  }
  return registry;
}

/**
 * Zwraca style pochodzące z pluginów, które żądają wymuszenia niezależnie od wyboru użytkownika.
 * Styl jest uznawany za wymuszony, gdy pochodzi z warstwy plugin oraz ma ustawioną flagę
 * forceForPlugin na wartość prawda.
 *
 * @param registry Rejestr stylów wyjścia przeszukiwany w poszukiwaniu stylów wymuszonych.
 * @returns Lista stylów wymuszonych przez pluginy, pusta w razie braku takich stylów.
 */
function forcedPluginStyles(registry: OutputStyleRegistry): OutputStyle[] {
  const forced: OutputStyle[] = [];
  for (const style of registry.values()) {
    if (style !== null && style.source === "plugin" && style.forceForPlugin === true) forced.push(style);
  }
  return forced;
}

/**
 * Typ opisuje wynik rozstrzygnięcia nazwy stylu wyjścia. Wariant resolved zawiera aktywny styl (null oznacza styl
 * domyślny) oraz kanoniczną nazwę wpisu rejestru, a wariant unknown zawiera czytelny komunikat o błędzie
 * wraz z listą nazw dostępnych w rejestrze.
 */
type OutputStyleResolution =
  | { readonly kind: "resolved"; readonly name: string; readonly style: OutputStyle | null }
  | { readonly kind: "unknown"; readonly requested: string; readonly message: string };

/**
 * Wyszukuje w rejestrze kanoniczną nazwę wpisu odpowiadającą nazwie żądanej, bez rozróżniania wielkości
 * liter. Dokładne dopasowanie ma pierwszeństwo, co zachowuje rozróżnialność stylów własnych różniących
 * się wyłącznie wielkością liter. Przed porównaniem usuwane są białe znaki z obu końców nazwy.
 *
 * @param registry Rejestr stylów wyjścia przeszukiwany pod kątem nazwy.
 * @param requestedName Nazwa stylu podana przez użytkownika w dowolnej wielkości liter.
 * @returns Kanoniczna nazwa wpisu rejestru albo undefined, gdy brak dopasowania lub dopasowanie jest niejednoznaczne.
 */
function findStyleName(registry: OutputStyleRegistry, requestedName: string): string | undefined {
  const requested = requestedName.trim();
  if (registry.has(requested)) return requested;
  const folded = requested.toLowerCase();
  const matches: string[] = [];
  for (const name of registry.keys()) {
    if (name.toLowerCase() === folded) matches.push(name);
  }
  return matches.length === 1 ? matches[0] : undefined;
}

/** Największa odległość edycyjna, przy której nazwa stylu jest podpowiadana jako możliwa pomyłka. */
const SUGGESTION_DISTANCE = 2;

/**
 * Oblicza odległość edycyjną Levenshteina między dwoma napisami, czyli najmniejszą liczbę wstawień,
 * usunięć i zamian znaków potrzebną do przekształcenia jednego napisu w drugi.
 *
 * @param left Pierwszy napis.
 * @param right Drugi napis.
 * @returns Odległość edycyjna; zero oznacza napisy identyczne.
 */
function editDistance(left: string, right: string): number {
  let previous = Array.from({ length: right.length + 1 }, (_, index) => index);
  for (let row = 1; row <= left.length; row++) {
    const current = [row];
    for (let column = 1; column <= right.length; column++) {
      const substitution = (previous[column - 1] ?? 0) + (left[row - 1] === right[column - 1] ? 0 : 1);
      current.push(Math.min(substitution, (previous[column] ?? 0) + 1, (current[column - 1] ?? 0) + 1));
    }
    previous = current;
  }
  return previous[right.length] ?? 0;
}

/**
 * Wyszukuje w rejestrze nazwy stylów podobne do nazwy żądanej: nazwy zaczynające się od żądanego ciągu
 * oraz nazwy różniące się od niego o co najwyżej dwa znaki. Porównanie nie rozróżnia wielkości liter.
 *
 * @param registry Rejestr stylów wyjścia przeszukiwany pod kątem podobnych nazw.
 * @param requestedName Nazwa podana przez użytkownika, która nie występuje w rejestrze.
 * @returns Lista nazw kanonicznych uporządkowana według kolejności w rejestrze, pusta przy braku podobnych nazw.
 */
function suggestStyleNames(registry: OutputStyleRegistry, requestedName: string): string[] {
  const folded = requestedName.trim().toLowerCase();
  if (folded === "") return [];
  const suggestions: string[] = [];
  for (const name of registry.keys()) {
    const candidate = name.toLowerCase();
    if ((folded.length >= 2 && candidate.startsWith(folded)) || editDistance(candidate, folded) <= SUGGESTION_DISTANCE) suggestions.push(name);
  }
  return suggestions;
}

/**
 * Rozstrzyga nazwę stylu wyjścia na podstawie rejestru, rozpoznając nazwy bez względu na wielkość liter.
 * Pierwszeństwo ma styl wymuszony przez plugin. Nazwa spoza rejestru albo niejednoznaczna daje wynik
 * unknown z komunikatem zawierającym żądaną nazwę, ewentualną podpowiedź podobnej nazwy oraz dostępne
 * nazwy; nie następuje przejście do stylu domyślnego.
 *
 * @param registry Rejestr stylów wyjścia, z którego rozstrzygana jest nazwa.
 * @param selectedName Nazwa stylu wybranego przez użytkownika, w dowolnej wielkości liter.
 * @returns Wynik rozstrzygnięcia: styl wraz z nazwą kanoniczną albo komunikat o nieznanej nazwie.
 */
function resolveOutputStyle(registry: OutputStyleRegistry, selectedName: string): OutputStyleResolution {
  const first = forcedPluginStyles(registry)[0];
  if (first !== undefined) return { kind: "resolved", name: first.name, style: first };
  const canonical = findStyleName(registry, selectedName);
  if (canonical === undefined) {
    const suggestions = suggestStyleNames(registry, selectedName);
    const hint = suggestions.length === 0 ? "" : ` Czy chodziło o: ${suggestions.join(", ")}?`;
    return {
      kind: "unknown",
      requested: selectedName,
      message: `Nieznany styl odpowiedzi „${selectedName.trim()}”.${hint} Dostępne style: ${[...registry.keys()].join(", ")}.`,
    };
  }
  return { kind: "resolved", name: canonical, style: registry.get(canonical) ?? null };
}

/**
 * Interfejs opisuje pozycję wykazu stylów odpowiedzi przeznaczoną do prezentacji użytkownikowi. Pole name zawiera nazwę
 * kanoniczną, pole description zwięzły opis, pole source pochodzenie definicji (styl domyślny jest
 * wbudowany), a pole active informację, czy styl obowiązuje w bieżącej sesji.
 */
interface OutputStyleEntry {
  readonly name: string;
  readonly description: string;
  readonly source: OutputStyleSource;
  readonly active: boolean;
}

/**
 * Buduje wykaz wszystkich stylów rejestru w kolejności rejestru, z oznaczeniem stylu obowiązującego.
 * Styl domyślny, który nie ma własnej definicji, otrzymuje opis standardowy i pochodzenie wbudowane.
 *
 * @param registry Rejestr stylów wyjścia, z którego budowany jest wykaz.
 * @param activeName Nazwa kanoniczna stylu obowiązującego w sesji.
 * @returns Lista pozycji wykazu stylów.
 */
function listOutputStyles(registry: OutputStyleRegistry, activeName: string): OutputStyleEntry[] {
  return [...registry].map(([name, style]) => ({
    name,
    description: style === null ? DEFAULT_STYLE_DESCRIPTION : style.description,
    source: style === null ? "built-in" : style.source,
    active: name === activeName,
  }));
}

/**
 * Wyznacza aktywny styl wyjścia na podstawie rejestru oraz nazwy wybranej przez użytkownika, z
 * rozpoznawaniem nazwy bez względu na wielkość liter. Pierwszeństwo ma styl wymuszony przez plugin.
 * Gdy nazwa nie występuje w rejestrze, funkcja zwraca wartość null; wywołujący, który ma przekazać
 * użytkownikowi przyczynę, korzysta z funkcji resolveOutputStyle.
 *
 * @param registry Rejestr stylów wyjścia, z którego wybierany jest styl aktywny.
 * @param selectedName Nazwa stylu wybranego przez użytkownika, w dowolnej wielkości liter.
 * @returns Definicja aktywnego stylu albo wartość null oznaczająca styl domyślny lub nieznaną nazwę.
 */
function selectOutputStyle(registry: OutputStyleRegistry, selectedName: string): OutputStyle | null {
  const resolution = resolveOutputStyle(registry, selectedName);
  return resolution.kind === "resolved" ? resolution.style : null;
}

/**
 * Rozstrzyga, czy obok aktywnego stylu należy zachować instrukcje kodu. Styl domyślny zachowuje
 * instrukcje kodu, a styl jawny zachowuje je wtedy, gdy ma ustawioną flagę keepCodingInstructions.
 *
 * @param style Aktywny styl wyjścia albo wartość null oznaczająca styl domyślny.
 * @returns Wartość prawda, gdy instrukcje kodu mają być zachowane; w przeciwnym razie wartość fałsz.
 */
function shouldKeepCodingInstructions(style: OutputStyle | null): boolean {
  return style === null || style.keepCodingInstructions === true;
}

/**
 * Zwraca prompt aktywnego stylu dołączany do konfiguracji systemowej odpowiedzi.
 *
 * @param style Aktywny styl wyjścia albo wartość null oznaczająca styl domyślny.
 * @returns Treść promptu stylu albo undefined dla stylu domyślnego.
 */
function outputStylePrompt(style: OutputStyle | null): string | undefined {
  return style === null ? undefined : style.prompt;
}

/**
 * Zwraca przypomnienie tury aktywnego stylu dołączane do tury roboczej.
 *
 * @param style Aktywny styl wyjścia albo wartość null oznaczająca styl domyślny.
 * @returns Treść przypomnienia tury albo undefined, gdy styl go nie definiuje.
 */
function outputStyleTurnReminder(style: OutputStyle | null): string | undefined {
  return style?.turnReminder;
}

/**
 * Zwraca przypomnienie tury aktywnego stylu właściwe dla tury oczekiwania na zadania w tle.
 *
 * @param style Aktywny styl wyjścia albo wartość null oznaczająca styl domyślny.
 * @returns Treść przypomnienia tury oczekiwania albo undefined, gdy styl go nie definiuje.
 */
function outputStyleWaitingTurnReminder(style: OutputStyle | null): string | undefined {
  return style?.waitingTurnReminder;
}

/**
 * Buduje zwięzły opis aktywnego stylu przeznaczony do prezentacji oraz telemetrii.
 *
 * @param style Aktywny styl wyjścia albo wartość null oznaczająca styl domyślny.
 * @returns Struktura OutputStyleFacts z nazwą stylu i informacją o zachowaniu instrukcji kodu albo wartość null dla stylu domyślnego.
 */
function outputStyleFacts(style: OutputStyle | null): OutputStyleFacts | null {
  return style === null ? null : { name: style.name, isKeepingCodingInstructions: style.keepCodingInstructions === true };
}

export {
  buildOutputStyleRegistry,
  forcedPluginStyles,
  selectOutputStyle,
  resolveOutputStyle,
  suggestStyleNames,
  listOutputStyles,
  shouldKeepCodingInstructions,
  outputStylePrompt,
  outputStyleTurnReminder,
  outputStyleWaitingTurnReminder,
  outputStyleFacts,
};
export type { OutputStyleLayers, OutputStyleFacts, OutputStyleResolution, OutputStyleEntry };

// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe produktu Danaco Code udostępniane na warunkach licencji własnościowej;
// redystrybucja oraz modyfikacja bez pisemnej zgody podmiotu uprawnionego są zabronione.
// Wsparcie: support@danaco-group.pl.
// Koniec pliku.
