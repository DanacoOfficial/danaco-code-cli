// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/tools/native/vm/local/keysyms.ts
// Responsibility:   Moduł keysyms.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

/**
 * Moduł: native/vm/local/keysyms — odwzorowanie nazw klawiszy i znaków na kody symboli klawiatury.
 *
 * Odpowiedzialność: moduł odwzorowuje nazwy klawiszy, znaki tekstu oraz kombinacje klawiszy na kody symboli
 * klawiatury wykorzystywane przez sterowanie ekranem zdalnym, obsługując znaki Latin-1, znaki Unicode oraz
 * klawisze specjalne i funkcyjne.
 *
 * Zależności: moduł nie korzysta z zależności zewnętrznych.
 *
 * Autor: Danaco Official — Danaco Agent.
 * Wersja: 1.1.0.
 * Licencja: oprogramowanie własnościowe Danaco; wszelkie prawa zastrzeżone.
 */

/**
 * Odwzorowanie nazw klawiszy zapisanych małymi literami na kody symboli klawiatury. Tabela obejmuje nazwy
 * stosowane przez narzędzia sterowania ekranem zdalnym oraz nazwy symboli klawiatury systemu okien.
 */
const NAMED_KEYS: Readonly<Record<string, number>> = {
  bsp: 0xff08,
  backspace: 0xff08,
  tab: 0xff09,
  return: 0xff0d,
  enter: 0xff0d,
  esc: 0xff1b,
  escape: 0xff1b,
  ins: 0xff63,
  insert: 0xff63,
  del: 0xffff,
  delete: 0xffff,
  home: 0xff50,
  end: 0xff57,
  pgup: 0xff55,
  pageup: 0xff55,
  page_up: 0xff55,
  prior: 0xff55,
  pgdn: 0xff56,
  pagedown: 0xff56,
  page_down: 0xff56,
  next: 0xff56,
  left: 0xff51,
  up: 0xff52,
  right: 0xff53,
  down: 0xff54,
  space: 0x20,
  slash: 0x2f,
  bslash: 0x5c,
  backslash: 0x5c,
  minus: 0x2d,
  plus: 0x2b,
  equal: 0x3d,
  comma: 0x2c,
  period: 0x2e,
  semicolon: 0x3b,
  apostrophe: 0x27,
  grave: 0x60,
  bracketleft: 0x5b,
  bracketright: 0x5d,
  shift: 0xffe1,
  lshift: 0xffe1,
  shift_l: 0xffe1,
  rshift: 0xffe2,
  shift_r: 0xffe2,
  ctrl: 0xffe3,
  control: 0xffe3,
  lctrl: 0xffe3,
  control_l: 0xffe3,
  rctrl: 0xffe4,
  control_r: 0xffe4,
  caplk: 0xffe5,
  caps_lock: 0xffe5,
  meta: 0xffe7,
  lmeta: 0xffe7,
  meta_l: 0xffe7,
  rmeta: 0xffe8,
  meta_r: 0xffe8,
  alt: 0xffe9,
  lalt: 0xffe9,
  alt_l: 0xffe9,
  ralt: 0xffea,
  alt_r: 0xffea,
  altgr: 0xfe03,
  super: 0xffeb,
  lsuper: 0xffeb,
  super_l: 0xffeb,
  win: 0xffeb,
  windows: 0xffeb,
  cmd: 0xffeb,
  rsuper: 0xffec,
  super_r: 0xffec,
  hyper: 0xffed,
  lhyper: 0xffed,
  rhyper: 0xffee,
  scrlk: 0xff14,
  scroll_lock: 0xff14,
  sysrq: 0xff15,
  print: 0xff61,
  numlk: 0xff7f,
  num_lock: 0xff7f,
  pause: 0xff13,
  menu: 0xff67,
  kpenter: 0xff8d,
  kp_enter: 0xff8d,
  kp_add: 0xffab,
  kp_subtract: 0xffad,
  kp_multiply: 0xffaa,
  kp_divide: 0xffaf,
  kp_decimal: 0xffae,
};

const KEYPAD_ZERO = 0xffb0;
const FUNCTION_ONE = 0xffbe;
const FUNCTION_KEYS = 35;
const LATIN1_LOW = [0x20, 0x7e] as const;
const LATIN1_HIGH = [0xa0, 0xff] as const;
const UNICODE_KEYSYM = 0x01000000;
const RETURN_KEYSYM = 0xff0d;
const TAB_KEYSYM = 0xff09;
const SEPARATORS = /[-+]/;

/**
 * Wyznacza kod symbolu klawiatury dla znaku: znaki Latin-1 odwzorowuje wprost, a pozostałe znaki poza obszarem
 * zastępczym jako kod symbolu Unicode.
 *
 * @param codePoint Punkt kodowy znaku.
 * @returns Kod symbolu klawiatury albo wartość pusta, gdy znak nie ma odpowiednika.
 */
