// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/shared/src/backoff.ts
// Responsibility:   Moduł backoff.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

/**
 * Moduł: shared/backoff — obliczanie opóźnienia przed ponowieniem żądania.
 *
 * Odpowiedzialność: wyznacza czas oczekiwania przed kolejną próbą wykonania żądania według
 * schematu wzrostu wykładniczego z górnym ograniczeniem oraz z opcjonalnym losowym rozrzutem,
 * co ogranicza zjawisko jednoczesnego ponawiania prób przez wiele klientów.
 *
 * Zależności: brak zależności zewnętrznych; moduł korzysta wyłącznie z typów wbudowanych.
 * Autor: Danaco Official — Danaco Agent.
 * Wersja: 1.1.0.
 * Licencja: oprogramowanie własnościowe Danaco; wszelkie prawa zastrzeżone.
 */

/**
 * Sposób losowego rozrzutu opóźnienia: `none` — brak; `proportional` — dodaje do opóźnienia
 * ułamek do `ratio`; `symmetric` — odchyla w obie strony o `ratio`; `full` — losuje między
 * `floorMs` a opóźnieniem.
 */
type Jitter =
  | { kind: "none" }
  | { kind: "proportional"; ratio: number }
  | { kind: "symmetric"; ratio: number }
  | { kind: "full"; floorMs: number };

/**
 * Dane jednego wyliczenia: numer próby liczony od 1, opóźnienie bazowe, sufit, mnożnik wzrostu,
 * rozrzut i źródło losowości.
 */
interface BackoffInput {
  attempt: number;
  baseMs: number;
  capMs?: number;
  factor?: number;
  jitter?: Jitter;
  random?: () => number;
}

/**
 * Zwraca opóźnienie w milisekundach: `baseMs · factor^(attempt−1)`, ograniczone do `capMs`, po
 * czym nakłada wybrany rozrzut.
 */
function backoff(input: BackoffInput): number {
  const cap = input.capMs ?? Number.POSITIVE_INFINITY;
  const factor = input.factor ?? 2;
  const jitter = input.jitter ?? { kind: "none" };
  const random = input.random ?? Math.random;
  const delay = Math.min(cap, input.baseMs * factor ** (input.attempt - 1));
  switch (jitter.kind) {
    case "none":
      return delay;
    case "proportional":
      return delay + random() * jitter.ratio * delay;
    case "symmetric":
      return Math.max(0, delay + delay * jitter.ratio * (2 * random() - 1));
    case "full": {
      const floor = Math.min(jitter.floorMs, delay);
      return floor + random() * (delay - floor);
    }
  }
}

export { backoff };
export type { BackoffInput, Jitter };

/*
 * (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
 * Oprogramowanie własnościowe; użycie, zwielokrotnianie i rozpowszechnianie wyłącznie na
 * warunkach umowy licencyjnej zawartej z Danaco.
 * Kontakt wsparcia: support@danaco-group.pl.
 * Koniec pliku.
 */

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
