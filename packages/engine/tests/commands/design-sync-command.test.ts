// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/commands/design-sync-command.test.ts
// Responsibility:   Implements design-sync-command.test.
// Dependencies:     none
// Author:           Danaco Official
// Version:          1.0.0
// License:          see the LICENSE file or https://www.danaco-group.pl

import { expect, test } from "bun:test";
import { createBuiltinRegistry } from "@danaco-code-cli/engine/commands/index.ts";
import type { CommandContext } from "@danaco-code-cli/engine/commands/index.ts";

const CONTEXT = {} as CommandContext;

test("/design-sync is a prompt command naming the design-sync skill", async () => {
  const command = createBuiltinRegistry().find("design-sync")!;
  expect(command.kind).toBe("prompt");
  const result = await command.run("", CONTEXT);
  expect(result.text).toContain("skilla design-sync");
  expect(result.text).not.toContain("Zakres:");
});

test("/design-sync passes the scope argument to the prompt", async () => {
  const command = createBuiltinRegistry().find("design-sync")!;
  const result = await command.run("packages/ui", CONTEXT);
  expect(result.text).toContain("Zakres: packages/ui.");
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
