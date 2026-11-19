// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Testy handlera kontekstu sesji hooków Danaco.

import { expect, test } from "bun:test";
import { SESSION_ENV_VARIABLES, sessionContext } from "../../src/hooks/danaco/handlers/session.ts";

test("sessionContext reports the session directory and adds the title and work directory when given", () => {
  const minimal = sessionContext({ sessionId: "s1", sessionDir: "/sessions/s1" });
  expect(minimal.action).toBe("context");
  expect(minimal.notice).toContain("/sessions/s1");
  const full = sessionContext({ sessionId: "s1", sessionDir: "/sessions/s1", title: "Build", workDir: "/work" });
  expect(full.notice).toContain("Build");
  expect(full.notice).toContain("/work");
  expect(SESSION_ENV_VARIABLES).toContain("DANACO_CODE_CLI_SESSION_ID");
});
