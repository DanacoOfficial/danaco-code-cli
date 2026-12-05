// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/provisioning/store.test.ts
// Responsibility:   Testy składu artefaktów: wyznaczenie ścieżki, atomowy zapis przez plik tymczasowy oraz kontrola obecności i integralności składowanego artefaktu.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { expect, test } from "bun:test";
import { join } from "node:path";
import { hash } from "@danaco-code-cli/crypto/index.ts";
import { componentPath, isComponentInstalled, writeComponent } from "@danaco-code-cli/engine/provisioning/store.ts";
import type { StoreDeps } from "@danaco-code-cli/engine/provisioning/store.ts";
import { resolveProvisioningConfig } from "@danaco-code-cli/engine/provisioning/source.ts";
import type { RequiredComponent } from "@danaco-code-cli/engine/provisioning/manifest.ts";

const BYTES = new TextEncoder().encode("translation-model");
const CONFIG = resolveProvisioningConfig({ DANACO_CODE_CLI_PROVISIONING_STORE_DIR: "/store" });
const COMPONENT: RequiredComponent = {
  id: "translate-core",
  version: "1.2.0",
  purpose: "tłumaczenie",
  sizeBytes: BYTES.length,
  checksum: { algorithm: "sha256", value: hash(BYTES, "sha256") },
};

function memoryStore(): { files: Map<string, Uint8Array>; renames: number; deps: StoreDeps } {
  const files = new Map<string, Uint8Array>();
  let renames = 0;
  const deps: StoreDeps = {
    mkdir: async () => {},
    writeFile: async (path, data) => {
      files.set(path, data);
    },
    rename: async (from, to) => {
      renames += 1;
      const value = files.get(from);
      if (value === undefined) throw new Error("brak pliku tymczasowego");
      files.set(to, value);
      files.delete(from);
    },
    readFile: async (path) => {
      const value = files.get(path);
      if (value === undefined) throw new Error("brak pliku");
      return value;
    },
  };
  return { files, renames, deps: deps };
}

test("componentPath łączy katalog składu z nazwą pliku komponentu", () => {
  expect(componentPath(CONFIG, COMPONENT)).toBe(join("/store", "translate-core-1.2.0.bin"));
});

test("writeComponent zapisuje artefakt atomowo pod ścieżką docelową", async () => {
  const store = memoryStore();
  const path = await writeComponent(CONFIG, COMPONENT, BYTES, store.deps);
  expect(path).toBe(componentPath(CONFIG, COMPONENT));
  expect(store.files.has(path)).toBe(true);
  expect([...store.files.keys()]).toEqual([path]);
});

test("isComponentInstalled potwierdza obecność spójnego artefaktu", async () => {
  const store = memoryStore();
  await writeComponent(CONFIG, COMPONENT, BYTES, store.deps);
  expect(await isComponentInstalled(CONFIG, COMPONENT, store.deps)).toBe(true);
});

test("isComponentInstalled zwraca fałsz przy braku artefaktu", async () => {
  const store = memoryStore();
  expect(await isComponentInstalled(CONFIG, COMPONENT, store.deps)).toBe(false);
});

test("isComponentInstalled traktuje niespójny artefakt jako brak", async () => {
  const store = memoryStore();
  store.files.set(componentPath(CONFIG, COMPONENT), new TextEncoder().encode("uszkodzone-dane"));
  expect(await isComponentInstalled(CONFIG, COMPONENT, store.deps)).toBe(false);
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
