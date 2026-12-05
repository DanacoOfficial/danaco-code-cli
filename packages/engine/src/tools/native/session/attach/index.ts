// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/tools/native/session/attach/index.ts
// Responsibility:   moduł zestawia definicję narzędzia SessionAttach w tablicę oraz ponownie eksportuje kontrakt z klientem okienkowym, magazyn załączników i rozpoznawanie typu plików wraz z ich typami.
// Dependencies:     moduł korzysta z rdzenia narzędzi oraz z modułów attach, contract, detect, inspect i store programu załączników.
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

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

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
