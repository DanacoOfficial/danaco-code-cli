// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/tools/native/media/definition.test.ts
// Responsibility:   Testy zgodności opisu narzędzia MediaRead z jego działaniem: definicja w kodzie ładuje się bez błędu, a schemat wejścia, wykaz poleceń i parametry zapisane w plikach schema.json i tool.json odpowiadają definicji w kodzie.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { mediaRead } from "@danaco-code-cli/engine/tools/native/media/read.ts";

const DIRECTORY = join(import.meta.dir, "..", "..", "..", "..", "src", "tools", "native", "plugins", "media", "tools", "MediaRead");

interface SchemaFile {
  input_schema: { properties: Record<string, { enum?: string[]; description?: string; maxItems?: number }> };
  commands: { entries: Record<string, { parameters: string[]; required: string[] }> };
}

const schema = JSON.parse(readFileSync(join(DIRECTORY, "schema.json"), "utf8")) as SchemaFile;
const tool = JSON.parse(readFileSync(join(DIRECTORY, "tool.json"), "utf8")) as { commands: Array<{ name: string; description: string }> };
const skill = readFileSync(join(DIRECTORY, "SKILL.md"), "utf8");
const code = mediaRead.inputSchema as unknown as { properties: Record<string, { enum?: string[]; description?: string; maxItems?: number }> };

describe("opis narzędzia MediaRead", () => {
  test("definicja w kodzie ładuje się i obejmuje polecenia odczytu, poprawy obrazu i filmu", () => {
    expect(code.properties["action"]?.enum).toEqual(["ocr", "image", "audio", "video", "enhance", "info"]);
  });

  test("schemat wejścia z pliku zawiera te same parametry i polecenia co definicja w kodzie", () => {
    expect(Object.keys(schema.input_schema.properties).filter((name) => name !== "max_chars").sort()).toEqual(Object.keys(code.properties).sort());
    expect(schema.input_schema.properties["action"]?.enum).toEqual(code.properties["action"]?.enum ?? []);
    expect(Object.keys(schema.commands.entries)).toEqual(code.properties["action"]?.enum ?? []);
    expect(tool.commands.map((entry) => entry.name)).toEqual(code.properties["action"]?.enum ?? []);
  });

  test("parametry wspólne mają ten sam opis w pliku i w kodzie", () => {
    for (const name of ["languages", "describe", "operations", "scale", "interval_s", "max_frames"]) {
      expect(schema.input_schema.properties[name]?.description, name).toBe(code.properties[name]?.description);
      expect(schema.input_schema.properties[name]?.maxItems, name).toBe(code.properties[name]?.maxItems);
    }
  });

  test("polecenie poprawy obrazu i sześć języków są opisane w skillu", () => {
    expect(skill).toContain("### `enhance`");
    for (const language of ["`pol`", "`eng`", "`deu`", "`fra`", "`ukr`", "`rus`"]) expect(skill).toContain(language);
    expect(skill).toContain("Real-ESRGAN");
  });
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
