// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0

import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import * as path from "node:path";
import { availability, findServer, languageFor, languageId, projectRoot, whichIn } from "../../../src/tools/lsp/servers.ts";
import { DENIED_MESSAGE, checkPath, isProtected, maskResult } from "../../../src/tools/lsp/guard.ts";
import { FrameParser, configurationValue, encode, pathToUri, readMessage, uriToPath } from "../../../src/tools/lsp/protocol.ts";
import { commandEnvironment, readLspSettings, readProtectedEntries } from "../../../src/tools/lsp/settings.ts";
import { ToolError } from "../../../src/tools/tool.ts";
import { TEST_ENV, makeProject, settings, withEnv, write } from "./helpers.ts";
import type { Project } from "./helpers.ts";

describe("server catalogue", () => {
  test("language detection ignores extension case and maps tsx, jsx and headers to their document ids", () => {
    expect(languageFor("a/b.PY")).toBe("python");
    expect(languageFor("x.tsx")).toBe("typescript");
    expect(languageId("x.tsx", "typescript")).toBe("typescriptreact");
    expect(languageId("x.ts", "typescript")).toBe("typescript");
    expect(languageId("x.h", "c")).toBe("c");
    expect(languageFor("notes.txt")).toBeNull();
  });

  test("find server uses the lookup function, the off switch and rejects unknown languages", () => {
    const which = (name: string) => (name === "pylsp" ? "/bin/" + name : null);
    expect(findServer("python", settings(), which)).toEqual(["/bin/pylsp"]);
    expect(findServer("go", settings(), which)).toBeNull();
    expect(availability(settings(), which)["python"]).toBe("pylsp");
    const gopls = () => "/bin/gopls";
    expect(findServer("go", settings(), gopls)).toEqual(["/bin/gopls"]);
    const restore = withEnv({ DANACO_TOOLS_LSP_SERVERS: "off" });
    try {
      expect(findServer("go", settings(), gopls)).toBeNull();
    } finally {
      restore();
    }
    expect(findServer("cobol", settings(), gopls)).toBeNull();
  });

  test("project root is the nearest directory with a marker, otherwise the file directory", () => {
    const project = makeProject();
    try {
      const nested = write(project.base, "a/b/c.py", "x = 1\n");
      expect(projectRoot(nested)).toBe(path.dirname(nested));
      write(project.base, "a/package.json", "{}");
      expect(projectRoot(nested)).toBe(path.join(project.base, "a"));
      expect(projectRoot(path.join(project.base, "a", "b"))).toBe(path.join(project.base, "a"));
    } finally {
      project.cleanup();
    }
  });

  test("settings raise idle seconds and max servers to at least one and treat invalid numbers as defaults", () => {
    const restore = withEnv({ DANACO_TOOLS_LSP_IDLE_S: "x", DANACO_TOOLS_LSP_MAX_SERVERS: "0" });
    try {
      const values = settings();
      expect([values.IDLE_S, values.MAX_SERVERS]).toEqual([300, 1]);
    } finally {
      restore();
    }
    const defaults = readLspSettings({});
    expect([defaults.IDLE_S, defaults.MAX_SERVERS, defaults.MAX_FILE_BYTES, defaults.MAX_FILES, defaults.DEFAULT_LIMIT, defaults.SEARCH_DEFAULT_LIMIT, defaults.DEFAULT_TIMEOUT_S, defaults.serversEnabled]).toEqual([300, 4, 1_000_000, 20_000, 100, 50, 20, true]);
    expect(readProtectedEntries({ DANACO_TOOLS_FILES_PATHS_PROTECTED: "/a::/b " })).toEqual(["/a", "/b"]);
  });

  test("the child process environment keeps allowed system variables and drops everything else", () => {
    const source = { PATH: "/bin", HOME: "/home/user", LC_TIME: "pl_PL", LC_AUTH_KEY: "x", DANACO_TOOLS_LSP_IDLE_S: "5", GITHUB_TOKEN: "t", EDITOR: undefined };
    expect(commandEnvironment(source)).toEqual({ PATH: "/bin", HOME: "/home/user", LC_TIME: "pl_PL" });
    expect(whichIn({ PATH: "/nonexistent" })("sh")).toBeNull();
    expect(whichIn({})("sh")).toBeNull();
  });
});

