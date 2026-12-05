// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/provisioning/installer.test.ts
// Responsibility:   Testy orkiestracji obowiązkowego kroku instalacji: dociąganie brakujących komponentów równolegle, pomijanie obecnych, raportowanie stanu oraz zgłaszanie błędu przy niekompletnej instalacji.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { expect, test } from "bun:test";
import { hash } from "@danaco-code-cli/crypto/index.ts";
import { ensureProvisioned, install } from "@danaco-code-cli/engine/provisioning/installer.ts";
import { ProvisioningError } from "@danaco-code-cli/engine/provisioning/errors.ts";
import { componentPath } from "@danaco-code-cli/engine/provisioning/store.ts";
import type { StoreDeps } from "@danaco-code-cli/engine/provisioning/store.ts";
import { resolveProvisioningConfig } from "@danaco-code-cli/engine/provisioning/source.ts";
import type { FetchResponseLike, Fetcher } from "@danaco-code-cli/engine/provisioning/download.ts";
import type { ProvisioningManifest, RequiredComponent } from "@danaco-code-cli/engine/provisioning/manifest.ts";

const DATA: Record<string, Uint8Array> = {
  "voice-core": new TextEncoder().encode("voice-model-bytes"),
  "stt-core": new TextEncoder().encode("speech-to-text-bytes"),
};

function describe(id: string, version: string, purpose: string): RequiredComponent {
  const bytes = DATA[id]!;
  return { id, version, purpose, sizeBytes: bytes.length, checksum: { algorithm: "sha256", value: hash(bytes, "sha256") } };
}

const MANIFEST: ProvisioningManifest = {
  components: [describe("voice-core", "1.0.0", "tryb głosowy"), describe("stt-core", "2.0.0", "rozpoznawanie mowy")],
};

const CONFIG = resolveProvisioningConfig({
  DANACO_CODE_CLI_PROVISIONING_BASE_URL: "https://dystrybucja.example/komponenty",
  DANACO_CODE_CLI_PROVISIONING_STORE_DIR: "/store",
  DANACO_CODE_CLI_PROVISIONING_MAX_RETRIES: "0",
});

function okResponse(data: Uint8Array): FetchResponseLike {
  return { ok: true, status: 200, arrayBuffer: async () => data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) as ArrayBuffer };
}

function fetcherById(failIds: ReadonlySet<string> = new Set()): Fetcher {
  return async (url) => {
    const id = Object.keys(DATA).find((key) => url.includes(key));
    if (id === undefined || failIds.has(id)) throw new Error("brak artefaktu w źródle");
    return okResponse(DATA[id]!);
  };
}

function memoryStore(seed: Map<string, Uint8Array> = new Map()): { files: Map<string, Uint8Array>; deps: StoreDeps } {
  const files = seed;
  const deps: StoreDeps = {
    mkdir: async () => {},
    writeFile: async (path, data) => {
      files.set(path, data);
    },
    rename: async (from, to) => {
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
  return { files, deps };
}

test("install dociąga wszystkie brakujące komponenty i raportuje sukces", async () => {
  const store = memoryStore();
  const report = await install({ manifest: MANIFEST, config: CONFIG, download: { fetch: fetcherById(), sleep: async () => {} }, store: store.deps });
  expect(report.ok).toBe(true);
  expect(report.installed).toBe(2);
  expect(report.alreadyPresent).toBe(0);
  expect(store.files.size).toBe(2);
});

test("install pomija komponent już obecny i składa tylko brakujące", async () => {
  const seed = new Map<string, Uint8Array>([[componentPath(CONFIG, MANIFEST.components[0]!), DATA["voice-core"]!]]);
  const store = memoryStore(seed);
  const report = await install({ manifest: MANIFEST, config: CONFIG, download: { fetch: fetcherById(), sleep: async () => {} }, store: store.deps });
  expect(report.ok).toBe(true);
  expect(report.alreadyPresent).toBe(1);
  expect(report.installed).toBe(1);
});

test("install raportuje niepowodzenie komponentu bez przerywania pozostałych", async () => {
  const store = memoryStore();
  const report = await install({ manifest: MANIFEST, config: CONFIG, download: { fetch: fetcherById(new Set(["stt-core"])), sleep: async () => {} }, store: store.deps });
  expect(report.ok).toBe(false);
  expect(report.failed).toBe(1);
  expect(report.installed).toBe(1);
  expect(report.components.find((component) => component.id === "stt-core")?.status).toBe("failed");
});

test("ensureProvisioned zgłasza błąd przy niekompletnej instalacji", async () => {
  const store = memoryStore();
  await expect(
    ensureProvisioned({ manifest: MANIFEST, config: CONFIG, download: { fetch: fetcherById(new Set(["stt-core"])), sleep: async () => {} }, store: store.deps }),
  ).rejects.toThrow(ProvisioningError);
});

test("ensureProvisioned zwraca raport, gdy wszystkie komponenty są dostępne", async () => {
  const store = memoryStore();
  const report = await ensureProvisioned({ manifest: MANIFEST, config: CONFIG, download: { fetch: fetcherById(), sleep: async () => {} }, store: store.deps });
  expect(report.ok).toBe(true);
  expect(report.components).toHaveLength(2);
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
