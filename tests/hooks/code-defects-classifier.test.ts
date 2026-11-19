// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Testy klasyfikatora wyjścia modelu oraz ekstrakcji i skanowania źródła w wykrywaniu wad kodu.

import { expect, test } from "bun:test";
import { runLoop } from "../../src/engine/loop.ts";
import type { LoopOptions } from "../../src/engine/loop.ts";
import { scanSource } from "../../src/hooks/danaco/quality/code-defects/comments.ts";
import { createOutputClassifier, heredocWrites } from "../../src/hooks/danaco/quality/code-defects/classifier.ts";
import { commitMessagesFromCommand, proposedChange, sourceStyle } from "../../src/hooks/danaco/quality/code-defects/extract.ts";
import type { MessageStreamResult } from "../../src/sdk/messages.ts";
import type { StreamEvent } from "../../src/sdk/stream-events.ts";
import type { Message } from "../../src/sdk/types.ts";

const ROOT = "/danaco-nexus/danaco-projects/danaco-code/";

// Zdarzenia strumienia jednego wywołania narzędzia, z wejściem JSON podzielonym na kawałki.
function toolEvents(name: string, input: Record<string, unknown>, chunk = 12): StreamEvent[] {
  const json = JSON.stringify(input);
  const events: StreamEvent[] = [{ type: "content_block_start", index: 0, content_block: { type: "tool_use", id: "t1", name, input: {} } } as StreamEvent];
  for (let at = 0; at < json.length; at += chunk)
    events.push({ type: "content_block_delta", index: 0, delta: { type: "input_json_delta", partial_json: json.slice(at, at + chunk) } } as StreamEvent);
  events.push({ type: "content_block_stop", index: 0 } as StreamEvent);
  return events;
}

// Zwraca numer zdarzenia, przy którym klasyfikator odrzucił wywołanie, i powód, albo brak
// odrzucenia.
function classify(events: StreamEvent[], env: Record<string, string> = {}, files: Record<string, string> = {}) {
  const classifier = createOutputClassifier({ env, cwd: ROOT, readText: (path) => files[path] });
  for (const [index, event] of events.entries()) {
    const rejection = classifier.observe(event);
    if (rejection !== undefined) return { index, total: events.length, rejection };
  }
  return undefined;
}

const DEFECTIVE = "// Krok 3: pobiera dane (D-12).\nexport const total = 1;\n" + "export const other = 2;\n".repeat(20);

test("a defect in a completed line stops the write while its content is still being received", () => {
  const result = classify(toolEvents("Write", { file_path: ROOT + "src/x/total.ts", content: DEFECTIVE }));
  expect(result).toBeDefined();
  expect(result!.index).toBeLessThan(result!.total - 1);
  expect(result!.rejection.reason).toContain("noun-number");
  expect(result!.rejection.reason).toContain("Nothing was written.");
});

test("a clean write passes the whole stream", () => {
  const content = "export function total(items: number[]): number {\n  return items.length;\n}\n";
  expect(classify(toolEvents("Write", { file_path: ROOT + "src/x/total.ts", content }))).toBeUndefined();
});

test("a comment that may still continue is judged only when the call ends", () => {
  const events = toolEvents("Write", { file_path: ROOT + "src/x/a.ts", content: "export const a = 1;\n// Węzeł panelu i lista: a, b, c" }, 4);
  const result = classify(events);
  expect(result?.index).toBe(events.length - 1);
});

test("an edit is applied to the current file and only its new lines are judged", () => {
  const path = ROOT + "src/x/old.ts";
  const files = { [path]: "// krok 3\nexport const a = 1;\n" };
  expect(classify(toolEvents("Edit", { file_path: path, old_string: "a = 1", new_string: "a = 2" }), {}, files)).toBeUndefined();
  const refused = classify(toolEvents("Edit", { file_path: path, old_string: "export const a = 1;", new_string: "export const a = 1;\n// etap 2" }), {}, files);
  expect(refused?.rejection.reason).toContain("noun-number");
});

test("commit messages in the commit tool and in a shell command are judged when the call ends", () => {
  expect(classify(toolEvents("mcp__Danaco__GitCommit", { message: "feat(G01): dodaj plan" }))?.rejection.reason).toContain("Commit rejected");
  expect(classify(toolEvents("Bash", { command: 'git commit -m "fix: krok 3 gotowy"' }))?.rejection.reason).toContain("noun-number");
  expect(classify(toolEvents("mcp__Danaco__GitCommit", { message: "feat(cache): dodaj plan warstw" }))).toBeUndefined();
});

test("a file written by a shell embedded document is judged as new content", () => {
  const command = "cat > " + ROOT + "src/x/b.ts <<'EOF'\nconsole.log(1);\nEOF\n";
  expect(classify(toolEvents("Bash", { command }))?.rejection.reason).toContain("debug-log");
  expect(heredocWrites("tee -a out.ts <<EOF\nx\nEOF\n")).toEqual([{ path: "out.ts", append: true, body: "x" }]);
});

test("the observation and off modes never stop the output", () => {
  const events = toolEvents("Write", { file_path: ROOT + "src/x/total.ts", content: DEFECTIVE });
  expect(classify(events, { DANACO_CODE_DEFECTS_MODE: "observe" })).toBeUndefined();
  expect(classify(events, { DANACO_CODE_DEFECTS_MODE: "off" })).toBeUndefined();
});