describe("path guard", () => {
  let project: Project;
  beforeEach(() => {
    project = makeProject();
  });
  afterEach(() => project.cleanup());

  test("protected paths cover listed entries, key directories, env files and system trees", () => {
    const restore = withEnv({ DANACO_TOOLS_FILES_PATHS_PROTECTED: path.join(project.root, "restricted") });
    try {
      expect(isProtected(path.join(project.root, "restricted", "keys.py"), project.root, TEST_ENV)).toBe(true);
      expect(isProtected(project.module, project.root, TEST_ENV)).toBe(false);
    } finally {
      restore();
    }
    expect(isProtected("/home/user/.ssh/id_rsa", project.root, TEST_ENV)).toBe(true);
    expect(isProtected("/srv/app/.env", project.root, TEST_ENV)).toBe(true);
    expect(isProtected("/srv/app/.env.example", project.root, TEST_ENV)).toBe(false);
    expect(isProtected("/root/x.py", project.root, TEST_ENV)).toBe(true);
    expect(isProtected("/etc/shadow", project.root, TEST_ENV)).toBe(true);
    expect(isProtected("", project.root, TEST_ENV)).toBe(true);
    expect(isProtected("a\0b", project.root, TEST_ENV)).toBe(true);
    expect(isProtected("~/.ssh/id_rsa", project.root, { HOME: "/home/user" })).toBe(true);
    expect(isProtected("~/notes.py", project.root, { HOME: project.root })).toBe(false);
  });

  test("check path returns the resolved path for allowed files and throws protected_path otherwise", () => {
    expect(checkPath("pkg/sample.py", project.root, TEST_ENV)).toBe(project.module);
    let caught: unknown;
    try {
      checkPath("/root/secret.py", project.root, TEST_ENV);
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(ToolError);
    expect((caught as ToolError).code).toBe("protected_path");
    expect((caught as ToolError).message).toBe(DENIED_MESSAGE);
  });

  test("mask result hides private keys, bearer tokens and long credential pairs but keeps short values and paths", () => {
    const masked = maskResult("-----BEGIN PRIVATE KEY-----\nabc\n-----END PRIVATE KEY-----\nAuthorization: Bearer abcdefghijklmnopqrstuvwxyz\nAPI_KEY=abcdefghijklmnopqrstu\nPORT_SECRET=12\nKEY_PATH=/very/long/path/to/the/key/file\n");
    expect(masked.text).toContain("[MASKED: private key]");
    expect(masked.text).toContain("Authorization: [MASKED: authorization header]");
    expect(masked.text).toContain("API_KEY=[MASKED: credential value]");
    expect(masked.text).toContain("PORT_SECRET=12");
    expect(masked.text).toContain("KEY_PATH=/very/long/path/to/the/key/file");
    expect(masked.found.length).toBeGreaterThanOrEqual(3);
    expect(maskResult("")).toEqual({ text: "", found: [] });
  });
});

describe("protocol", () => {
  test("frames round-trip through encode and read, and the stream parser handles split chunks", () => {
    const message = { jsonrpc: "2.0", id: 1, method: "x", params: { text: "zażółć" } };
    expect(readMessage(Buffer.concat([encode(message), encode({ id: 2 })]))).toEqual(message);
    const parser = new FrameParser();
    const bytes = Buffer.concat([encode(message), encode({ id: 2 })]);
    const first = parser.push(bytes.subarray(0, 10));
    const second = parser.push(bytes.subarray(10));
    expect([...first, ...second]).toEqual([message, { id: 2 }]);
  });

  test("stream edge cases: empty stream and short body give null, missing header, bad json and arrays give an empty message", () => {
    expect(readMessage(Buffer.from(""))).toBeNull();
    expect(readMessage(Buffer.from("Content-Length: 50\r\n\r\nshort"))).toBeNull();
    expect(readMessage(Buffer.from("X-Other: 1\r\n\r\n"))).toEqual({});
    expect(readMessage(Buffer.from("Content-Length: 5\r\n\r\n{abc}"))).toEqual({});
    expect(readMessage(Buffer.from("Content-Length: 2\r\n\r\n[]"))).toEqual({});
  });

  test("file uris are percent-encoded and decoded, and plain strings pass through", () => {
    const uri = pathToUri("/tmp/a b/ż.py");
    expect(uri.startsWith("file:///tmp/a%20b/")).toBe(true);
    expect(uriToPath(uri)).toBe("/tmp/a b/ż.py");
    expect(uriToPath("plain")).toBe("plain");
  });

  test("configuration values come from safe settings of the named server and null otherwise", () => {
    expect(configurationValue("rust-analyzer.procMacro", "rust-analyzer")).toEqual({ enable: false });
    expect(configurationValue("rust-analyzer.missing", "rust-analyzer")).toBeNull();
    expect(configurationValue("other", "rust-analyzer")).toBeNull();
    expect(configurationValue("", "pyright-langserver")).toBeNull();
  });
});
