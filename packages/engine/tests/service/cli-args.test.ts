// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/service/cli-args.test.ts
// Responsibility:   Testy argumentów trybu wydruku i trybu strumieniowego: odczyt flag i treści, wybór pętli usługi oraz sprawdzenie zgodności flag z komunikatami pierwowzoru.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0
// License:          see the LICENSE file or https://www.danaco-group.pl

import { expect, test } from "bun:test";
import {
  checkStreamOptions,
  parseCliArguments,
  permissionFlags,
  sessionFlagEnd,
  usesServiceFlags,
} from "@danaco-code-cli/engine/service/cli-args.ts";

function error(argv: string[]): string | undefined {
  const checked = checkStreamOptions(parseCliArguments(argv));
  return checked.ok ? undefined : checked.error;
}

test("the print flag does not swallow a following flag as the prompt", () => {
  const argv = ["-p", "--input-format", "stream-json", "--output-format=stream-json"];
  const options = parseCliArguments(argv);
  expect(options.print).toBe(true);
  expect(options.prompt).toBeUndefined();
  expect(options.inputFormat).toBe("stream-json");
  expect(options.outputFormat).toBe("stream-json");
});

test("the prompt is taken after the print flag and from the remaining arguments", () => {
  expect(parseCliArguments(["-p", "hello", "world"]).prompt).toBe("hello world");
  const bare = parseCliArguments(["say", "hi"]);
  expect(bare.prompt).toBe("say hi");
  expect(bare.print).toBe(true);
});

test("only stream-related flags route the call to the service loop", () => {
  expect(usesServiceFlags(parseCliArguments(["-p", "hi"]))).toBe(false);
  expect(usesServiceFlags(parseCliArguments(["-p", "hi", "--output-format", "json"]))).toBe(true);
  expect(usesServiceFlags(parseCliArguments(["-p", "hi", "--verbose"]))).toBe(true);
});

test("permission mode, turn limit and verbose output without print mode keep the interactive terminal session", () => {
  expect(usesServiceFlags(parseCliArguments(["--verbose"]))).toBe(false);
  expect(usesServiceFlags(parseCliArguments(["--permission-mode", "plan"]))).toBe(false);
  expect(usesServiceFlags(parseCliArguments(["--max-turns", "3"]))).toBe(false);
  expect(usesServiceFlags(parseCliArguments(["-p", "hi", "--permission-mode", "plan"]))).toBe(true);
  expect(usesServiceFlags(parseCliArguments(["-p", "hi", "--max-turns", "3"]))).toBe(true);
});

test("flags never become part of the prompt and unknown flags are listed separately", () => {
  const options = parseCliArguments(["--add-dir", "/tmp", "--allowedTools", "Read", "--bogus", "-x", "-p", "hello"]);
  expect(options.prompt).toBe("hello");
  expect(options.addDirs).toEqual(["/tmp"]);
  expect(options.allowedTools).toEqual(["Read"]);
  expect(options.unknown).toEqual(["--bogus", "-x"]);
  expect(parseCliArguments(["--bogus=1", "-p", "x"]).unknown).toEqual(["--bogus"]);
  expect(parseCliArguments(["-", "-p", "x"]).unknown).toEqual([]);
});

test("help, system prompt and the permission bypass flag are read", () => {
  expect(parseCliArguments(["--help"]).help).toBe(true);
  expect(parseCliArguments(["-h"]).help).toBe(true);
  expect(parseCliArguments(["--system-prompt", "Odpowiadaj krótko."]).systemPrompt).toBe("Odpowiadaj krótko.");
  const bypass = parseCliArguments(["--dangerously-skip-permissions"]);
  expect(bypass.dangerouslySkipPermissions).toBe(true);
  expect(bypass.unknown).toEqual([]);
  expect(permissionFlags(bypass).cli).toEqual({ mode: "bypassPermissions" });
  expect(permissionFlags(parseCliArguments(["--dangerously-skip-permissions", "--permission-mode", "plan"])).cli).toEqual({ mode: "plan" });
});

test("stream input requires stream output", () => {
  expect(error(["--input-format", "stream-json"])).toBe(
    "Error: --input-format=stream-json requires output-format=stream-json.",
  );
});

test("stream input and output without print is accepted as the serve mode", () => {
  const serve = ["--input-format", "stream-json", "--output-format", "stream-json", "--verbose"];
  expect(error(serve)).toBeUndefined();
  expect(error([...serve, "--attach-serve"])).toBeUndefined();
  expect(error([...serve, "--include-partial-messages"])).toBeUndefined();
  expect(error(["--input-format", "stream-json", "--output-format", "stream-json"])).toBeUndefined();
});

test("an unknown input format is refused", () => {
  expect(error(["-p", "x", "--input-format", "yaml"])).toBe('Error: Invalid input format "yaml".');
});

test("stream output in print mode requires verbose", () => {
  expect(error(["-p", "x", "--output-format", "stream-json"])).toBe(
    "Error: When using --print, --output-format=stream-json requires --verbose",
  );
  expect(error(["-p", "x", "--output-format", "stream-json", "--verbose"])).toBeUndefined();
});