// Strumień odpowiedzi modelu: najpierw wadliwe wywołanie zapisu, w kolejnej turze zwykła
// odpowiedź.
function replies(): LoopOptions["send"] {
  let turn = 0;
  return () => {
    turn += 1;
    const events = turn === 1 ? toolEvents("Write", { file_path: ROOT + "src/x/total.ts", content: DEFECTIVE }) : [];
    const final: Message = {
      id: "m", type: "message", role: "assistant", model: "m", model_upstream: "m", content: [{ type: "text", text: "done" }],
      stop_reason: "end_turn", stop_sequence: null,
      usage: { input_tokens: 1, output_tokens: 1, cache_creation_input_tokens: null, cache_read_input_tokens: null },
    };
    return {
      requestId: "r" + turn,
      async *[Symbol.asyncIterator]() {
        for (const event of events) yield { request_id: "r", model: "m", model_upstream: "m", attempt: 1, event };
      },
      finalMessage: async () => final,
    } as unknown as MessageStreamResult;
  };
}

test("the loop stops a defective write, sends the reason to the model and continues with the next turn", async () => {
  const executed: string[] = [];
  const stopped: string[] = [];
  const history: LoopOptions["history"] = [{ role: "user", content: "write the file" }];
  const result = await runLoop({
    model: "m", maxTokens: 10, maxTurns: 4, system: "s", tools: [], history,
    send: replies(),
    execute: async (call) => { executed.push(call.name); return { content: "ok", isError: false }; },
    classifier: () => createOutputClassifier({ env: {}, cwd: ROOT, readText: () => undefined }),
    events: { stopped: (reason) => stopped.push(reason) },
    signal: new AbortController().signal,
  });
  expect(result.end).toBe("completed");
  expect(result.turns).toBe(2);
  expect(executed).toEqual([]);
  expect(stopped).toHaveLength(1);
  expect(history[1]).toEqual({ role: "assistant", content: "[Output stopped by the coding-defect classifier.]" });
  expect(history[2]?.content).toContain("noun-number");
});

test("proposedChange builds the new content for a write, an edit and a created file", () => {
  const read = (path: string) => (path === "/p/a.ts" ? "one\ntwo\n" : undefined);
  expect(proposedChange({ file_path: "/p/a.ts", content: "new" }, "/", read)).toEqual({ path: "/p/a.ts", before: "one\ntwo\n", after: "new", newFile: false });
  expect(proposedChange({ file_path: "/p/a.ts", old_string: "two", new_string: "2" }, "/", read)).toEqual({ path: "/p/a.ts", before: "one\ntwo\n", after: "one\n2\n", newFile: false });
  expect(proposedChange({ file_path: "/p/a.ts", old_string: "o", new_string: "0", replace_all: true }, "/", read)?.after).toBe("0ne\ntw0\n");
  expect(proposedChange({ file_path: "/p/b.ts", old_string: "", new_string: "fresh" }, "/", read)).toEqual({ path: "/p/b.ts", before: undefined, after: "fresh", newFile: true });
  expect(proposedChange({ file_path: "rel/c.ts", content: "x" }, "/work", read)?.path).toBe("/work/rel/c.ts");
  expect(proposedChange({ content: "x" }, "/", read)).toBeUndefined();
  expect(proposedChange({ file_path: "/p/b.ts", old_string: "x", new_string: "y" }, "/", read)).toBeUndefined();
});

test("sourceStyle chooses the comment style from the extension and the interpreter line", () => {
  expect(sourceStyle("/p/a.ts", "")).toBe("slash");
  expect(sourceStyle("/p/a.go", "")).toBe("slash");
  expect(sourceStyle("/p/a.py", "")).toBe("hash");
  expect(sourceStyle("/p/hook", "#!/usr/bin/python3\n")).toBe("hash");
  expect(sourceStyle("/p/run", "#!/bin/bash\n")).toBeUndefined();
  expect(sourceStyle("/p/a.md", "")).toBeUndefined();
});

test("commitMessagesFromCommand reads message options, combined flags and embedded documents", () => {
  expect(commitMessagesFromCommand('git commit -m "a b" -m c')).toEqual(["a b", "c"]);
  expect(commitMessagesFromCommand("git commit -am 'x y'")).toEqual(["x y"]);
  expect(commitMessagesFromCommand('git commit --message="m n"')).toEqual(["m n"]);
  expect(commitMessagesFromCommand("git add . && git commit -m ok && git push")).toEqual(["ok"]);
  expect(commitMessagesFromCommand("git status")).toEqual([]);
  expect(commitMessagesFromCommand('git commit -m "unclosed')).toEqual([]);
});

test("the scanner separates comments from strings, templates, regular expressions and the code", () => {
  const source = 'const a = "// no";\nconst b = x.replace(/\\//g, "_"); // yes\n/** doc\n * two */\n// one\n// two\nconst c = `a // b`;\n';
  const scan = scanSource(source, "slash");
  expect(scan.comments.map((c) => [c.kind, c.startLine, c.endLine, c.standalone, c.lines.map((l) => l.text)])).toEqual([
    ["line", 2, 2, false, ["yes"]],
    ["doc", 3, 4, true, ["doc", "two"]],
    ["line", 5, 6, true, ["one", "two"]],
  ]);
  expect(scan.masked.split("\n")[0]).toBe('const a = "     ";');
  expect(scan.code.split("\n")[0]).toBe('const a = "// no";');
});

test("the scanner reads hash comments and docstrings and skips the interpreter line", () => {
  const source = '#!/usr/bin/python3\n"""Module text."""\nx = "a # no"  # yes\n\ndef f(a):\n    """Returns a."""\n    return a\n';
  const scan = scanSource(source, "hash");
  expect(scan.comments.map((c) => [c.kind, c.startLine, c.standalone, c.lines.map((l) => l.text)])).toEqual([
    ["doc", 2, true, ["Module text."]],
    ["line", 3, false, ["yes"]],
    ["doc", 6, true, ["Returns a."]],
  ]);
});
