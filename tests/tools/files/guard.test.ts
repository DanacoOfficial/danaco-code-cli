// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Testy modułu guard (ścieżki chronione), maskowania, stronicowania i rejestru odczytów
// podsystemu files (przypadki wspólne 1–9, 39 oraz logika pomocnicza).

import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdirSync, readdirSync, readFileSync, statSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { SNAPSHOTS } from "../../../src/tools/files/common.ts";
import { checkPath, exclusionGlobs, isProtected, maskResult } from "../../../src/tools/files/guard.ts";
import { SnapshotStore, etag, fitLines, isUnchanged, pageItems } from "../../../src/tools/files/paging.ts";
import { readFilesSettings } from "../../../src/tools/files/settings.ts";
import { ReadRegistry, atomicWriteText, clearRegistryMemory, mergeSpans } from "../../../src/tools/files/state.ts";
import { Fixture } from "./helpers.ts";

let fixture: Fixture;
beforeEach(() => {
  fixture = new Fixture();
});
afterEach(() => {
  fixture.dispose();
});

describe("path guard", () => {
  test("protected segments, env files and system trees are refused even through .. and symlinks", () => {
    const settings = readFilesSettings(fixture.env);
    const secret = fixture.put(".sekrety/key.txt", "SECRET");
    const link = join(fixture.work, "shortcut");
    symlinkSync(join(fixture.work, ".sekrety"), link);
    for (const path of [secret, join(fixture.work, "x", "..", ".sekrety", "key.txt"), join(link, "key.txt"), join(fixture.work, ".env"), join(fixture.work, "prod.env"), "/root/x", "/etc/shadow", join(fixture.work, ".ssh", "id_rsa"), join(fixture.work, ".gnupg", "pub")])
      expect(isProtected(path, settings, fixture.work, fixture.env)).toBe(true);
    for (const path of [join(fixture.work, ".env.example"), join(fixture.work, "a.txt"), join(fixture.work, "environment.txt")]) expect(isProtected(path, settings, fixture.work, fixture.env)).toBe(false);
  });

  test("checkPath returns the same protected_path error for an existing and a missing protected file", () => {
    const settings = readFilesSettings(fixture.env);
    fixture.put(".sekrety/key.txt", "SECRET");
    const messages = [join(fixture.work, ".sekrety", "key.txt"), join(fixture.work, ".sekrety", "missing.txt")].map((path) => {
      try {
        checkPath(path, settings, fixture.work, fixture.env);
        return "";
      } catch (failure) {
        return (failure as { code: string; message: string }).code + ":" + (failure as { message: string }).message;
      }
    });
    expect(messages[0]).toBe(messages[1]);
    expect(messages[0]!.startsWith("protected_path:")).toBe(true);
    expect(messages[0]).not.toContain("SECRET");
  });

  test("an empty path or a path with a NUL character is refused as protected_path", () => {
    const settings = readFilesSettings(fixture.env);
    expect(() => checkPath("", settings, fixture.work, fixture.env)).toThrow();
    expect(() => checkPath("a\0b", settings, fixture.work, fixture.env)).toThrow();
    expect(isProtected("", settings, fixture.work, fixture.env)).toBe(true);
  });

  test("extra protected roots come from DANACO_TOOLS_FILES_PATHS_PROTECTED and feed rg exclusion globs", () => {
    fixture.setEnv("DANACO_TOOLS_FILES_PATHS_PROTECTED", join(fixture.work, "private"));
    const settings = readFilesSettings(fixture.env);
    fixture.put("private/data.txt", "x");
    expect(isProtected(join(fixture.work, "private", "data.txt"), settings, fixture.work, fixture.env)).toBe(true);
    const globs = exclusionGlobs(fixture.work, settings, fixture.work, fixture.env);
    expect(globs).toContain("!**/.sekrety/**");
    expect(globs).toContain("!**/private/**");
  });

  test("several protected roots separated by colons are all protected", () => {
    const first = join(fixture.work, "private-one");
    const second = join(fixture.work, "private-two");
    fixture.setEnv("DANACO_TOOLS_FILES_PATHS_PROTECTED", `${first}:${second}`);
    const settings = readFilesSettings(fixture.env);
    expect(isProtected(join(first, "a.txt"), settings, fixture.work, fixture.env)).toBe(true);
    expect(isProtected(join(second, "b.txt"), settings, fixture.work, fixture.env)).toBe(true);
  });
});

