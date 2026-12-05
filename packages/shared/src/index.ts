// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/shared/src/index.ts
// Responsibility:   Moduł index.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

/**
 * Moduł: shared/index — publiczny interfejs sektora wspólnego.
 *
 * Odpowiedzialność: zbiera i ponownie udostępnia publiczne symbole modułów sektora wspólnego,
 * stanowiąc jedyny punkt wejścia do narzędzi podstawowych Code CLI: wyników, błędów,
 * identyfikatorów, źródła czasu, obliczania opóźnienia prób, sygnałów zdarzeń, operacji na
 * napisach, zapisu atomowego, kolejki kluczowanej, blokady pliku oraz serializacji JSON.
 *
 * Zależności: moduły sektora wspólnego wymienione w instrukcjach reeksportu.
 * Autor: Danaco Official — Danaco Agent.
 * Wersja: 1.1.0.
 * Licencja: oprogramowanie własnościowe Danaco; wszelkie prawa zastrzeżone.
 */

export * from "./result.ts";
export * from "./errors.ts";
export * from "./ids.ts";
export * from "./clock.ts";
export * from "./backoff.ts";
export * from "./events.ts";
export * from "./text.ts";
export * from "./atomic-write.ts";
export * from "./keyed-queue.ts";
export * from "./file-lock.ts";
export * from "./python-json.ts";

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
