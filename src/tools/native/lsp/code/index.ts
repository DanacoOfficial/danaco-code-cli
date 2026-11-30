// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: lsp/code/index (sektor narzędzi natywnych Danaco Code).
// Odpowiedzialność: moduł zbiera narzędzia warstwy operacji na kodzie — zmianę nazwy symbolu oraz
//   przegląd profilu projektu — w jeden zestaw gotowy do rejestracji i udostępnia nazwy oraz typy
//   usług językowej i plikowej wykorzystywanych przez te narzędzia.
// Zależności: definicja narzędzia z sektora rdzenia oraz narzędzia i typy z modułów profile, rename
//   i services warstwy operacji na kodzie.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import type { ToolDefinition } from "../../core/index.ts";
import { codeProfile } from "./profile.ts";
import { codeRename } from "./rename.ts";

/** Niezmienna tablica definicji narzędzi podprogramu kodu: CodeRename i CodeProfile. */
const tools: readonly ToolDefinition[] = [codeRename, codeProfile];

export { tools, codeRename, codeProfile };
export { LANGUAGE_SERVICE, PROJECT_FILES_SERVICE } from "./services.ts";
export type { LanguageService, LanguageRenameRequest, LanguageRenameResult, LanguageTextEdit, LanguageProblem, ProjectFilesService } from "./services.ts";
export type { RenamePayload } from "./rename.ts";
export type { Profile, Section } from "./profile.ts";

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
