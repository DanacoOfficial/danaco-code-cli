// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Przypadki pochodzą z testów `test_system_prompt_builder.py` i sprawdzają składanie konfiguracji
// systemowej z bloków warstwy oraz zastępowanie znacznika warstwy przez launcher.

import { beforeEach, expect, test } from "bun:test";
import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  DEFAULTS,
  OUTPUT_VARIABLE,
  PREFIX,
  PromptBuildError,
  ROOT_VARIABLE,
  generate,
  layerOf,
  marker,
  outputPath,
  registryValue,
  writeOutput,
} from "../../src/launcher/system-prompt.ts";
import { LauncherError, resolveSystemPrompt } from "../../src/launcher/session.ts";
import { readLauncherConfig } from "../../src/launcher/keys.ts";
import type { Launch } from "../../src/launcher/launch-file.ts";

const SERVER = "danaco-nexus";
const STANDARD_BLOCKS: Record<string, Record<string, string>> = {
  "01-directive": {
    "directive.EN-0.hpp": "Dyrektywa EN.\n",
    "directive.PL-1.hpp": "Dyrektywa PL.\n",
  },
  "02-policy": {
    "policy-0.md": "Polityka.\n",
    "policy.pl-1.md": "Polityka PL.\n",
    "README.md": "opis\n",
  },
  "03-regulations-danaco-nexus": { "regulations-0.md": "Regulamin nexus.\n" },
  "03-regulations-danaco-server": { "regulations-0.md": "Regulamin server.\n" },
  "04-agent-report": { "empty-0.md": "" },
  "05-reserved": { "empty-0.md": "\n" },
};
const EXPECTED = "Dyrektywa EN.\n\n---\n\nPolityka.\n\n---\n\nRegulamin nexus.\n";

let root = "";

function writeLayer(
  configRoot: string,
  layer: string,
  blocks: Record<string, Record<string, string>>,
): void {
  for (const [directory, files] of Object.entries(blocks)) {
    const target = join(configRoot, "danaco-system-prompt-config", layer, directory);
    mkdirSync(target, { recursive: true });
    for (const [name, text] of Object.entries(files)) writeFileSync(join(target, name), text);
  }
}

function registry(values: Record<string, unknown>): Record<string, unknown> {
  const variables: Record<string, unknown> = {};
  for (const [name, value] of Object.entries(values))
    variables[PREFIX + name] = { value, default: null };
  return { variables };
}

function layerDirectory(...parts: string[]): string {
  return join(root, "danaco-system-prompt-config", "account", ...parts);
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "system-prompt-builder-"));
  writeLayer(root, "account", STANDARD_BLOCKS);
});

test("blocks are joined in order with the separator and inactive files are skipped", () => {
  const result = generate(root, SERVER, "account", {});
  expect(result.text).toBe(EXPECTED);
  expect(result.blocks.map(([, state]) => state)).toEqual([
    "loaded",
    "loaded",
    "loaded",
    "empty",
    "empty",
  ]);
  expect(
    "danaco-system-prompt-config/account/01-directive/directive.EN-0.hpp" in result.digests,
  ).toBe(true);
  expect(
    "danaco-system-prompt-config/account/01-directive/directive.PL-1.hpp" in result.digests,
  ).toBe(false);
});

test("the server mark selects the regulations directory of the server", () => {
  expect(generate(root, "danaco-server", "account", {}).text).toContain("Regulamin server.");
});

test("two active files in one block directory are an error", () => {
  writeLayer(root, "account", { "02-policy": { "second-0.md": "Druga.\n" } });
  expect(() => generate(root, SERVER, "account", {})).toThrow(/more than one file/);
});

test("a missing block directory is an error", () => {
  rmSync(layerDirectory("05-reserved"), { recursive: true });
  expect(() => generate(root, SERVER, "account", {})).toThrow(PromptBuildError);
});

test("a block without an active file is skipped", () => {
  renameSync(
    layerDirectory("01-directive", "directive.EN-0.hpp"),
    layerDirectory("01-directive", "directive.EN-1.hpp"),
  );
  const result = generate(root, SERVER, "account", {});
  expect(result.text.startsWith("Polityka.\n")).toBe(true);
  expect(result.blocks[0]?.[1]).toBe("missing");
});

