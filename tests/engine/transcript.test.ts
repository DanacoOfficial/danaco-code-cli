// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Testy zapisu i odczytu historii rozmowy, na której opiera się wznawianie sesji.

import { expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import {
  TRANSCRIPT_VERSION,
  createTranscriptChain,
  loadTranscript,
  saveTranscript,
  transcriptPath,
} from "../../src/engine/transcript.ts";
import type { TranscriptEntryMeta } from "../../src/engine/transcript.ts";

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

test("a rich transcript saves at the current version and reads back its entries, title and boundaries", () => {
  withDir((dir) => {
    const path = transcriptPath(dir, "history.json");
    const entries: TranscriptEntryMeta[] = [
      { uuid: "u0", parentUuid: null, type: "user" },
      { uuid: "u1", parentUuid: "u0", type: "assistant" },
    ];
    saveTranscript(path, {
      sessionId: "s-2",
      model: "m-2",
      cwd: "/work",
      savedAt: "2026-11-18T00:00:00Z",
      messages: [{ role: "user" as const, content: "hi" }],
      entries,
      title: "Porządki Z:",
      compactBoundaries: ["u0"],
    });
    const raw = JSON.parse(readFileSync(path, "utf-8")) as { version: number };
    expect(raw.version).toBe(TRANSCRIPT_VERSION);
    const loaded = loadTranscript(path);
    expect(loaded.version).toBe(TRANSCRIPT_VERSION);
    expect(loaded.entries).toEqual(entries);
    expect(loaded.title).toBe("Porządki Z:");
    expect(loaded.compactBoundaries).toEqual(["u0"]);
  });
});

test("an older version 1 file without the rich fields still resumes", () => {
  withDir((dir) => {
    const path = join(dir, "v1.json");
    writeFileSync(
      path,
      JSON.stringify({
        version: 1,
        sessionId: "s-old",
        model: "m-old",
        cwd: "/w",
        savedAt: "2026-11-01T00:00:00Z",
        messages: [{ role: "user", content: "x" }],
      }),
    );
    const loaded = loadTranscript(path);
    expect(loaded.model).toBe("m-old");
    expect(loaded.messages).toEqual([{ role: "user", content: "x" }]);
    expect(loaded.entries).toBeUndefined();
    expect(loaded.title).toBeUndefined();
    expect(loaded.compactBoundaries).toBeUndefined();
  });
});

test("malformed entries and boundaries are dropped on load without failing the resume", () => {
  withDir((dir) => {
    const path = join(dir, "dirty.json");
    writeFileSync(
      path,
      JSON.stringify({
        version: 2,
        messages: [],
        entries: [
          { uuid: "ok", parentUuid: null, type: "user" },
          { uuid: 5, parentUuid: null, type: "user" },
          { uuid: "bad-type", parentUuid: null, type: "nope" },
          { uuid: "bad-parent", parentUuid: 7, type: "assistant" },
        ],
        compactBoundaries: ["ok", 7, null],
      }),
    );
    const loaded = loadTranscript(path);
    expect(loaded.entries).toEqual([{ uuid: "ok", parentUuid: null, type: "user" }]);
    expect(loaded.compactBoundaries).toEqual(["ok"]);
  });
});

test("the session identity is read back when present", () => {
  withDir((dir) => {
    const path = join(dir, "identity.json");
    writeFileSync(path, JSON.stringify({ version: 2, messages: [], identity: { kind: "session", id: "session-1" } }));
    const loaded = loadTranscript(path);
    expect(loaded.identity?.id).toBe("session-1");
  });
});

test("the chain links each entry to its predecessor and records compact boundaries", () => {
  let counter = 0;
  const chain = createTranscriptChain({}, () => `u${counter++}`);
  expect(chain.append({ role: "user", content: "hi" })).toEqual({ uuid: "u0", parentUuid: null, type: "user" });
  expect(chain.append({ role: "assistant", content: "yo" })).toEqual({ uuid: "u1", parentUuid: "u0", type: "assistant" });
  expect(chain.appendSystem()).toEqual({ uuid: "u2", parentUuid: "u1", type: "system" });
  expect(chain.appendCompactBoundary()).toEqual({ uuid: "u3", parentUuid: "u2", type: "compact_boundary" });
  expect(chain.boundaries()).toEqual(["u3"]);
  expect(chain.lastUuid()).toBe("u3");
  expect(chain.entries().map((entry) => entry.uuid)).toEqual(["u0", "u1", "u2", "u3"]);
});

test("a chain seeded from a resumed transcript continues the uuid chain", () => {
  let counter = 0;
  const chain = createTranscriptChain(
    { entries: [{ uuid: "a", parentUuid: null, type: "user" }], boundaries: ["x"] },
    () => `r${counter++}`,
  );
  expect(chain.lastUuid()).toBe("a");
  const next = chain.append({ role: "assistant", content: "..." });
  expect(next.parentUuid).toBe("a");
  expect(chain.boundaries()).toEqual(["x"]);
  expect(chain.entries().map((entry) => entry.uuid)).toEqual(["a", "r0"]);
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
