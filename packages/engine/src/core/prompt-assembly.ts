// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/core/prompt-assembly.ts
// Responsibility:   moduł udostępnia marker rozdzielający część stałą od części dynamicznej konfiguracji systemowej. Prompt systemowy składa procedura `composeSystemPrompt` sektora pamięci podręcznej, a plan pamięci podręcznej usuwa marker przed wysłaniem żądania.
// Dependencies:     brak zależności modułowych; moduł udostępnia pojedynczą stałą tekstową.
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

/**
 * Marker granicy między częścią stałą a dynamiczną konfiguracji systemowej.
 *
 * Cały tekst poprzedzający ten marker musi być identyczny bajt po bajcie między kolejnymi
 * żądaniami; w przeciwnym razie prefiks pamięci podręcznej zostaje unieważniony, co zwiększa
 * koszt żądania.
 */
const SYSTEM_PROMPT_DYNAMIC_BOUNDARY = "__SYSTEM_PROMPT_DYNAMIC_BOUNDARY__";

export { SYSTEM_PROMPT_DYNAMIC_BOUNDARY };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
