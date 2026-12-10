// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/i18n/src/catalog.ts
// Responsibility:   Katalogi komunikatów en i pl, podstawianie parametrów, liczba mnoga według Intl.PluralRules i zapas angielski dla brakującego klucza.
// Dependencies:     moduł language; katalogi messages/en.json i messages/pl.json.
// Author:           Danaco Official
// Version:          1.1.0
// License:          see the LICENSE file or https://www.danaco-group.pl

import en from "../messages/en.json" with { type: "json" };
import pl from "../messages/pl.json" with { type: "json" };
import { DEFAULT_LANGUAGE, resolveLanguage } from "./language.ts";
import type { Language } from "./language.ts";
import type { EnvSource } from "@danaco-code-cli/config/environment.ts";

/** Klucz katalogu angielskiego, który jest wzorcem kluczy dla pozostałych języków. */
type CatalogKey = keyof typeof en;

/** Klucz komunikatu: dla odmian liczby mnogiej część przed znakiem `#`. */
type MessageKey = BaseKey<CatalogKey>;

/** Odcina od klucza odmianę liczby mnogiej; parametr typu rozdziela unię kluczy. */
type BaseKey<K extends string> = K extends `${infer Base}#${string}` ? Base : K;

/** Wartości podstawiane w miejsce `{nazwa}`; liczby są formatowane według języka. */
type MessageParams = Readonly<Record<string, string | number>>;

/** Katalog komunikatów jednego języka. */
type Messages = Readonly<Record<string, string>>;

const CATALOGS: Readonly<Record<Language, Messages>> = { en, pl };

function format(template: string, params: MessageParams, language: Language): string {
  return template.replace(/\{(\w+)\}/g, (whole, name: string) => {
    const value = params[name];
    if (value === undefined) return whole;
    return typeof value === "number" ? new Intl.NumberFormat(language).format(value) : value;
  });
}

function lookup(language: Language, key: string): string | undefined {
  return CATALOGS[language][key] ?? CATALOGS[DEFAULT_LANGUAGE][key];
}

/**
 * Zwraca komunikat dla klucza. Parametr `count` wybiera odmianę `klucz#kategoria` według reguł liczby
 * mnogiej języka, z zapasem `klucz#other`. Brak klucza w obu katalogach zwraca sam klucz.
 */
function translate(language: Language, key: MessageKey, params: MessageParams = {}): string {
  const count = params.count;
  if (typeof count === "number") {
    const category = new Intl.PluralRules(language).select(count);
    const plural = lookup(language, `${key}#${category}`) ?? lookup(language, `${key}#other`);
    if (plural !== undefined) return format(plural, params, language);
  }
  const text = lookup(language, key);
  return text === undefined ? key : format(text, params, language);
}

/** Funkcja tłumacząca związana z jednym językiem. */
type Translator = ((key: MessageKey, params?: MessageParams) => string) & { readonly language: Language };

/** Tworzy funkcję tłumaczącą dla wskazanego języka. */
function createTranslator(language: Language): Translator {
  const t = (key: MessageKey, params?: MessageParams): string => translate(language, key, params);
  return Object.assign(t, { language });
}

/** Tworzy funkcję tłumaczącą dla języka wyznaczonego ze środowiska. */
function translatorFor(env?: EnvSource): Translator {
  return createTranslator(resolveLanguage(env));
}

// Język procesu ustala program po scaleniu ustawień ze środowiskiem; do tego czasu obowiązuje język ze środowiska procesu.
let active: Language | undefined;

/** Ustala język komunikatów procesu, zwykle według `resolveLanguage` ze środowiska scalonego z ustawieniami. */
function useLanguage(language: Language): void {
  active = language;
}

/** Zwraca język komunikatów procesu; przed `useLanguage` wyznacza go ze środowiska procesu. */
function activeLanguage(): Language {
  active ??= resolveLanguage();
  return active;
}

/** Zwraca komunikat dla klucza w języku procesu. */
function t(key: MessageKey, params?: MessageParams): string {
  return translate(activeLanguage(), key, params);
}

/** Zwraca klucze katalogu języka; służy do sprawdzania zgodności katalogów. */
function catalogKeys(language: Language): string[] {
  return Object.keys(CATALOGS[language]).sort();
}

export { activeLanguage, catalogKeys, createTranslator, t, translate, translatorFor, useLanguage };
export type { MessageKey, MessageParams, Translator };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