function charKeysym(codePoint: number): number | null {
  if (codePoint >= LATIN1_LOW[0] && codePoint <= LATIN1_LOW[1]) return codePoint;
  if (codePoint >= LATIN1_HIGH[0] && codePoint <= LATIN1_HIGH[1]) return codePoint;
  if (codePoint > LATIN1_HIGH[1] && (codePoint < 0xd800 || codePoint > 0xdfff) && codePoint <= 0x10ffff) return UNICODE_KEYSYM + codePoint;
  return null;
}

/**
 * Wyprowadza kody symboli klawiatury dla znaków tekstu; przy włączonej obsłudze znaków sterujących koniec wiersza
 * odwzorowuje na symbol powrotu karetki, a tabulator na symbol tabulacji, natomiast inny znak sterujący uznaje
 * za niedozwolony.
 *
 * @param text Tekst źródłowy.
 * @param controls Wartość prawda włącza obsługę znaków sterujących końca wiersza i tabulacji.
 * @returns Struktura z listą kodów symboli albo wskazanie punktu kodowego znaku niedozwolonego.
 */
function textKeysyms(text: string, controls: boolean): { keysyms: number[] } | { invalid: number } {
  const keysyms: number[] = [];
  const normalized = controls ? text.replace(/\r\n?/g, "\n") : text;
  for (const char of normalized) {
    const codePoint = char.codePointAt(0) ?? 0;
    const keysym = controls && char === "\n" ? RETURN_KEYSYM : controls && char === "\t" ? TAB_KEYSYM : charKeysym(codePoint);
    if (keysym === null) return { invalid: codePoint };
    keysyms.push(keysym);
  }
  return { keysyms };
}

/**
 * Wyznacza kod symbolu klawisza funkcyjnego na podstawie jego nazwy.
 *
 * @param name Nazwa klawisza funkcyjnego zapisana małymi literami.
 * @returns Kod symbolu klawisza funkcyjnego albo wartość pusta, gdy nazwa nie oznacza klawisza funkcyjnego.
 */
function functionKey(name: string): number | null {
  const match = /^f([0-9]{1,2})$/.exec(name);
  const number = Number(match?.[1] ?? 0);
  return number >= 1 && number <= FUNCTION_KEYS ? FUNCTION_ONE + number - 1 : null;
}

/**
 * Wyznacza kod symbolu cyfry klawiatury numerycznej na podstawie jej nazwy.
 *
 * @param name Nazwa cyfry klawiatury numerycznej zapisana małymi literami.
 * @returns Kod symbolu cyfry klawiatury numerycznej albo wartość pusta, gdy nazwa nie oznacza takiej cyfry.
 */
function keypadDigit(name: string): number | null {
  const match = /^kp_?([0-9])$/.exec(name);
  return match === null ? null : KEYPAD_ZERO + Number(match[1]);
}

/**
 * Wyznacza kod symbolu klawiatury dla pojedynczego członu: nazwy klawisza, klawisza funkcyjnego, cyfry klawiatury
 * numerycznej albo pojedynczego znaku.
 *
 * @param part Człon zapisu klawisza.
 * @returns Kod symbolu klawiatury albo wartość pusta, gdy człon nie ma odpowiednika.
 */
function partKeysym(part: string): number | null {
  const name = part.toLowerCase();
  const named = NAMED_KEYS[name] ?? functionKey(name) ?? keypadDigit(name);
  if (named !== null) return named;
  const chars = [...part];
  return chars.length === 1 ? charKeysym(chars[0]?.codePointAt(0) ?? 0) : null;
}

/**
 * Wyprowadza kody symboli klawiatury dla kombinacji klawiszy, łącząc człony znakiem łącznika albo znakiem plus;
 * klawisze są wciskane w podanej kolejności i zwalniane w odwrotnej, a zapis jednoznakowy traktowany jest jako
 * sam znak.
 *
 * @param key Zapis kombinacji klawiszy.
 * @param maxParts Maksymalna dopuszczalna liczba członów kombinacji.
 * @returns Lista kodów symboli klawiatury albo wartość pusta, gdy zapis jest niepoprawny.
 */
function keyCombination(key: string, maxParts: number): number[] | null {
  const parts = [...key].length === 1 ? [key] : key.split(SEPARATORS);
  if (parts.length === 0 || parts.length > maxParts || parts.some((part) => part === "")) return null;
  const keysyms = parts.map(partKeysym);
  return keysyms.every((keysym): keysym is number => keysym !== null) ? keysyms : null;
}

export { NAMED_KEYS, charKeysym, textKeysyms, keyCombination };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
