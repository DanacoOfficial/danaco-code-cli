// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/config/tests/compat.test.ts
// Responsibility:   Testy zgodności ze zmiennymi środowiska powłoki pierwowzoru.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { expect, test } from "bun:test";
import { withLegacyEnv } from "@danaco-code-cli/config/compat.ts";

test("legacy shell variables fill the matching product variables", () => {
  const env = withLegacyEnv({ CLAUDE_CODE_TMPDIR: "/tmp/sesje" });
  expect(env.DANACO_ENGINE_TMPDIR).toBe("/tmp/sesje");
});

test("an explicit product variable wins over the legacy name", () => {
  const env = withLegacyEnv({ DANACO_ENGINE_TMPDIR: "/tmp/danaco", CLAUDE_CODE_TMPDIR: "/tmp/stary" });
  expect(env.DANACO_ENGINE_TMPDIR).toBe("/tmp/danaco");
});

test("no legacy variable of a model provider fills the credential of the user", () => {
  const env = withLegacyEnv({ ANTHROPIC_API_KEY: "k", ANTHROPIC_AUTH_TOKEN: "t", CLAUDE_CODE_OAUTH_TOKEN: "o", ANTHROPIC_BASE_URL: "https://dostawca.example.test" });
  expect(Object.keys(env).filter((name) => name.startsWith("DANACO_"))).toEqual([]);
});

test("legacy subagent variables fill the native agent variables", () => {
  const env = withLegacyEnv({
    CLAUDE_CODE_SUBAGENT_MODEL: "opus",
    CLAUDE_CODE_MAX_CONCURRENT_SUBAGENTS: "4",
  });
  expect(env.DANACO_CODE_CLI_AGENT_DEFAULT_MODEL).toBe("opus");
  expect(env.DANACO_CODE_CLI_AGENTS_MAX_RUNNING).toBe("4");
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
