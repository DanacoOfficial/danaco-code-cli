// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0

import { expect, test } from "bun:test";
import { createBuiltinRegistry } from "../../src/commands/index.ts";
import { runSlash, snapshot } from "../../src/launcher/slash.ts";
import type { SlashHost } from "../../src/launcher/slash.ts";
import { contextReport, modelWindowInfo, resolveCoreConfig } from "../../src/core/index.ts";

const REPORT = { ...contextReport({ usedTokens: 0, model: modelWindowInfo(200000, 64000, "danaco-main", {}), setting: undefined, compactEnabled: true }, resolveCoreConfig({})), model: "danaco-main", compactEnabled: true };

function host(calls: string[]): SlashHost {
  return {
    engine: {
      model: "danaco-main",
      session: { id: "s-1", dir: "/tmp/s-1" },
      toolNames: ["mcp__live__read", "Read"],
      skills: ["coding"],
      programs: {
        tools: [],
        failures: {},
        servers: [{ name: "live", kind: "stdio", status: "connected" }],
        settled: async () => {},
        close() {},
      },
      setOutputStyle: (style: string) => {
        calls.push(style);
        return `Output style set to ${style}.`;
      },
      context: () => REPORT,
      instructions: { files: () => [] },
    } as unknown as SlashHost["engine"],
    registry: createBuiltinRegistry(),
    version: "1.1.0",
    cwd: "/work",
  };
}

test("the output-style command routes to the session and reports the change", async () => {
  const calls: string[] = [];
  const outcome = await runSlash(host(calls), "/output-style explanatory");
  expect(calls).toEqual(["explanatory"]);
  expect(outcome?.kind === "text" ? outcome.text : "").toContain("Output style set to explanatory.");
});

test("the snapshot feeds configured MCP servers with tool counts and managed skills", () => {
  const snap = snapshot(host([]));
  expect(snap.mcpServersConfigured).toEqual([{ name: "live", status: "connected", toolCount: 1 }]);
  expect(snap.skillsManaged).toEqual([{ name: "coding" }]);
});
