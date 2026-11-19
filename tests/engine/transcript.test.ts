// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Testy zapisu i odczytu historii rozmowy, na której opiera się wznawianie sesji.

import { expect, test } from "bun:test";
import { mkdtempSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { loadTranscript, saveTranscript, transcriptPath } from "../../src/engine/transcript.ts";

function withDir(run: (dir: string) => void): void {
  const dir = mkdtempSync(join(tmpdir(), "danaco-transcript-"));
  try {
    run(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test("a saved conversation is read back with its messages and model", () => {
  withDir((dir) => {
    const path = transcriptPath(dir, "history.json");
    const messages = [
      { role: "user" as const, content: "hello" },
      { role: "assistant" as const, content: [{ type: "text" as const, text: "hi" }] },
    ];
    saveTranscript(path, { sessionId: "s-1", model: "m-1", cwd: "/work", savedAt: "2026-11-18T00:00:00Z", messages });
    const loaded = loadTranscript(path);
    expect(loaded.messages).toEqual(messages);
    expect(loaded.model).toBe("m-1");
    expect(statSync(path).mode & 0o777).toBe(0o600);
  });
});

test("a missing file or an unknown format is refused instead of resuming with an empty history", () => {
  withDir((dir) => {
    expect(() => loadTranscript(join(dir, "absent.json"))).toThrow("No saved conversation");
    const path = join(dir, "old.json");
    writeFileSync(path, JSON.stringify({ version: 99, messages: [] }));
    expect(() => loadTranscript(path)).toThrow("unsupported format");
  });
});

test("a file holding JSON null is refused as an unsupported format", () => {
  withDir((dir) => {
    const path = join(dir, "null.json");
    writeFileSync(path, "null");
    expect(() => loadTranscript(path)).toThrow("unsupported format");
  });
});

test("the turns of the conversation are saved with the history and a transcript without them is still read", () => {
  withDir((dir) => {
    const path = transcriptPath(dir, "history.json");
    const messages = [{ role: "user" as const, content: "hello" }];
    const turns = [{ number: 1, message: "hello", startedAt: 10, endedAt: 20, index: 0 }];
    saveTranscript(path, { sessionId: "s-1", model: "m-1", cwd: "/work", savedAt: "2026-11-19T00:00:00Z", messages, turns });
    expect(loadTranscript(path).turns).toEqual(turns);
    saveTranscript(path, { sessionId: "s-1", model: "m-1", cwd: "/work", savedAt: "2026-11-19T00:00:00Z", messages });
    expect(loadTranscript(path).turns).toBeUndefined();
  });
});
