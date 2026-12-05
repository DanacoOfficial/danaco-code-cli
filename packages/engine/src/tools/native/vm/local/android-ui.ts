// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/tools/native/vm/local/android-ui.ts
// Responsibility:   Moduł android-ui.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

/**
 * Moduł: native/vm/local/android-ui — wyodrębnianie elementów interfejsu ze zrzutu drzewa interfejsu Android.
 *
 * Odpowiedzialność: moduł dekoduje zrzut drzewa interfejsu uzyskany narzędziem systemu Android oraz
 * wyodrębnia z niego istotne elementy interfejsu wraz z ich tekstem, opisem, środkiem i granicami,
 * pomijając elementy pozbawione treści i zdolności reagowania.
 *
 * Zależności: moduł korzysta z typu błędu urządzenia Android.
 *
 * Autor: Danaco Official — Danaco Agent.
 * Wersja: 1.1.0.
 * Licencja: oprogramowanie własnościowe Danaco; wszelkie prawa zastrzeżone.
 */

import { AndroidError } from "./android-device.ts";

const NODE = /<node\b([^>]*?)\/?>/g;
const ATTRIBUTE = /([\w:.-]+)="([^"]*)"/g;
const ENTITIES: Readonly<Record<string, string>> = { lt: "<", gt: ">", quot: '"', apos: "'", amp: "&" };
const HEX = 16;
const DECIMAL = 10;

/**
 * Dekoduje encje znakowe XML w tekście, obsługując encje nazwane oraz numeryczne dziesiętne i szesnastkowe.
 *
 * @param text Tekst zawierający encje znakowe XML.
 * @returns Tekst z encjami zamienionymi na odpowiadające im znaki.
 */
function decodeXml(text: string): string {
  return text.replace(/&(#x[0-9a-fA-F]+|#\d+|lt|gt|quot|apos|amp);/g, (whole, name: string) => {
    if (name.startsWith("#x")) return String.fromCodePoint(Number.parseInt(name.slice(2), HEX));
    if (name.startsWith("#")) return String.fromCodePoint(Number.parseInt(name.slice(1), DECIMAL));
    return ENTITIES[name] ?? whole;
  });
}

/**
 * Wyodrębnia atrybuty pojedynczego elementu z jego zapisu źródłowego, dekodując wartości encji XML.
 *
 * @param source Zapis źródłowy atrybutów elementu.
 * @returns Odwzorowanie nazw atrybutów na ich zdekodowane wartości.
 */
function attributesOf(source: string): Record<string, string> {
  const result: Record<string, string> = {};
  for (const match of source.matchAll(ATTRIBUTE)) result[match[1] ?? ""] = decodeXml(match[2] ?? "");
  return result;
}

/**
 * Wyodrębnia istotne elementy drzewa interfejsu ze zrzutu uzyskanego narzędziem systemu Android, zachowując
 * elementy z tekstem, opisem albo zdolnością reagowania na dotyk oraz wyznaczając ich środek i granice;
 * elementy o pustych polach są pomijane.
 *
 * @param dump Zrzut drzewa interfejsu w formacie XML.
 * @param limit Maksymalna liczba elementów zwracanych w wyniku.
 * @returns Struktura z listą elementów ograniczoną do zadanej liczby oraz całkowitą liczbą elementów.
 * @throws AndroidError, gdy zrzut nie zawiera poprawnego drzewa interfejsu.
 */
function uiElements(dump: string, limit: number): { elementy: Record<string, unknown>[]; liczba: number } {
  const start = dump.indexOf("<?xml");
  if (start < 0 || !dump.includes("<hierarchy")) throw new AndroidError("zrzut drzewa interfejsu (uiautomator) nie powiódł się: " + dump.trim().slice(-200));
  const elements: Record<string, unknown>[] = [];
  for (const match of dump.slice(start).matchAll(NODE)) {
    const node = attributesOf(match[1] ?? "");
    const text = node["text"] ?? "";
    const description = node["content-desc"] ?? "";
    const clickable = node["clickable"] === "true";
    if (text === "" && description === "" && !clickable) continue;
    const bounds = (node["bounds"] ?? "").match(/\d+/g)?.map(Number) ?? [];
    const [left = 0, top = 0, right = 0, bottom = 0] = bounds;
    const element: Record<string, unknown> = {
      tekst: text,
      opis: description,
      id: node["resource-id"] ?? "",
      klasa: (node["class"] ?? "").split(".").pop() ?? "",
      klikalny: clickable || null,
      srodek: bounds.length === 4 ? [Math.floor((left + right) / 2), Math.floor((top + bottom) / 2)] : null,
      granice: bounds.length === 4 ? bounds : null,
    };
    elements.push(Object.fromEntries(Object.entries(element).filter(([, value]) => value !== "" && value !== null)));
  }
  return { elementy: elements.slice(0, limit), liczba: elements.length };
}

export { decodeXml, uiElements };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
