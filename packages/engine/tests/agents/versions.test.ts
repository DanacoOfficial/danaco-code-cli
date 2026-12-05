// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/agents/versions.test.ts
// Responsibility:   Testy porównań wersji Code CLI: rozpoznanie kanału i stempla budowania, wersji nowszej, innego kanału oraz osiągnięcia progu wersji.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { expect, test } from "bun:test";
import {
  buildChannel,
  buildStampMs,
  compareSemver,
  isChannelBuild,
  isNewerVersion,
  isOtherChannel,
  parseSemver,
  versionAtLeast,
} from "@danaco-code-cli/engine/agents/versions.ts";

test("the build channel is read from the suffix and absent in a plain release", () => {
  expect(buildChannel("1.2.3-dev.20260101.t000000")).toBe("dev");
  expect(buildChannel("1.2.3-engine.20260101.t000000")).toBe("engine");
  expect(buildChannel("1.2.3")).toBeNull();
  expect(isChannelBuild("1.2.3-aot.20260101.t000000")).toBe(true);
  expect(isChannelBuild("1.2.3")).toBe(false);
});

test("the build stamp is parsed only when it is a real calendar date", () => {
  expect(buildStampMs("1.2.3-dev.20260115.t123456")).toBe(Date.UTC(2026, 0, 15, 12, 34, 56));
  expect(buildStampMs("1.2.3-dev.20261345.t000000")).toBeNull();
  expect(buildStampMs("1.2.3")).toBeNull();
});

test("a semantic version is parsed and compared with a prerelease ranked below a release", () => {
  expect(parseSemver("1.2.3")?.core).toEqual([1, 2, 3]);
  expect(parseSemver("not a version")).toBeNull();
  const release = parseSemver("1.2.3");
  const prerelease = parseSemver("1.2.3-rc.1");
  expect(release && prerelease && compareSemver(release, prerelease)).toBeGreaterThan(0);
  const low = parseSemver("1.2.0");
  const high = parseSemver("1.10.0");
  expect(low && high && compareSemver(low, high)).toBeLessThan(0);
});

test("a worker is newer only within the same channel by stamp or as a higher release", () => {
  expect(isNewerVersion("1.2.3-dev.20260102.t000000", "1.2.3-dev.20260101.t000000")).toBe(true);
  expect(isNewerVersion("1.2.3-dev.20260101.t000000", "1.2.3-dev.20260102.t000000")).toBe(false);
  expect(isNewerVersion("1.2.3-dev.20260102.t000000", "1.2.3-aot.20260101.t000000")).toBe(false);
  expect(isNewerVersion("1.3.0", "1.2.0")).toBe(true);
  expect(isNewerVersion("1.2.0", "1.3.0")).toBe(false);
});

test("two builds from different channels are reported as other-channel", () => {
  expect(isOtherChannel("1.2.3-dev.20260101.t000000", "1.2.3-aot.20260101.t000000")).toBe(true);
  expect(isOtherChannel("1.2.3-dev.20260101.t000000", "1.2.3-dev.20260101.t000000")).toBe(false);
  expect(isOtherChannel(undefined, "1.2.3-dev.20260101.t000000")).toBe(false);
  expect(isOtherChannel("1.2.3", "1.2.4")).toBe(false);
});

test("a version reaches a gate by equality, by stamp or as a release at the gate", () => {
  const gate = { release: "1.2.0", commitMs: Date.UTC(2026, 0, 10, 0, 0, 0) };
  const same = "1.2.0-dev.20260101.t000000";
  expect(versionAtLeast(same, gate, same)).toBe(true);
  expect(versionAtLeast("1.2.0-dev.20260115.t000000", gate, "9.9.9")).toBe(true);
  expect(versionAtLeast("1.2.0-dev.20260101.t000000", gate, "9.9.9")).toBe(false);
  expect(versionAtLeast("1.3.0", gate, "9.9.9")).toBe(true);
  expect(versionAtLeast("1.1.0", gate, "9.9.9")).toBe(false);
  expect(versionAtLeast(undefined, gate, "9.9.9")).toBe(false);
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