describe("result masking", () => {
  test("every credential kind is replaced with a labelled marker and non-secrets stay unchanged", () => {
    const long = "wartosc-poufna-1234567890";
    const sample = ["before", "-----BEGIN RSA PRIVATE KEY-----\nabc\n-----END RSA PRIVATE KEY-----", "token: ghp_a1B2c3D4e5F6g7H8i9J0k1L2m3", "API_SECRET=" + long, 'DB_PASSWORD="' + long + '"', "Authorization: Bearer abcdef1234567890abc", "url=https://admin:hunter2hunter2@host.example/path", "mysql -uroot -pTajneHaslo123 baza", "curl --password hunter2hunter2 x", "curl -H 'X-Api-Key: abcdef1234567890' https://x", "after"].join("\n");
    const outcome = maskResult(sample);
    for (const secret of ["ghp_a1B2c3D4e5F6g7H8i9J0k1L2m3", long, "hunter2hunter2", "TajneHaslo123", "abcdef1234567890abc"]) expect(outcome.text).not.toContain(secret);
    for (const kind of ["private key", "provider token", "credential value", "authorization header", "credentials in URL", "password in command", "key header"]) {
      expect(outcome.text).toContain("[MASKED: " + kind + "]");
      expect(outcome.kinds).toContain(kind);
    }
    expect(outcome.text.split("\n")[0]).toBe("before");
    expect(outcome.text.split("\n").pop()).toBe("after");
    for (const text of ["MAX_TOKENS=4000", "SECRET_FILE=/etc/danaco/secret-file-with-long-path", "API_KEY=1234", "password = get_password_hash(user.password_value)", "api_key = settings.SERVICE_API_KEY_VALUE_HERE", "API_TOKEN=abcdefgh12345678"])
      expect(maskResult(text)).toEqual({ text, kinds: [] });
    expect(maskResult("")).toEqual({ text: "", kinds: [] });
  });
});

describe("paging and etag", () => {
  test("etag is a prefix of sha256 and unchanged_since matches only the exact value", () => {
    expect(etag("abc", 12)).toHaveLength(12);
    expect(etag("abc", 12)).toBe(etag("abc", 64).slice(0, 12));
    expect(isUnchanged(etag("abc", 12), etag("abc", 12))).toBe(true);
    expect(isUnchanged(" ", etag("abc", 12))).toBe(false);
    expect(isUnchanged(undefined, etag("abc", 12))).toBe(false);
  });

  test("fitLines keeps at least one line and counts separators", () => {
    expect(fitLines(["aaaa", "bbbb", "cccc"], 9)).toBe(2);
    expect(fitLines(["x".repeat(100)], 10)).toBe(1);
    expect(fitLines([], 10)).toBe(0);
  });

  test("pageItems creates a cursor snapshot that pages without repeating, honours session and TTL and rejects bad cursors", () => {
    const store = new SnapshotStore(300, 32);
    const items = ["a", "b", "c", "d"];
    const first = pageItems(store, { items, offset: 0, limit: 2, label: "glob", session: "s", now: 0, budget: 1000 });
    expect(first.shown).toEqual(["a", "b"]);
    expect(first.control[0]).toMatch(/^…\[\+2L, cursor=\S+\.2\]$/);
    const second = pageItems(store, { items: [], offset: 0, limit: 2, label: "glob", cursor: first.cursor, session: "s", now: 1000, budget: 1000 });
    expect(second.shown).toEqual(["c", "d"]);
    expect(second.control).toEqual([]);
    expect(() => store.get(first.cursor, "other", 1000)).toThrow();
    expect(() => store.get("bad-cursor", "s", 1000)).toThrow();
    expect(() => store.get(first.cursor, "s", 400_000)).toThrow();
    const small = new SnapshotStore(300, 1);
    small.put(["x"], {}, "s", 0);
    small.put(["y"], {}, "s", 0);
    expect(small.size()).toBe(1);
    expect(SNAPSHOTS).toBeInstanceOf(SnapshotStore);
  });

  test("pageItems renders lazily so only rows that fit the budget are rendered", () => {
    const store = new SnapshotStore(300, 32);
    const rendered: string[] = [];
    const render = (item: unknown): string => {
      rendered.push(String(item));
      return "row-" + String(item) + "-" + "x".repeat(20);
    };
    const page = pageItems(store, { items: ["1", "2", "3", "4", "5"], offset: 0, limit: 5, label: "glob", render, renderMeta: { kind: "test" }, session: "s", now: 0, budget: 60 });
    expect(page.shown.length).toBeLessThan(5);
    expect(rendered.length).toBe(page.shown.length + 1);
  });
});

