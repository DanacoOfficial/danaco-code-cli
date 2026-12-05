// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/tools/native/vm/local/stacks.ts
// Responsibility:   Moduł stacks.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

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

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
