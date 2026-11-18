// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
import { expect, test } from "bun:test";
import { SESSION_ENV_VARIABLES, sessionContext } from "../../src/hooks/danaco/handlers/session.ts";
import { redactSecrets, secretsListing } from "../../src/hooks/danaco/handlers/secrets.ts";
import { postWriteGate } from "../../src/hooks/danaco/handlers/post-write.ts";
import { singleTestGate } from "../../src/hooks/danaco/handlers/single-test.ts";
import { directoryChange } from "../../src/hooks/danaco/handlers/directory.ts";

test("sessionContext reports the session directory and adds the title and work directory when given", () => {
  const minimal = sessionContext({ sessionId: "s1", sessionDir: "/sessions/s1" });
  expect(minimal.action).toBe("context");
  expect(minimal.notice).toContain("/sessions/s1");
  const full = sessionContext({ sessionId: "s1", sessionDir: "/sessions/s1", title: "Build", workDir: "/work" });
  expect(full.notice).toContain("Build");
  expect(full.notice).toContain("/work");
  expect(SESSION_ENV_VARIABLES).toContain("DANACO_CODE_CLI_SESSION_ID");
});

test("secretsListing lists only key names and redactSecrets never emits a secret value", () => {
  const listing = secretsListing(["B_KEY", "A_KEY"]);
  expect(listing.notice).toContain("A_KEY, B_KEY");
  const redacted = redactSecrets("token=sk-ant-oat01-abcdef", ["sk-ant-oat01-abcdef"]);
  expect(redacted).not.toContain("sk-ant-oat01-abcdef");
  expect(redacted).toContain("[REDACTED:");
});

test("postWriteGate limits naming-repair mode to read tools and writing the named file", () => {
  expect(postWriteGate({ tool: "Bash" }).action).toBe("allow");
  expect(postWriteGate({ tool: "Read", repairTarget: "/a.ts" }).action).toBe("allow");
  expect(postWriteGate({ tool: "Write", repairTarget: "/a.ts", targetPath: "/a.ts" }).action).toBe("allow");
  expect(postWriteGate({ tool: "Write", repairTarget: "/a.ts", targetPath: "/b.ts" }).action).toBe("deny");
  expect(postWriteGate({ tool: "Bash", repairTarget: "/a.ts" }).action).toBe("deny");
});

test("singleTestGate blocks the same test on unchanged code but allows a changed test or code", () => {
  const last = { command: "bun test", codeHash: "h1" };
  expect(singleTestGate("bun test", last, "h1").action).toBe("deny");
  expect(singleTestGate("bun test", last, "h2").action).toBe("allow");
  expect(singleTestGate("bun test x", last, "h1").action).toBe("allow");
  expect(singleTestGate("bun test", undefined, "h1").action).toBe("allow");
});

test("directoryChange injects context only when the working directory actually changed", () => {
  expect(directoryChange("/a", "/a").action).toBe("allow");
  const changed = directoryChange("/a", "/b");
  expect(changed.action).toBe("context");
  expect(changed.notice).toContain("/b");
});
