// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: index (sektor narzędzi natywnych mediów Danaco Code).
// Odpowiedzialność: moduł stanowi punkt zbiorczy sektora narzędzi mediów; agreguje definicje
//   narzędzi odczytu plików multimodalnych oraz interakcji głosowej, a także ponownie udostępnia
//   publiczne funkcje ustawień obszaru, magazynu zasobów oraz rejestru backendów przetwarzania.
// Zależności: definicje narzędzi `mediaRead` i `mediaVoice`, moduł ustawień obszaru, magazyn
//   zasobów, rejestr backendów przetwarzanych w procesie oraz typ `ToolDefinition` z sektora rdzenia.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import type { ToolDefinition } from "../core/index.ts";
import { mediaRead } from "./read.ts";
import { mediaVoice } from "./voice.ts";

/** Wykaz definicji narzędzi mediów udostępnianych przez ten moduł: odczyt plików multimodalnych oraz interakcja głosowa. */
const tools: readonly ToolDefinition[] = [mediaRead, mediaVoice];

export { tools, mediaRead, mediaVoice };
export { AREA, PREFIX, SERVICES, readMediaSettings } from "./settings.ts";
export { AssetStore, loadManifest } from "./assets.ts";
export { InProcessBackends, sharedBackends } from "./backends/index.ts";
export type { MediaSettings } from "./settings.ts";
export type * from "./backends/types.ts";
export type * from "./ports.ts";

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
