// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/tools/native-vm/recipe.test.ts
// Responsibility:   Testy receptur budowy obrazów maszyn: receptury wbudowane czterech środowisk, walidacja i rejestr w katalogu wzorców, łączenie receptur oraz weryfikacja sumy obrazu bazowego. Testy nie korzystają z sieci ani z hypervisora; pobieranie sum i obliczanie skrótów plików są mockami, a dla Windows i Androida sprawdzane są wyłącznie receptury.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { afterEach, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { builtinRecipes, checkBase, fingerprint, listRecipes, mergeRecipes, readRegistry, recipeFor, RECIPES_FILE, validateRecipe, writeRegistry } from "@danaco-code-cli/engine/tools/native/vm/local/recipe.ts";
import type { BaseCheckDeps, Recipe } from "@danaco-code-cli/engine/tools/native/vm/local/recipe.ts";
import { bootSector, sectorDigest } from "@danaco-code-cli/engine/tools/native/vm/local/minimal-image.ts";
import { POOLS } from "@danaco-code-cli/engine/tools/native/vm/names.ts";

const roots: string[] = [];

function root(): string {
  const path = mkdtempSync(join(tmpdir(), "danaco-receptury-"));
  roots.push(path);
  return path;
}

afterEach(() => {
  for (const path of roots.splice(0)) rmSync(path, { recursive: true, force: true });
});

function recipe(id: string): Recipe {
  const found = builtinRecipes({}).find((item) => item.id === id);
  if (found === undefined) throw new Error("brak receptury " + id);
  return found;
}

function deps(overrides: Partial<BaseCheckDeps> = {}): BaseCheckDeps {
  return { networkAllowed: true, fetchText: async () => "", fileDigest: async () => "", exists: () => false, baseFile: "/obraz", ...overrides };
}

test("każde z czterech środowisk ma recepturę wbudowaną z jednym kanałem dostępu i kontem", () => {
  for (const pool of POOLS) {
    const found = recipeFor(pool, {}, "/nie/istnieje");
    expect(found?.environment).toBe(pool);
    expect(found?.id).toBe(pool);
  }
  const linux = recipe("linux");
  expect(linux.base).toMatchObject({ kind: "download", algorithm: "sha512" });
  expect(linux.provisioning.method).toBe("cloud-init");
  expect(linux.provisioning.packages.length).toBeGreaterThan(5);
  expect(linux.access).toEqual({ channel: "ssh", port: 22 });
  expect(linux.user).toEqual({ name: "danaco", admin: true });
  expect(recipe("windows")).toMatchObject({ provisioning: { method: "unattended-oem" }, access: { channel: "ssh" }, user: { admin: true } });
  expect(recipe("android")).toMatchObject({ base: { kind: "sdk-package" }, provisioning: { method: "avd-first-boot" }, access: { channel: "adb", port: 5037 } });
  expect(recipe("design-studio")).toMatchObject({ provisioning: { method: "dockerfile" }, access: { channel: "agent", port: null }, disk: { format: "container" } });
});

test("receptura wbudowana zmienia się razem z ustawieniami puli", () => {
  const linux = builtinRecipes({ DANACO_CODE_CLI_VM_LOCAL_LINUX_USER: "inny", DANACO_CODE_CLI_VM_LOCAL_LINUX_DISK_GB: "10" }).find((item) => item.id === "linux");
  expect(linux?.user.name).toBe("inny");
  expect(linux?.disk.sizeGb).toBe(10);
  expect(fingerprint(linux ?? recipe("linux"))).not.toBe(fingerprint(recipe("linux")));
});

test("waliduje recepturę i odrzuca wpisy niepoprawne z opisem", () => {
  const good = JSON.parse(JSON.stringify(recipe("linux"))) as Record<string, unknown>;
  expect(validateRecipe(good)).toEqual(recipe("linux"));
  const cases: Array<[Record<string, unknown>, string]> = [
    [{ ...good, id: "Zły Id" }, "identyfikator"],
    [{ ...good, environment: "inne" }, "środowisko"],
    [{ ...good, base: { kind: "download", url: "http://x", checksumUrl: "https://x", file: "f", algorithm: "sha512" } }, "https"],
    [{ ...good, base: { kind: "nieznany" } }, "rodzaj"],
    [{ ...good, provisioning: { method: "magia", steps: [], packages: [] } }, "metoda"],
    [{ ...good, access: { channel: "ssh", port: "22" } }, "kanał"],
    [{ ...good, disk: { format: "qcow2", sizeGb: 0 } }, "dysk"],
  ];
  for (const [value, part] of cases) expect(String(validateRecipe(value))).toContain(part);
  expect(validateRecipe(null)).toContain("obiekt");
});

