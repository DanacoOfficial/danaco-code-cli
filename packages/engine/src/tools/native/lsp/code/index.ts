// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/tools/native/lsp/code/index.ts
// Responsibility:   moduł zbiera narzędzia warstwy operacji na kodzie — zmianę nazwy symbolu oraz przegląd profilu projektu — w jeden zestaw gotowy do rejestracji i udostępnia nazwy oraz typy usług językowej i plikowej wykorzystywanych przez te narzędzia.
// Dependencies:     definicja narzędzia z sektora rdzenia oraz narzędzia i typy z modułów profile, rename i services warstwy operacji na kodzie.
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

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

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