test("partial messages and replayed user messages need stream formats", () => {
  expect(error(["-p", "x", "--include-partial-messages", "--output-format", "json"])).toBe(
    "Error: --include-partial-messages requires --print and --output-format=stream-json.",
  );
  expect(error(["-p", "x", "--replay-user-messages", "--output-format", "json"])).toContain(
    "--replay-user-messages requires both",
  );
});

test("the permission mode and turn limit are validated and converted", () => {
  expect(error(["-p", "x", "--permission-mode", "wild"])).toContain("'--permission-mode <mode>'");
  expect(error(["-p", "x", "--max-turns", "0"])).toContain("'--max-turns <turns>'");
  const checked = checkStreamOptions(
    parseCliArguments(["-p", "x", "--permission-mode", "plan", "--max-turns", "4"]),
  );
  expect(checked.ok && checked.settings.permissionMode).toBe("plan");
  expect(checked.ok && checked.settings.maxTurns).toBe(4);
});

test("session flags are read into the options and do not route the call to the service loop", () => {
  const options = parseCliArguments(["-p", "--resume", "abc", "--output-format", "json"]);
  expect(options.resume).toBe("abc");
  expect(usesServiceFlags(parseCliArguments(["-r", "abc"]))).toBe(false);
  expect(usesServiceFlags(parseCliArguments(["--session-id", "11111111-2222-4333-8444-555555555555"]))).toBe(false);
  const all = parseCliArguments([
    "-c",
    "--fork-session",
    "--no-session-persistence",
    "--resume-session-at",
    "entry",
    "--resume-drops-turn=turn",
    "-p",
    "hi",
  ]);
  expect(all.continue).toBe(true);
  expect(all.forkSession).toBe(true);
  expect(all.noSessionPersistence).toBe(true);
  expect(all.resumeSessionAt).toBe("entry");
  expect(all.resumeDropsTurn).toBe("turn");
  expect(all.prompt).toBe("hi");
  expect(parseCliArguments(["--continue"]).continue).toBe(true);
  expect(parseCliArguments(["--resume", "abc", "--reply-on-resume", "-p", "x"]).replyOnResume).toBe(true);
  expect(parseCliArguments(["-p", "x"]).replyOnResume).toBe(false);
});

test("the resume flag takes an optional value like the original", () => {
  expect(parseCliArguments(["--resume"]).resume).toBe(true);
  expect(parseCliArguments(["-r", "-p", "x"]).resume).toBe(true);
  expect(parseCliArguments(["--resume=my title"]).resume).toBe("my title");
  expect(parseCliArguments(["--resume="]).resume).toBe(true);
  const titled = parseCliArguments(["--resume", "my title", "-p", "question"]);
  expect(titled.resume).toBe("my title");
  expect(titled.prompt).toBe("question");
});

test("the terminal parser skips session flags together with their values", () => {
  const argv = ["--resume", "abc", "--session-id", "id", "-c", "--resume-session-at=x", "--resume", "-p", "hello"];
  expect(sessionFlagEnd(argv, 0)).toBe(1);
  expect(sessionFlagEnd(argv, 2)).toBe(3);
  expect(sessionFlagEnd(argv, 4)).toBe(4);
  expect(sessionFlagEnd(argv, 5)).toBe(5);
  expect(sessionFlagEnd(argv, 6)).toBe(6);
  expect(sessionFlagEnd(argv, 7)).toBeUndefined();
  expect(sessionFlagEnd(["--model", "m"], 0)).toBeUndefined();
});

test("shell flags are accepted without becoming the prompt", () => {
  const argv = [
    "-p",
    "--managed-settings",
    "/m.json",
    "--append-system-prompt",
    "extra",
    "--mcp-config",
    "/mcp.json",
    "--tools",
    "Read,Bash",
    "--style",
    "concise",
    "--effort",
    "high",
    "--betas=a,b",
    "--strict-mcp-config",
    "--add-dir",
    "/x",
    "hello world",
  ];
  const options = parseCliArguments(argv);
  expect(options.managedSettings).toBe("/m.json");
  expect(options.appendSystemPrompt).toBe("extra");
  expect(options.mcpConfig).toEqual(["/mcp.json"]);
  expect(options.strictMcpConfig).toBe(true);
  expect(options.tools).toBe("Read,Bash");
  expect(options.style).toBe("concise");
  expect(options.prompt).toBe("hello world");
});

test("session id is separate from resume and attach-serve routes to the service", () => {
  const withId = parseCliArguments(["-p", "x", "--session-id", "s1"]);
  expect(withId.sessionId).toBe("s1");
  expect(withId.resume).toBeUndefined();
  expect(usesServiceFlags(parseCliArguments(["--attach-serve", "--socket", "/s.sock"]))).toBe(true);
  expect(parseCliArguments(["--attach-serve", "--socket", "/s.sock"]).socket).toBe("/s.sock");
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