test("a disabled block is skipped without reading its directory", () => {
  rmSync(layerDirectory("01-directive"), { recursive: true });
  for (const value of [false, "0", 0, "false"]) {
    const result = generate(root, SERVER, "account", registry({ BLOCK_1_LOAD: value }));
    expect(result.blocks[0]?.[1]).toBe("disabled");
    expect(result.text.startsWith("Polityka.\n")).toBe(true);
  }
});

test("an invalid switch value is an error", () => {
  expect(() => generate(root, SERVER, "account", registry({ BLOCK_2_LOAD: "tak" }))).toThrow(
    PromptBuildError,
  );
});

test("a layer without any block content is an error", () => {
  const disabled = registry({ BLOCK_1_LOAD: false, BLOCK_2_LOAD: false, BLOCK_3_LOAD: false });
  expect(() => generate(root, SERVER, "account", disabled)).toThrow(
    /system configuration is empty/,
  );
});

test("paths from the registry must be relative and free of parent references", () => {
  for (const [name, value] of [
    ["ROOT", "/etc"],
    ["ROOT", "../x"],
    ["DIR_1", "../../etc"],
  ] as const) {
    const given = { variables: { [PREFIX + name]: { value, default: value } } };
    expect(() => generate(root, SERVER, "account", given)).toThrow(PromptBuildError);
  }
  const numeric = { variables: { [`${PREFIX}DIR_2`]: { value: 5, default: null } } };
  expect(() => generate(root, SERVER, "account", numeric)).toThrow(PromptBuildError);
  expect(() => generate(root, SERVER, "../account", {})).toThrow(PromptBuildError);
});

test("a null registry value falls back to the default field and then to the defaults", () => {
  const given = { variables: { [`${PREFIX}DIR_2`]: { value: null, default: "02-policy" } } };
  expect(registryValue(given, `${PREFIX}DIR_2`)).toBe("02-policy");
  expect(registryValue({}, `${PREFIX}DIR_4`)).toBe("04-agent-report");
});

test("the output file is written atomically with mode 0600 only when its content changes", () => {
  const path = outputPath(join(root, "store"), "account/profile", {});
  expect(path).toBe(join(root, "store/system-prompt/account/profile/system-prompt.conf"));
  expect(writeOutput(path, "treść\n")).toBe(true);
  expect(writeOutput(path, "treść\n")).toBe(false);
  expect(statSync(path).mode & 0o777).toBe(0o600);
  expect(readdirSync(join(path, ".."))).toEqual(["system-prompt.conf"]);
  const absolute = { variables: { [OUTPUT_VARIABLE]: { value: "/etc/x", default: null } } };
  expect(() => outputPath(root, "x", absolute)).toThrow(PromptBuildError);
});

test("the layer marker round-trips and plain text has no layer", () => {
  expect(layerOf(marker("account/subagent"))).toBe("account/subagent");
  expect(layerOf("Zwykły tekst")).toBeNull();
  expect(DEFAULTS[ROOT_VARIABLE]).toBe("danaco-system-prompt-config");
});

test("the launcher resolves the layer marker to the generated text", () => {
  const config = { ...readLauncherConfig({}), CONFIG_ROOT: root };
  const launch: Launch = { profile: "account/profile", system_prompt: marker("account") };
  expect(resolveSystemPrompt(launch, SERVER, config).system_prompt).toBe(EXPECTED);
  expect(launch.system_prompt).toBe(marker("account"));
});

test("a generator error becomes a launcher error", () => {
  const launch: Launch = { profile: "account/profile", system_prompt: marker("brak-warstwy") };
  const config = { ...readLauncherConfig({}), CONFIG_ROOT: root };
  expect(() => resolveSystemPrompt(launch, "test-serwer-bez-repozytorium", config)).toThrow(
    LauncherError,
  );
});

test("a profile with plain text is returned unchanged", () => {
  const launch: Launch = { profile: "account/profile", system_prompt: "Tekst." };
  expect(resolveSystemPrompt(launch, SERVER)).toBe(launch);
});
