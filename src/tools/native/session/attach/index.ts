// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł: punkt zbiorczy programu załączników Code CLI.
// Odpowiedzialność: moduł zestawia definicję narzędzia SessionAttach w tablicę oraz ponownie eksportuje kontrakt
// z klientem okienkowym, magazyn załączników i rozpoznawanie typu plików wraz z ich typami.
// Zależności: moduł korzysta z rdzenia narzędzi oraz z modułów attach, contract, detect, inspect i store programu załączników.

import type { ToolDefinition } from "../../core/index.ts";
import { sessionAttach } from "./attach.ts";

/** Niezmienna tablica definicji narzędzi programu załączników: SessionAttach. */
const tools: readonly ToolDefinition[] = [sessionAttach];

export { tools, sessionAttach };
export type { AttachWorkspace } from "./attach.ts";
export { UploadRegistry, actionInput, WINDOW_CALL } from "./contract.ts";
export type { AttachUpload, AttachSource, AttachEvent, AttachWindow, AttachAction } from "./contract.ts";
export type { MediaAdvisor } from "./inspect.ts";
export { AttachStore } from "./store.ts";
export type { AttachRecord } from "./store.ts";
export { detect } from "./detect.ts";
export type { Category, Detected } from "./detect.ts";

// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe produktu Danaco Code udostępniane na warunkach licencji własnościowej;
// redystrybucja oraz modyfikacja bez pisemnej zgody podmiotu uprawnionego są zabronione.
// Wsparcie: support@danaco-group.pl.
// Koniec pliku.