test("rejestr w katalogu wzorców: zapis, odczyt, odrzucone wpisy i nadpisanie receptury wbudowanej", () => {
  const directory = root();
  expect(readRegistry(directory)).toEqual({ recipes: [], rejected: [] });
  const custom: Recipe = { ...recipe("linux"), id: "linux-lekki", title: "Lekki", provisioning: { method: "cloud-init", steps: [], packages: ["git"] } };
  const override: Recipe = { ...recipe("windows"), title: "Windows z rejestru" };
  const path = writeRegistry(directory, [custom, override]);
  expect(path).toBe(join(directory, RECIPES_FILE));
  expect(readRegistry(directory).recipes).toEqual([custom, override]);
  const merged = mergeRecipes(builtinRecipes({}), [custom, override]);
  expect(merged.find((item) => item.id === "windows")?.title).toBe("Windows z rejestru");
  expect(merged.find((item) => item.id === "linux-lekki")).toBeDefined();
  expect(merged.filter((item) => item.id === "windows")).toHaveLength(1);
  const all = listRecipes({}, directory);
  expect(all.recipes.map((item) => item.id)).toEqual(["linux", "windows", "android", "design-studio", "linux-minimal", "linux-lekki"]);
  writeFileSync(join(directory, RECIPES_FILE), JSON.stringify({ recipes: [custom, { id: "zły" }] }));
  const partial = readRegistry(directory);
  expect(partial.recipes).toHaveLength(1);
  expect(partial.rejected).toHaveLength(1);
  writeFileSync(join(directory, RECIPES_FILE), "nie json");
  expect(readRegistry(directory)).toEqual({ recipes: [], rejected: [] });
  writeFileSync(join(directory, RECIPES_FILE), "{}");
  expect(readRegistry(directory).rejected).toHaveLength(1);
  expect(existsSync(path + ".tmp")).toBe(false);
  expect(readFileSync(path, "utf8")).toBe("{}");
});

test("suma obrazu bazowego linux: zgodna, niezgodna, brakująca, bez sieci i brak wpisu w pliku sum", async () => {
  const linux = recipe("linux");
  const file = linux.base.kind === "download" ? linux.base.file : "";
  const sums = "aaaa  inny.qcow2\nbbbb  " + file + "\n";
  const common = { fetchText: async () => sums };
  const ok = await checkBase(linux, deps({ ...common, exists: () => true, fileDigest: async () => "bbbb" }));
  expect(ok).toMatchObject({ status: "ok", expected: "bbbb", actual: "bbbb", algorithm: "sha512" });
  const bad = await checkBase(linux, deps({ ...common, exists: () => true, fileDigest: async () => "cccc" }));
  expect(bad).toMatchObject({ status: "mismatch", expected: "bbbb", actual: "cccc" });
  expect((await checkBase(linux, deps({ ...common, exists: () => false }))).status).toBe("missing");
  expect((await checkBase(linux, deps({ networkAllowed: false }))).status).toBe("warning");
  expect(await checkBase(linux, deps({ fetchText: async () => "aaaa  inny\n" }))).toMatchObject({ status: "mismatch", note: expect.stringContaining("nie zawiera") });
});

test("obraz bazowy kontenera Windows jest przypięty skrótem, a Android i design-studio dają ostrzeżenie", async () => {
  const windows = await checkBase(recipe("windows"), deps());
  expect(windows.status).toBe("ok");
  expect(windows.expected).toMatch(/^sha256:[0-9a-f]{64}$/);
  expect((await checkBase(recipe("android"), deps())).status).toBe("warning");
  const studio = await checkBase(recipe("design-studio"), deps());
  expect(studio.status).toBe("warning");
  expect(studio.note).toContain("bez skrótu");
});

test("obraz generowany lokalnie ma sumę SHA-256 zgodną z sektorem rozruchowym", async () => {
  const minimal = recipe("linux-minimal");
  expect(minimal.base).toMatchObject({ kind: "inline", digest: sectorDigest(bootSector()) });
  expect((await checkBase(minimal, deps())).status).toBe("ok");
  const tampered: Recipe = { ...minimal, base: { kind: "inline", generator: "boot-sector", algorithm: "sha256", digest: "0".repeat(64) } };
  expect((await checkBase(tampered, deps())).status).toBe("mismatch");
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
