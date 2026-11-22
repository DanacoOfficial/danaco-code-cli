// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: prompt-assembly (sektor core Danaco Code).
// Odpowiedzialność: moduł udostępnia marker rozdzielający część stałą od części dynamicznej
//   konfiguracji systemowej. Prompt systemowy składa procedura `composeSystemPrompt` sektora
//   pamięci podręcznej, a plan pamięci podręcznej usuwa marker przed wysłaniem żądania.
// Zależności: brak zależności modułowych; moduł udostępnia pojedynczą stałą tekstową.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

/**
 * Marker granicy między częścią stałą a dynamiczną konfiguracji systemowej.
 *
 * Cały tekst poprzedzający ten marker musi być identyczny bajt po bajcie między kolejnymi
 * żądaniami; w przeciwnym razie prefiks pamięci podręcznej zostaje unieważniony, co zwiększa
 * koszt żądania.
 */
const SYSTEM_PROMPT_DYNAMIC_BOUNDARY = "__SYSTEM_PROMPT_DYNAMIC_BOUNDARY__";

export { SYSTEM_PROMPT_DYNAMIC_BOUNDARY };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
