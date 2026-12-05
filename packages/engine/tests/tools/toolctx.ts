// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/tools/toolctx.ts
// Responsibility:   Moduł toolctx.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { resolveConfig } from "@danaco-code-cli/config/index.ts";
import { systemClock } from "@danaco-code-cli/shared/index.ts";
import type { PermissionDecision, ToolContext } from "@danaco-code-cli/engine/tools/tool.ts";
import type { ViewModel } from "@danaco-code-cli/engine/view/index.ts";

interface TestContext extends ToolContext {
  emitted: ViewModel[];
  requests: unknown[];
}

function toolContext(decision: PermissionDecision = { behavior: "allow" }, overrides: Partial<ToolContext> = {}): TestContext {
  const emitted: ViewModel[] = [];
  const requests: unknown[] = [];
  const base: ToolContext = {
    config: resolveConfig({}),
    env: {},
    clock: systemClock,
    signal: new AbortController().signal,
    cwd: "/tmp",
    session: { dir: "/tmp", id: "tool-test" },
    emit: (view) => emitted.push(view),
    permission: async (request) => {
      requests.push(request);
      return decision;
    },
  };
  return Object.assign(base, overrides, { emitted, requests });
}

export { toolContext };
export type { TestContext };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
