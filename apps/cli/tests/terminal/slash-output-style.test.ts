// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           apps/cli/tests/terminal/slash-output-style.test.ts
// Responsibility:   Moduł slash-output-style.test.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { expect, test } from "bun:test";
import { createBuiltinRegistry } from "@danaco-code-cli/engine/commands/index.ts";
import { runSlash, snapshot } from "../../src/terminal/slash.ts";
import type { SlashHost } from "../../src/terminal/slash.ts";
import { contextReport, modelWindowInfo, resolveCoreConfig } from "@danaco-code-cli/engine/core/index.ts";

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
        return `Ustawiono styl odpowiedzi: ${style}.`;
      },
      outputStyles: () => STYLES,
      context: () => REPORT,
      instructions: { files: () => [] },
    } as unknown as SlashHost["engine"],
    registry: createBuiltinRegistry(),
    version: "1.1.0",
    cwd: "/work",
  };
}

const STYLES = [
  { name: "default", description: "Domyślne zachowanie Code CLI bez dodatkowych wytycznych stylu.", source: "built-in" as const, active: false },
  { name: "Concise", description: "Odpowiada krótko.", source: "built-in" as const, active: true },
  { name: "Mine", description: "Styl konta.", source: "user" as const, active: false },
];

function textOf(outcome: Awaited<ReturnType<typeof runSlash>>): string {
  return outcome?.kind === "text" ? outcome.text : "";
}

test("the output-style command with a name routes to the session and shows only its message", async () => {
  const calls: string[] = [];
  const outcome = await runSlash(host(calls), "/output-style explanatory");
  expect(calls).toEqual(["explanatory"]);
  expect(textOf(outcome)).toBe("Ustawiono styl odpowiedzi: explanatory.");
});

test("the output-style command trims the name and keeps spaces inside it", async () => {
  const calls: string[] = [];
  await runSlash(host(calls), "/output-style   my style  ");
  expect(calls).toEqual(["my style"]);
});

test("the output-style command without a name lists the styles, marks the current one and changes nothing", async () => {
  const calls: string[] = [];
  const text = textOf(await runSlash(host(calls), "/output-style"));
  expect(calls).toEqual([]);
  expect(text.split("\n")[0]).toBe("Style odpowiedzi (bieżący: Concise):");
  expect(text).toContain("  default  Domyślne zachowanie Code CLI bez dodatkowych wytycznych stylu. [wbudowany]");
  expect(text).toContain("* Concise  Odpowiada krótko. [wbudowany]");
  expect(text).toContain("  Mine     Styl konta. [konto]");
  expect(text).toContain("Użycie: /output-style <nazwa stylu>.");
});

test("the output-style command without a name reports that the choice is unavailable when the host has no styles", async () => {
  const bare = host([]);
  (bare.engine as unknown as { outputStyles?: unknown }).outputStyles = undefined;
  expect(textOf(await runSlash(bare, "/output-style"))).toBe("Wybór stylu odpowiedzi nie jest dostępny w tej sesji.");
});

test("the snapshot feeds configured MCP servers with tool counts and managed skills", () => {
  const snap = snapshot(host([]));
  expect(snap.mcpServersConfigured).toEqual([{ name: "live", status: "connected", toolCount: 1 }]);
  expect(snap.skillsManaged).toEqual([{ name: "coding" }]);
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
