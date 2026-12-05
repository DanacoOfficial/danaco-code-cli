// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/skills/doctor.test.ts
// Responsibility:   Moduł doctor.test.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, expect, test } from "bun:test";
import {
  brokenSkills,
  collectSkillFiles,
  diagnoseEntry,
  diagnoseSkills,
  runSkillDoctor,
  skillDoctorReport,
} from "@danaco-code-cli/engine/skills/doctor.ts";

let workspace = "";

function write(root: string, name: string, text: string): void {
  mkdirSync(join(root, name), { recursive: true });
  writeFileSync(join(root, name, "SKILL.md"), text);
}

beforeAll(() => {
  workspace = mkdtempSync(join(tmpdir(), "danaco-doctor-"));
  write(workspace, "good", "---\nname: good\ndescription: fine\n---\nbody");
  write(workspace, "bad", "---\nname: bad\nstray line without colon\n---\nFirst line");
  mkdirSync(join(workspace, "empty"), { recursive: true });
});

afterAll(() => {
  rmSync(workspace, { recursive: true, force: true });
});

test("a valid entry is healthy and keeps its declared name", () => {
  const diagnosis = diagnoseEntry({ directory: "/d/good", name: "good", text: "---\nname: declared\ndescription: ok\n---\nb" });
  expect(diagnosis).toEqual({ name: "declared", directory: "/d/good", status: "ok", problems: [] });
});

test("a broken entry reports problems and falls back to the directory name", () => {
  const diagnosis = diagnoseEntry({ directory: "/d/bad", name: "bad", text: "---\nname: declared\nstray line\n---\nBody" });
  expect(diagnosis.status).toBe("broken");
  expect(diagnosis.name).toBe("bad");
  expect(diagnosis.problems).toEqual(["stray line"]);
});

test("a header-less entry is healthy and named after its directory", () => {
  const diagnosis = diagnoseEntry({ directory: "/d/plain", name: "plain", text: "no header here" });
  expect(diagnosis.status).toBe("ok");
  expect(diagnosis.name).toBe("plain");
});

test("diagnoseSkills and brokenSkills split healthy from broken", () => {
  const entries = [
    { directory: "/a", name: "a", text: "---\nname: a\n---\nx" },
    { directory: "/b", name: "b", text: "---\nbroken prose\n---\ny" },
  ];
  expect(diagnoseSkills(entries).map((item) => item.status)).toEqual(["ok", "broken"]);
  expect(brokenSkills(entries).map((item) => item.directory)).toEqual(["/b"]);
});

test("the report is concise when valid and detailed when broken", () => {
  expect(skillDoctorReport([{ name: "a", directory: "/a", status: "ok", problems: [] }])).toContain("frontmatter is valid");
  const detailed = skillDoctorReport([{ name: "b", directory: "/b", status: "broken", problems: ["stray"] }]);
  expect(detailed).toContain("Broken frontmatter in 1 skill(s)");
  expect(detailed).toContain("/b: stray");
});

test("the doctor scans directories on disk and finds the broken skill", () => {
  const files = collectSkillFiles([join(workspace, "missing"), workspace]);
  expect(files.map((item) => item.name).sort()).toEqual(["bad", "good"]);
  const diagnoses = runSkillDoctor([workspace]);
  expect(diagnoses.filter((item) => item.status === "broken").map((item) => item.name)).toEqual(["bad"]);
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
