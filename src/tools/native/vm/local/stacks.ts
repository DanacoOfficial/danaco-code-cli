// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
/**
 * Moduł: native/vm/local/stacks — rejestr stosów uruchomieniowych pul lokalnych.
 *
 * Odpowiedzialność: moduł udostępnia niezmienne odwzorowanie identyfikatora puli lokalnej na
 * definicję jej stosu uruchomieniowego, dzięki czemu warstwa lokalna może wybrać implementację
 * właściwą dla żądanej puli bez rozgałęziania logiki w miejscu wywołania.
 *
 * Zależności: moduł korzysta z typu `Pool` identyfikującego pulę, z typu `LocalStack` opisującego
 * stos lokalny oraz z definicji stosów pul Linux, Windows, Android i sandbox projektowego.
 *
 * Autor: Danaco Official — Danaco Agent.
 * Wersja: 1.1.0.
 * Licencja: oprogramowanie własnościowe Danaco; wszelkie prawa zastrzeżone.
 */

import type { Pool } from "../names.ts";
import { ANDROID_STACK } from "./android.ts";
import { LINUX_STACK } from "./linux.ts";
import type { LocalStack } from "./stack.ts";
import { STUDIO_STACK } from "./studio.ts";
import { WINDOWS_STACK } from "./windows.ts";

/**
 * Niezmienne odwzorowanie identyfikatora puli lokalnej na definicję jej stosu uruchomieniowego.
 * Mapa obejmuje pule Linux, Windows, Android oraz sandbox projektowy i stanowi jedyne źródło
 * wyboru implementacji stosu dla danej puli.
 */
const LOCAL_STACKS: Readonly<Record<Pool, LocalStack>> = {
  linux: LINUX_STACK,
  windows: WINDOWS_STACK,
  android: ANDROID_STACK,
  "design-studio": STUDIO_STACK,
};

export { LOCAL_STACKS };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
