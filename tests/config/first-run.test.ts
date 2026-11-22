// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Testy przygotowania katalogów produktu przy pierwszym uruchomieniu: układ katalogów dla każdego
// systemu operacyjnego, idempotentność oraz raportowanie niepowodzeń bez zgłaszania wyjątków.

import { afterEach, beforeEach, expect, test } from "bun:test";
import { existsSync, mkdtempSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ensureProductDirectories } from "../../src/config/first-run.ts";
import { resolvePlatformPaths } from "../../src/config/platform.ts";

let home: string;

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), "danaco-first-run-"));
});

afterEach(() => {
  rmSync(home, { recursive: true, force: true });
});

for (const platform of ["linux", "darwin", "win32"] as const) {
  test(`first run creates the configuration, data, cache and state directories on ${platform}`, () => {
    const input = { platform, env: {}, homeDir: home };
    const paths = resolvePlatformPaths(input);
    const result = ensureProductDirectories(input);
    expect(result.failed).toEqual([]);
    expect(result.existing).toEqual([]);
    for (const directory of new Set([paths.configHome, paths.dataHome, paths.cacheHome, paths.stateHome])) {
      expect(existsSync(directory)).toBe(true);
      expect(statSync(directory).isDirectory()).toBe(true);
      expect(result.created).toContain(directory);
    }
    expect(paths.configHome.startsWith(home)).toBe(true);
  });
}

test("a repeated run changes nothing and reports the directories as existing", () => {
  const input = { platform: "linux" as const, env: {}, homeDir: home };
  const first = ensureProductDirectories(input);
  const second = ensureProductDirectories(input);
  expect(second.created).toEqual([]);
  expect(second.failed).toEqual([]);
  expect(second.existing).toEqual(first.created);
});

test("explicit roots from the environment are honored", () => {
  const root = join(home, "custom");
  const result = ensureProductDirectories({ platform: "linux", env: { DANACO_CONFIG_ROOT: join(root, "config") }, homeDir: home });
  expect(result.created).toContain(join(root, "config"));
  expect(existsSync(join(root, "config"))).toBe(true);
});

test("a directory that cannot be created is reported without throwing and the others are still created", () => {
  const blocker = join(home, "blocker");
  writeFileSync(blocker, "plik zamiast katalogu");
  const result = ensureProductDirectories({
    platform: "linux",
    env: { DANACO_CONFIG_ROOT: join(blocker, "config"), DANACO_DATA_ROOT: join(home, "data") },
    homeDir: home,
  });
  expect(result.failed.map((failure) => failure.path)).toEqual([join(blocker, "config")]);
  expect(result.failed[0]?.message.length).toBeGreaterThan(0);
  expect(result.created).toContain(join(home, "data"));
});

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
