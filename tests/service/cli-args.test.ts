// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Testy argumentów trybu wydruku i trybu strumieniowego: odczyt flag i treści, wybór pętli usługi
// oraz sprawdzenie zgodności flag z komunikatami pierwowzoru.

import { expect, test } from "bun:test";
import {
  checkStreamOptions,
  parseCliArguments,
  usesServiceFlags,
} from "../../src/service/cli-args.ts";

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
  expect(usesServiceFlags(parseCliArguments(["--verbose"]))).toBe(true);
});

test("stream input requires stream output and print mode", () => {
  expect(error(["--input-format", "stream-json"])).toBe(
    "Error: --input-format=stream-json requires output-format=stream-json.",
  );
  const noPrint = ["--input-format", "stream-json", "--output-format", "stream-json", "--verbose"];
  expect(error(noPrint)).toBe("Error: --input-format=stream-json requires --print.");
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

test("the resume flag routes the call to the service loop and keeps the session id", () => {
  const options = parseCliArguments(["-p", "--resume", "abc", "--output-format", "json"]);
  expect(options.resume).toBe("abc");
  expect(usesServiceFlags(parseCliArguments(["-r", "abc"]))).toBe(true);
});
