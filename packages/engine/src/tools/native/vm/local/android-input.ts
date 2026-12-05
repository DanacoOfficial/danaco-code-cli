// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/tools/native/vm/local/android-input.ts
// Responsibility:   Moduł android-input.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

/**
 * Moduł: native/vm/local/android-input — tłumaczenie akcji wejściowych na polecenia urządzenia Android.
 *
 * Odpowiedzialność: moduł odwzorowuje nazwy klawiszy na kody zdarzeń klawiatury, weryfikuje współrzędne
 * oraz tekst wejściowy, a ponadto składa polecenia urządzenia dla gestów dotyku, wpisywania tekstu i zdarzeń
 * klawiszy.
 *
 * Zależności: moduł korzysta z typu akcji dotyku modułu żądań, z typu błędu urządzenia Android, z konfiguracji
 * puli Android oraz z funkcji cytowania powłoki.
 *
 * Autor: Danaco Official — Danaco Agent.
 * Wersja: 1.1.0.
 * Licencja: oprogramowanie własnościowe Danaco; wszelkie prawa zastrzeżone.
 */

import type { TouchAction } from "../requests.ts";
import { AndroidError } from "./android-device.ts";
import type { AndroidSettings } from "./android-settings.ts";
import { unixQuote } from "./access.ts";

/**
 * Odwzorowanie nazw klawiszy w języku polskim i angielskim na kody zdarzeń klawiatury urządzenia Android
 * wykorzystywane przez polecenie zdarzenia klawisza.
 */
const KEYS: Readonly<Record<string, string>> = {
  enter: "KEYCODE_ENTER", wstecz: "KEYCODE_BACK", back: "KEYCODE_BACK", esc: "KEYCODE_BACK",
  home: "KEYCODE_HOME", start: "KEYCODE_HOME", tab: "KEYCODE_TAB", del: "KEYCODE_DEL",
  backspace: "KEYCODE_DEL", delete: "KEYCODE_FORWARD_DEL", menu: "KEYCODE_MENU",
  aplikacje: "KEYCODE_APP_SWITCH", app_switch: "KEYCODE_APP_SWITCH", power: "KEYCODE_POWER",
  gora: "KEYCODE_DPAD_UP", dol: "KEYCODE_DPAD_DOWN", lewo: "KEYCODE_DPAD_LEFT", prawo: "KEYCODE_DPAD_RIGHT",
  spacja: "KEYCODE_SPACE", szukaj: "KEYCODE_SEARCH", glosniej: "KEYCODE_VOLUME_UP", ciszej: "KEYCODE_VOLUME_DOWN",
};
const KEYCODE = /^KEYCODE_[A-Z0-9_]+$/;
const NUMERIC_KEY = /^\d{1,3}$/;
const FIRST_PRINTABLE = 32;
const LAST_PRINTABLE = 126;

/**
 * Weryfikuje i składa parę współrzędnych ekranu w pikselach na potrzeby polecenia dotyku.
 *
 * @param settings Konfiguracja puli Android wskazująca maksymalną dopuszczalną współrzędną.
 * @param x Współrzędna pozioma w pikselach.
 * @param y Współrzędna pionowa w pikselach.
 * @returns Para współrzędnych w zapisie oczekiwanym przez polecenie urządzenia.
 * @throws AndroidError, gdy współrzędna wykracza poza dopuszczalny zakres.
 */
function point(settings: AndroidSettings, x: number, y: number): string {
  const valid = (value: number): boolean => Number.isInteger(value) && value >= 0 && value <= settings.MAX_COORDINATE;
  if (!valid(x) || !valid(y)) throw new AndroidError("współrzędne podaje się w pikselach ekranu od 0 do " + settings.MAX_COORDINATE);
  return x + " " + y;
}

/**
 * Wyznacza kod zdarzenia klawisza na podstawie nazwy z tabeli, zapisu `KEYCODE_...` albo kodu liczbowego.
 *
 * @param key Nazwa klawisza albo jego kod.
 * @returns Kod zdarzenia klawisza oczekiwany przez polecenie urządzenia.
 * @throws AndroidError, gdy nazwa klawisza nie jest rozpoznawana.
 */
function keyCode(key: string): string {
  const name = key.trim();
  const code = KEYS[name.toLowerCase()] ?? (KEYCODE.test(name.toUpperCase()) ? name.toUpperCase() : NUMERIC_KEY.test(name) ? name : undefined);
  if (code === undefined) throw new AndroidError("nieznany klawisz " + JSON.stringify(name) + " (np. enter, wstecz, home, tab, del, KEYCODE_…)");
  return code;
}

/**
 * Przygotowuje tekst do wpisania poleceniem urządzenia, które przyjmuje wyłącznie znaki ASCII, zamieniając
 * odstęp na sekwencję rozpoznawaną przez to polecenie.
 *
 * @param settings Konfiguracja puli Android wskazująca maksymalną długość tekstu.
 * @param text Tekst do wpisania.
 * @returns Tekst przygotowany i ujęty w cudzysłów powłoki.
 * @throws AndroidError, gdy tekst jest pusty, przekracza dopuszczalną długość albo zawiera znaki spoza ASCII.
 */
function typedText(settings: AndroidSettings, text: string): string {
  const printable = [...text].every((character) => character.charCodeAt(0) >= FIRST_PRINTABLE && character.charCodeAt(0) <= LAST_PRINTABLE);
  if (text === "" || text.length > settings.TYPE_MAX_CHARS || !printable) throw new AndroidError("pisz: od 1 do " + settings.TYPE_MAX_CHARS + " znaków ASCII (input text w Androidzie nie przyjmuje polskich znaków)");
  return unixQuote(text.replaceAll(" ", "%s"));
}

/**
 * Składa polecenie urządzenia Android dla pojedynczej akcji wejściowej: dotknięcia, przeciągnięcia, wpisania
 * tekstu albo zdarzenia klawisza.
 *
 * @param settings Konfiguracja puli Android wykorzystywana przy weryfikacji współrzędnych i tekstu.
 * @param action Akcja wejściowa do wykonania.
 * @returns Polecenie urządzenia odpowiadające zadanej akcji.
 * @throws AndroidError, gdy parametry akcji są niepoprawne.
 */
function touchCommand(settings: AndroidSettings, action: TouchAction): string {
  switch (action.action) {
    case "tap":
      return "input tap " + point(settings, action.x, action.y);
    case "swipe":
      return "input swipe " + point(settings, action.x, action.y) + " " + point(settings, action.x2, action.y2) + " " + settings.SWIPE_MS;
    case "type":
      return "input text " + typedText(settings, action.text);
    case "key":
      return "input keyevent " + keyCode(action.key);
  }
}

export { keyCode, touchCommand };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
