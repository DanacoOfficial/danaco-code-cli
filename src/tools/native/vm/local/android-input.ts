// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0

import type { TouchAction } from "../requests.ts";
import { AndroidError } from "./android-device.ts";
import type { AndroidSettings } from "./android-settings.ts";
import { unixQuote } from "./ssh.ts";

/** Nazwy klawiszy jak w maszynach Danaco (polskie i angielskie) → kody `input keyevent`. */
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

function point(settings: AndroidSettings, x: number, y: number): string {
  const valid = (value: number): boolean => Number.isInteger(value) && value >= 0 && value <= settings.MAX_COORDINATE;
  if (!valid(x) || !valid(y)) throw new AndroidError("współrzędne podaje się w pikselach ekranu od 0 do " + settings.MAX_COORDINATE);
  return x + " " + y;
}

/** Kod klawisza: nazwa z tabeli, `KEYCODE_…` albo kod liczbowy; inna nazwa jest błędem. */
function keyCode(key: string): string {
  const name = key.trim();
  const code = KEYS[name.toLowerCase()] ?? (KEYCODE.test(name.toUpperCase()) ? name.toUpperCase() : NUMERIC_KEY.test(name) ? name : undefined);
  if (code === undefined) throw new AndroidError("nieznany klawisz " + JSON.stringify(name) + " (np. enter, wstecz, home, tab, del, KEYCODE_…)");
  return code;
}

/** `input text` Androida przyjmuje wyłącznie ASCII; odstęp zapisuje się jako `%s`. */
function typedText(settings: AndroidSettings, text: string): string {
  const printable = [...text].every((character) => character.charCodeAt(0) >= FIRST_PRINTABLE && character.charCodeAt(0) <= LAST_PRINTABLE);
  if (text === "" || text.length > settings.TYPE_MAX_CHARS || !printable) throw new AndroidError("pisz: od 1 do " + settings.TYPE_MAX_CHARS + " znaków ASCII (input text w Androidzie nie przyjmuje polskich znaków)");
  return unixQuote(text.replaceAll(" ", "%s"));
}

/** Polecenie urządzenia jednego gestu dotyku, jak sterowanie maszyn Danaco. */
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
