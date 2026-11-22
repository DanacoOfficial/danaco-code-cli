// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: files/write/index (program files, sektor narzędzi natywnych Danaco Code).
// Odpowiedzialność: moduł gromadzi i udostępnia publiczne definicje narzędzi zapisu programu
//   files (zapis pliku, edycja pliku oraz edycja notebooka) na potrzeby rejestru zbiorczego,
//   a także reeksportuje typy interfejsu diagnostyki i rejestru odczytów.
// Zależności: typ `ToolDefinition` z sektora rdzenia narzędzi oraz moduły `edit`, `notebook`,
//   `write` i `common` tego podkatalogu.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import type { ToolDefinition } from "../../core/index.ts";
import { edit } from "./edit.ts";
import { notebookEdit } from "./notebook.ts";
import { write } from "./write.ts";

/** Zbiór publicznych definicji narzędzi zapisu programu files przekazywany rejestrowi zbiorczemu narzędzi. */
const tools: readonly ToolDefinition[] = [write, edit, notebookEdit];

export { tools, write, edit, notebookEdit };
export type { DiagnosticsProvider, ReadLedger } from "./common.ts";

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
