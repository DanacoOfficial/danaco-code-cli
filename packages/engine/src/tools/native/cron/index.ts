// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/tools/native/cron/index.ts
// Responsibility:   moduł gromadzi definicje narzędzi harmonogramu sesji (CronCreate, CronList oraz CronDelete) i udostępnia je zarówno jako wspólny, niemodyfikowalny wykaz, jak i jako pojedyncze pozycje.
// Dependencies:     moduł korzysta z typu ToolDefinition rdzenia narzędzi oraz z definicji narzędzi modułów create, delete i list programu harmonogramu.
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import type { ToolDefinition } from "../core/index.ts";
import { cronCreate } from "./create.ts";
import { cronDelete } from "./delete.ts";
import { cronList } from "./list.ts";

/** Niemodyfikowalny wykaz definicji narzędzi harmonogramu udostępnianych przez program. */
const tools: readonly ToolDefinition[] = [cronCreate, cronList, cronDelete];

export { tools, cronCreate, cronList, cronDelete };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
