// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/session/transcript-compact.test.ts
// Responsibility:   Testy kompakcji pliku transkryptu po granicy kompakcji rozmowy: próg rozmiaru, zachowane wiersze, metadane przeniesione za granicę, mały odzysk, wiersz urwany i zdarzenia dziennika sesji.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { afterEach, beforeEach, expect, test } from "bun:test";
import { appendFileSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readEngineKeys } from "@danaco-code-cli/engine/engine/keys.ts";
import { COMPACT_MIN_BYTES, compactTranscriptFile } from "@danaco-code-cli/engine/session/transcript-compact.ts";
import { openSessionStore } from "@danaco-code-cli/engine/session/store.ts";
import { loadEntries, readTranscriptFile } from "@danaco-code-cli/engine/session/transcript-reader.ts";
import type { MessageParam } from "@danaco-code-cli/sdk/types.ts";

type Row = Record<string, unknown>;

let root = "";

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "danaco-transcript-compact-"));
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

const PADDING = "x".repeat(COMPACT_MIN_BYTES);

function write(rows: readonly (Row | string)[]): string {
  const path = join(root, "transcript.jsonl");
  writeFileSync(path, rows.map((row) => (typeof row === "string" ? row : JSON.stringify(row))).join("\n") + "\n", { mode: 0o600 });
  return path;
}

function lines(path: string): (Row | string)[] {
  return readFileSync(path, "utf8")
    .split("\n")
    .filter((line) => line !== "")
    .map((line) => {
      try {
        return JSON.parse(line) as Row;
      } catch {
        return line;
      }
    });
}

function message(uuid: string, parentUuid: string | null, content: string): Row {
  return { type: "user", uuid, parentUuid, sessionId: "s", message: { role: "user", content } };
}

const start: Row = { type: "system", subtype: "session_start", uuid: "start", parentUuid: null, sessionId: "s", transition: "new", model: "m" };
const boundary: Row = { type: "system", subtype: "compact_boundary", uuid: "boundary", parentUuid: null, logicalParentUuid: "old-2", sessionId: "s" };

test("a transcript below 5 242 880 bytes or without a compact boundary is left unchanged", () => {
  const small = write([start, message("old-1", "start", "short"), boundary]);
  const before = readFileSync(small, "utf8");
  expect(compactTranscriptFile(small)).toEqual({ kind: "below" });
  expect(readFileSync(small, "utf8")).toBe(before);
  const plain = write([start, message("old-1", "start", PADDING)]);
  expect(compactTranscriptFile(plain)).toEqual({ kind: "skip" });
});

test("rows before the last boundary are removed except the session start, permission requests, unreadable rows and parents of later rows, and the last metadata moves after the boundary", () => {
  const path = write([
    start,
    { type: "custom-title", customTitle: "Old title", sessionId: "s" },
    { type: "model", model: "m-old", sessionId: "s" },
    { type: "file-history-snapshot", messageId: "old-1", snapshot: {}, isSnapshotUpdate: false },
    message("old-1", "start", PADDING),
    "{unreadable",
    { type: "permission-request", requestId: "r-1", toolUseId: "t-1", tool: "Bash", state: "asked", sessionId: "s" },
    { type: "last-prompt", leafUuid: "old-1", explicit: true, reason: "rewind", lastPrompt: "old", sessionId: "s" },
    { type: "custom-title", customTitle: "New title", sessionId: "s" },
    message("old-2", "old-1", "kept parent"),
    boundary,
    message("summary", "boundary", "Summary of the earlier conversation"),
    message("after", "old-2", "points to an earlier row"),
  ]);
  const before = statSync(path).size;
  const outcome = compactTranscriptFile(path);
  const rows = lines(path);
  const types = rows.map((row) => (typeof row === "string" ? row : String(row["uuid"] ?? row["type"])));

  expect(outcome).toEqual({ kind: "compacted", bytesBefore: before, bytesAfter: statSync(path).size });
  expect(types).toEqual(["start", "{unreadable", "permission-request", "old-2", "boundary", "model", "custom-title", "summary", "after"]);
  expect(rows.find((row) => typeof row !== "string" && row["type"] === "custom-title")).toMatchObject({ customTitle: "New title" });
  expect(statSync(path).mode & 0o777).toBe(0o600);
  expect(readdirSync(root)).toEqual(["transcript.jsonl"]);
});

test("a compaction reclaiming less than 10% of the file is skipped and a file ending inside a line is not touched", () => {
  const lowYield = write([start, message("old-1", "start", "short"), boundary, message("summary", "boundary", PADDING)]);
  const outcome = compactTranscriptFile(lowYield);
  expect(outcome.kind).toBe("skipped");
  expect(outcome.kind === "skipped" ? outcome.reclaimableBytes : 0).toBeLessThan(statSync(lowYield).size * 0.1);

  const cut = write([start, message("old-1", "start", PADDING), boundary]);
  appendFileSync(cut, '{"type":"user","uuid":"half');
  const bytes = readFileSync(cut, "utf8");
  expect(compactTranscriptFile(cut)).toEqual({ kind: "failed", reason: "snapshot_mid_line" });
  expect(readFileSync(cut, "utf8")).toBe(bytes);
  expect(compactTranscriptFile(join(root, "missing.jsonl"))).toEqual({ kind: "failed", reason: "io" });
});

test("a session compaction rewrites a large transcript, records transcript.compacted and resumes from the summary", async () => {
  const env = { DANACO_CODE_CLI_ENGINE_SESSIONS_ROOT: join(root, "sessions") };
  const store = await openSessionStore(readEngineKeys(env), { kind: "new", persist: true }, { env, cwd: root, model: "m" });
  const history: MessageParam[] = [
    { role: "user", content: PADDING },
    { role: "assistant", content: "long answer" },
  ];
  store.sync(history, []);
  const before = statSync(store.transcriptPath).size;
  history.splice(0, history.length, { role: "user", content: "Summary of the earlier conversation" });
  store.compacted({ boundary: { compactMetadata: { trigger: "auto", preTokens: before, messagesSummarized: 2 } }, summary: history[0] });
  await store.close();
  const events = readFileSync(join(store.dir, "events.jsonl"), "utf8")
    .split("\n")
    .filter((line) => line !== "")
    .map((line) => JSON.parse(line) as Row);
  const compacted = events.find((event) => event["type"] === "transcript.compacted");

  expect(before).toBeGreaterThanOrEqual(COMPACT_MIN_BYTES);
  expect(statSync(store.transcriptPath).size).toBeLessThan(before / 10);
  expect(compacted?.["payload"]).toEqual({ bytesBefore: expect.any(Number), bytesAfter: statSync(store.transcriptPath).size });
  expect(loadEntries(readTranscriptFile(store.transcriptPath), store.transcriptPath).messages).toEqual(history);
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
