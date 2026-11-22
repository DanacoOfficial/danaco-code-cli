// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł: reguła włączania pluginów podsystemu Code CLI.
// Odpowiedzialność: moduł rozstrzyga, czy odkryty plugin zostaje załadowany; katalog wskazany wprost
// jest włączony zawsze, plugin wbudowany jest włączony domyślnie, a plugin pochodzący z kontenera tylko
// wtedy, gdy wymienia go lista włączeń. Przedrostek znaku minus albo wykrzyknika wyłącza wpis, przy
// wielu dopasowaniach rozstrzyga ostatnie, a przy braku dopasowania dla kontenera wynikiem jest odmowa.
// Zależności: moduł korzysta z funkcji parsePluginRef modułu marketplace.

import { parsePluginRef } from "./marketplace.ts";

/** Pochodzenie pluginu: katalog wskazany wprost, kontener wielu pluginów albo narzędzia wbudowane. */
type PluginOrigin = "dir" | "container" | "builtin";

/** Dane wejściowe rozstrzygnięcia o włączeniu pojedynczego pluginu: nazwa, opcjonalne źródło, pochodzenie i lista włączeń. */
interface EnableInput {
  name: string;
  marketplace?: string;
  origin: PluginOrigin;
  enabled: readonly string[];
}

/** Wynik rozstrzygnięcia o włączeniu pluginu: flaga włączenia oraz jej uzasadnienie w postaci tekstu. */
interface EnableDecision {
  enabled: boolean;
  reason: string;
}

function entryMatches(entry: string, name: string, marketplace?: string): { matched: boolean; off: boolean } {
  const off = entry.startsWith("-") || entry.startsWith("!");
  const ref = parsePluginRef(off ? entry.slice(1) : entry);
  if (ref.name !== name) return { matched: false, off };
  if (ref.marketplace !== undefined && ref.marketplace !== marketplace) return { matched: false, off };
  return { matched: true, off };
}

/**
 * Rozstrzyga, czy pojedynczy plugin zostaje włączony, na podstawie jego pochodzenia i listy włączeń.
 * Katalog wskazany wprost jest włączony bezwarunkowo, plugin wbudowany jest włączony domyślnie, a plugin
 * pochodzący z kontenera wymaga dopasowania we wpisie listy włączeń; przedrostek wyłączający odwraca
 * wpis, a przy wielu dopasowaniach rozstrzyga ostatnie.
 *
 * @param input Pochodzenie pluginu, jego nazwa i opcjonalne źródło oraz lista włączeń.
 * @returns Rozstrzygnięcie o włączeniu wraz z uzasadnieniem.
 */
function decideEnable(input: EnableInput): EnableDecision {
  if (input.origin === "dir") return { enabled: true, reason: "explicit plugin directory" };
  let decision: EnableDecision =
    input.origin === "builtin" ? { enabled: true, reason: "built-in tool plugin" } : { enabled: false, reason: "not listed in enabledPlugins" };
  for (const entry of input.enabled) {
    const match = entryMatches(entry, input.name, input.marketplace);
    if (!match.matched) continue;
    decision = match.off
      ? { enabled: false, reason: `disabled by enabledPlugins entry '${entry}'` }
      : { enabled: true, reason: `enabled by enabledPlugins entry '${entry}'` };
  }
  return decision;
}

/**
 * Stosuje regułę włączania do listy kandydatów i zwraca każdego z nich wraz z podjętym rozstrzygnięciem.
 *
 * @param candidates Lista kandydatów opisanych nazwą, pochodzeniem i opcjonalnym źródłem marketplace.
 * @param enabled Lista wpisów włączeń rozstrzygająca los pluginów pochodzących z kontenerów.
 * @returns Lista par kandydat oraz rozstrzygnięcie, zachowująca kolejność wejściową.
 */
function evaluateEnable<T extends { name: string; marketplace?: string; origin: PluginOrigin }>(
  candidates: readonly T[],
  enabled: readonly string[],
): { candidate: T; decision: EnableDecision }[] {
  return candidates.map((candidate) => ({
    candidate,
    decision: decideEnable({
      name: candidate.name,
      origin: candidate.origin,
      enabled,
      ...(candidate.marketplace !== undefined ? { marketplace: candidate.marketplace } : {}),
    }),
  }));
}

export { decideEnable, evaluateEnable };
export type { PluginOrigin, EnableInput, EnableDecision };

// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe produktu Danaco Code udostępniane na warunkach licencji własnościowej;
// redystrybucja oraz modyfikacja bez pisemnej zgody podmiotu uprawnionego są zabronione.
// Wsparcie: support@danaco-group.pl.
// Koniec pliku.
