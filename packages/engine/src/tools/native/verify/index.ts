// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/tools/native/verify/index.ts
// Responsibility:   Moduł index.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

/**
 * Moduł: weryfikacja — punkt zbiorczy programu.
 *
 * Moduł udostępnia publiczny interfejs programu weryfikacyjnego: zestawia definicje narzędzi
 * uruchamianych przez Code CLI (uruchomienie testów, bramka jakości, rejestracja i sprawdzanie
 * dowodów oraz analiza kodu) w jedną niezmienną tablicę oraz ponownie eksportuje usługę
 * integracyjną wraz z jej typami widoków, aby inne obszary produktu mogły z niej korzystać bez
 * sięgania do modułów wewnętrznych.
 *
 * Zależności: definicje narzędzi z modułów analizy, bramki, dowodów i uruchamiania testów oraz
 * usługa integracyjna programu.
 * Autor: Danaco Official — Danaco Agent.
 * Wersja: 1.1.0.
 * Licencja: oprogramowanie własnościowe Danaco Official; wszelkie prawa zastrzeżone.
 */

import type { ToolDefinition } from "../core/index.ts";
import { codeAnalyze } from "./analyze.ts";
import { evidenceRecord, evidenceVerify } from "./evidencetools.ts";
import { testGate } from "./testgate.ts";
import { testRun } from "./testrun.ts";

/** Niezmienna tablica definicji narzędzi programu weryfikacyjnego udostępnianych Code CLI. */
const tools: readonly ToolDefinition[] = [testRun, testGate, evidenceRecord, evidenceVerify, codeAnalyze];

export { tools, testRun, testGate, evidenceRecord, evidenceVerify, codeAnalyze };
export { verifyService } from "./api.ts";
export type { VerifyApi, EvidenceView, SessionEvidenceView, DoneWhenView, RunView, VerdictView } from "./api.ts";
export type { TasksApi, TaskView } from "./evidencetools.ts";

/*
 * (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
 * Licencja własnościowa Danaco Official; redystrybucja, modyfikacja i użycie poza warunkami licencji są zabronione.
 * Kontakt wsparcia: support@danaco-group.pl.
 * Koniec pliku.
 */

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
