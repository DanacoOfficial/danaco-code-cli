// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł: punkt wejścia zestawu narzędzi pul maszyn wirtualnych.
// Odpowiedzialność: moduł składa publiczny zestaw narzędzi pul maszyn wirtualnych, obejmujący
// narzędzie katalogu oraz narzędzia generowane dla poszczególnych pul i operacji, a następnie
// reeksportuje typy i funkcje warstwy backendów oraz żądań na potrzeby integracji.
// Zależności: moduł korzysta z typu ToolDefinition rdzenia narzędzi oraz z modułów catalog,
// factory, backend i requests tego pakietu.

import type { ToolDefinition } from "../core/index.ts";
import { vmCatalog } from "./catalog.ts";
import { buildPoolTools } from "./factory.ts";

/** Publiczny zestaw narzędzi pul: narzędzie katalogu oraz narzędzia wygenerowane dla każdej pary puli i operacji. */
const tools: readonly ToolDefinition[] = [vmCatalog, ...buildPoolTools()];

export { tools };
export { BACKENDS_SERVICE, FORMS, createBackends } from "./backend.ts";
export type { BackendCall, FormCapability, VmBackend, VmBackends, VmForm, VmResult } from "./backend.ts";
export type { OperationName, OperationOf, PointerAction, RenderOptions, RenderRequest, TouchAction, VmOperation, VmRequest } from "./requests.ts";

// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe produktu Danaco Code udostępniane na warunkach licencji własnościowej;
// redystrybucja oraz modyfikacja bez pisemnej zgody podmiotu uprawnionego są zabronione.
// Wsparcie: support@danaco-group.pl.
// Koniec pliku.
