// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł: budowa rejestru stylów wyjścia oraz wybór aktywnego stylu Code CLI.
// Odpowiedzialność: moduł składa rejestr stylów wyjścia ze stylów wbudowanych uzupełnionych o warstwy
// pochodzące z pluginów oraz z plików ustawień, wyznacza styl aktywny z uwzględnieniem stylu
// wymuszonego przez plugin, a także udostępnia funkcje pochodne odczytujące z wybranego stylu prompt,
// przypomnienia tury oraz informację o zachowaniu instrukcji kodu.
// Zależności: moduł korzysta z rejestru stylów wbudowanych oraz z typów OutputStyle i
// OutputStyleRegistry zdefiniowanych w module styles.

import { builtinStyleRegistry } from "./styles.ts";
import type { OutputStyle, OutputStyleRegistry } from "./styles.ts";

/**
 * Warstwy stylów nakładane na style wbudowane podczas budowy rejestru. Warstwy są stosowane w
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
 * Zwięzły opis aktywnego stylu przeznaczony do prezentacji oraz telemetrii. Pole name zawiera nazwę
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
 * Wyznacza aktywny styl wyjścia na podstawie rejestru oraz nazwy wybranej przez użytkownika.
 * Pierwszeństwo ma styl wymuszony przez plugin; w razie jego braku stosowana jest definicja powiązana
 * z nazwą wybraną, a gdy nazwa nie występuje w rejestrze, zwracany jest styl domyślny.
 *
 * @param registry Rejestr stylów wyjścia, z którego wybierany jest styl aktywny.
 * @param selectedName Nazwa stylu wybranego przez użytkownika.
 * @returns Definicja aktywnego stylu albo wartość null oznaczająca styl domyślny.
 */
function selectOutputStyle(registry: OutputStyleRegistry, selectedName: string): OutputStyle | null {
  const forced = forcedPluginStyles(registry);
  if (forced.length > 0) return forced[0] ?? null;
  return registry.has(selectedName) ? registry.get(selectedName) ?? null : null;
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
 * @returns Struktura OutputStyleFacts z nazwą stylu i informacją o zachowaniu instrukcji kodu, albo
 *          wartość null dla stylu domyślnego.
 */
function outputStyleFacts(style: OutputStyle | null): OutputStyleFacts | null {
  return style === null ? null : { name: style.name, isKeepingCodingInstructions: style.keepCodingInstructions === true };
}

export {
  buildOutputStyleRegistry,
  forcedPluginStyles,
  selectOutputStyle,
  shouldKeepCodingInstructions,
  outputStylePrompt,
  outputStyleTurnReminder,
  outputStyleWaitingTurnReminder,
  outputStyleFacts,
};
export type { OutputStyleLayers, OutputStyleFacts };

// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe produktu Danaco Code udostępniane na warunkach licencji własnościowej;
// redystrybucja oraz modyfikacja bez pisemnej zgody podmiotu uprawnionego są zabronione.
// Wsparcie: support@danaco-group.pl.
// Koniec pliku.