describe("read registry", () => {
  test("record and get round-trip, partial ranges accumulate, a full read is not downgraded and a new hash resets ranges", () => {
    const settings = readFilesSettings(fixture.env);
    const registry = new ReadRegistry(settings, "s1", () => fixture.clock.now(), fixture.env);
    const path = fixture.put("a.txt", "x");
    expect(registry.getRead(path)).toBeUndefined();
    registry.recordRead(path, "aa", 1, 1, true, [[5, 8], [1, 2]]);
    expect(registry.getRead(path)?.ranges).toEqual([[1, 2], [5, 8]]);
    registry.recordRead(path, "aa", 1, 1, true, [[3, 4], [9, 9]]);
    expect(registry.getRead(path)?.ranges).toEqual([[1, 9]]);
    registry.recordRead(path, "aa", 1, 1, false);
    registry.recordRead(path, "aa", 1, 1, true, [[1, 2]]);
    expect(registry.getRead(path)?.partial).toBe(false);
    registry.recordRead(path, "bb", 2, 1, true, [[4, 5]]);
    expect(registry.getRead(path)).toMatchObject({ sha256: "bb", partial: true, ranges: [[4, 5]] });
    expect(new ReadRegistry(settings, "other", () => 0, fixture.env).getRead(path)).toBeUndefined();
  });

  test("the registry survives a process restart through the session file and normalises symlinks to one entry", () => {
    const settings = readFilesSettings(fixture.env);
    const registry = new ReadRegistry(settings, "s2", () => fixture.clock.now(), fixture.env);
    const target = fixture.put("d/a.txt", "x");
    const link = join(fixture.work, "l.txt");
    symlinkSync(target, link);
    registry.recordRead(link, "cd".repeat(32), 1);
    clearRegistryMemory();
    expect(registry.getRead(join(fixture.work, "d", "..", "d", "a.txt"))?.sha256).toBe("cd".repeat(32));
    expect(registry.getRead(target)?.sha256).toBe("cd".repeat(32));
  });

  test("the registry file is bounded by STATE_MAX_ENTRIES and snapshots by STATE_MAX_SNAPSHOTS", () => {
    fixture.setEnv("DANACO_TOOLS_FILES_STATE_MAX_ENTRIES", "3");
    fixture.setEnv("DANACO_TOOLS_FILES_STATE_MAX_SNAPSHOTS", "2");
    const settings = readFilesSettings(fixture.env);
    const registry = new ReadRegistry(settings, "s5", () => fixture.clock.now(), fixture.env);
    for (let index = 0; index < 6; index++) {
      fixture.clock.advance(1000);
      registry.recordRead(fixture.put("f" + index + ".txt", "x"), "aa", index);
    }
    const data = JSON.parse(readFileSync(join(registry.sessionDir(), "reads.json"), "utf-8")) as Record<string, unknown>;
    expect(Object.keys(data).length).toBeLessThanOrEqual(3);
    const paths = [0, 1, 2].map((index) => fixture.put("s" + index + ".txt", "x"));
    for (const path of paths) expect(registry.saveSnapshot(path, "aa", "text", 1024)).toBe(true);
    expect(registry.loadSnapshot(paths[2]!)).toEqual(["aa", "text"]);
    expect(registry.saveSnapshot(paths[0]!, "aa", "x".repeat(2000), 1024)).toBe(false);
    expect(mergeSpans([[5, 6], [1, 2], [3, 4]])).toEqual([[1, 6]]);
  });

  test("atomicWriteText writes a private file and leaves no temporary file after a failed replacement", () => {
    const target = join(fixture.work, "state.json");
    atomicWriteText(target, "{}");
    expect(readFileSync(target, "utf-8")).toBe("{}");
    expect(statSync(target).mode & 0o777).toBe(0o600);
    const blocked = join(fixture.work, "blocked");
    mkdirSync(join(blocked, "inner"), { recursive: true });
    expect(() => atomicWriteText(blocked, "x")).toThrow();
    expect(readdirSync(fixture.work).filter((name) => name.startsWith(".tmp-"))).toEqual([]);
  });
});
