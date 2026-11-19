// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Testy zgodności ze zmiennymi środowiska powłoki pierwowzoru.

import { expect, test } from "bun:test";
import { withLegacyEnv } from "../../src/config/compat.ts";

test("legacy shell variables fill the matching engine variables", () => {
  const env = withLegacyEnv({ ANTHROPIC_BASE_URL: "http://127.0.0.1:18480", ANTHROPIC_AUTH_TOKEN: "t-1", CLAUDE_CONFIG_DIR: "/home/op/.danaco/config" });
  expect(env.DANACO_AUTH_API_URL).toBe("http://127.0.0.1:18480");
  expect(env.DANACO_AUTH_TOKEN).toBe("t-1");
  expect(env.DANACO_ACCOUNT_CONFIG_DIR).toBe("/home/op/.danaco/config");
});

test("an explicit engine variable wins over the legacy name", () => {
  const env = withLegacyEnv({ DANACO_AUTH_TOKEN: "danaco", ANTHROPIC_AUTH_TOKEN: "legacy" });
  expect(env.DANACO_AUTH_TOKEN).toBe("danaco");
});

test("token sources are tried in order of precedence", () => {
  const env = withLegacyEnv({ CLAUDE_CODE_OAUTH_TOKEN: "oauth", CLAUDE_CODE_SESSIONS_OAUTH_TOKEN: "sessions" });
  expect(env.DANACO_AUTH_TOKEN).toBe("oauth");
});

test("legacy subagent variables fill the native agent variables", () => {
  const env = withLegacyEnv({
    CLAUDE_CODE_SUBAGENT_MODEL: "opus",
    CLAUDE_CODE_MAX_CONCURRENT_SUBAGENTS: "4",
  });
  expect(env.DANACO_AGENT_DEFAULT_MODEL).toBe("opus");
  expect(env.DANACO_AGENTS_MAX_RUNNING).toBe("4");
});
