// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/provisioning/plan.test.ts
// Responsibility:   Testy wykonania planu provisioningu wyliczonego przez wykrywacz zdolności hosta: dociąganie wyłącznie komponentów wskazanych w planie, przekazanie pakietów systemowych i czynności ręcznych operatorowi, komponenty spoza manifestu oraz wywołanie zwrotne składu komponentów.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { expect, test } from "bun:test";
import { hash } from "@danaco-code-cli/crypto/index.ts";
import { DEFAULT_NATIVE_PROBES, planProvisioning, probeHostCapabilities, probeHostRuntime } from "@danaco-code-cli/engine/core/host-capabilities.ts";
import { applyProvisioningPlan, manifestForPlan, provisionedProbe, tryLoadManifest } from "@danaco-code-cli/engine/provisioning/plan.ts";
import { resolveProvisioningConfig } from "@danaco-code-cli/engine/provisioning/source.ts";
import { componentPath } from "@danaco-code-cli/engine/provisioning/store.ts";
import type { StoreDeps } from "@danaco-code-cli/engine/provisioning/store.ts";
import type { FetchResponseLike, Fetcher } from "@danaco-code-cli/engine/provisioning/download.ts";
import type { ProvisioningManifest, RequiredComponent } from "@danaco-code-cli/engine/provisioning/manifest.ts";

const DATA: Record<string, Uint8Array> = {
  pdfium: new TextEncoder().encode("pdfium-bytes"),
  "tesseract.js": new TextEncoder().encode("tesseract-bytes"),
  "stt-core": new TextEncoder().encode("stt-bytes"),
};

/** Opisuje komponent z sumą kontrolną obliczoną z danych testowych. */
function describeComponent(id: string): RequiredComponent {
  const bytes = DATA[id] as Uint8Array;
  return { id, version: "1.0.0", purpose: "test", sizeBytes: bytes.length, checksum: { algorithm: "sha256", value: hash(bytes, "sha256") } };
}

const MANIFEST: ProvisioningManifest = { components: [describeComponent("pdfium"), describeComponent("tesseract.js"), describeComponent("stt-core")] };

const CONFIG = resolveProvisioningConfig({
  DANACO_CODE_CLI_PROVISIONING_BASE_URL: "https://dystrybucja.example/komponenty",
  DANACO_CODE_CLI_PROVISIONING_STORE_DIR: "/store",
  DANACO_CODE_CLI_PROVISIONING_MAX_RETRIES: "0",
});

/** Pobieranie zwracające dane testowe i rejestrujące identyfikatory pobranych komponentów. */
function fetcher(fetched: string[]): Fetcher {
  return async (url) => {
    const id = Object.keys(DATA).find((key) => url.includes(key));
    if (id === undefined) throw new Error("brak artefaktu");
    fetched.push(id);
    const bytes = DATA[id] as Uint8Array;
    const response: FetchResponseLike = { ok: true, status: 200, arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer };
    return response;
  };
}

/** Skład komponentów w pamięci. */
function memoryStore(): { files: Map<string, Uint8Array>; deps: StoreDeps } {
  const files = new Map<string, Uint8Array>();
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

test("plan dociąga wyłącznie komponenty z planu i przekazuje pozostałe czynności operatorowi", async () => {
  const report = probeHostCapabilities({
    which: (binary) => (binary === "apt-get" ? "/usr/bin/apt-get" : null),
    native: [...DEFAULT_NATIVE_PROBES],
    resolveModule: (module) => (module === "node-av-lgpl" || module === "sherpa-onnx-node" ? "/modules/" + module : null),
  });
  const plan = planProvisioning(report, { componentIds: MANIFEST.components.map((component) => component.id) });
  expect(plan.components).toEqual(["pdfium", "tesseract.js"]);
  const fetched: string[] = [];
  const store = memoryStore();
  const outcome = await applyProvisioningPlan(plan, { manifest: MANIFEST, config: CONFIG, download: { fetch: fetcher(fetched), sleep: async () => {} }, store: store.deps });
  expect(outcome.ok).toBe(true);
  expect(outcome.components).toEqual(["pdfium", "tesseract.js"]);
  expect(outcome.report?.installed).toBe(2);
  expect(fetched.sort()).toEqual(["pdfium", "tesseract.js"]);
  expect(outcome.systemPackages[0]?.command).toBe("apt-get install -y openssh-client gnupg");
  expect(outcome.complete).toBe(false);
});

test("plan bez komponentów nie uruchamia instalacji", async () => {
  const report = probeHostCapabilities({ which: () => null, probes: [] });
  const outcome = await applyProvisioningPlan(planProvisioning(report), { manifest: MANIFEST, config: CONFIG });
  expect(outcome.report).toBeNull();
  expect(outcome.ok).toBe(true);
  expect(outcome.complete).toBe(true);
});

test("komponent planu nieobecny w manifeście jest zgłoszony i nie kończy się powodzeniem", async () => {
  const report = probeHostCapabilities({ which: () => null, probes: [], native: [...DEFAULT_NATIVE_PROBES], resolveModule: () => null });
  const plan = planProvisioning(report);
  const store = memoryStore();
  const outcome = await applyProvisioningPlan(plan, { manifest: MANIFEST, config: CONFIG, download: { fetch: fetcher([]), sleep: async () => {} }, store: store.deps });
  expect(outcome.unknownComponents).toEqual(["sherpa-onnx-node", "node-av-lgpl"]);
  expect(outcome.components).toEqual(["pdfium", "tesseract.js"]);
  expect(outcome.ok).toBe(false);
  expect(outcome.complete).toBe(false);
});

test("manifest zawężony do planu zachowuje kolejność manifestu", () => {
  const report = probeHostCapabilities({ which: () => null, probes: [], native: [...DEFAULT_NATIVE_PROBES], resolveModule: () => null });
  const narrowed = manifestForPlan(MANIFEST, planProvisioning(report));
  expect(narrowed.components.map((component) => component.id)).toEqual(["pdfium", "tesseract.js"]);
});

test("wywołanie zwrotne składu pozwala wykrywaczowi uznać komponent za dostarczony", async () => {
  const store = memoryStore();
  const component = MANIFEST.components[0] as RequiredComponent;
  store.files.set(componentPath(CONFIG, component), DATA["pdfium"] as Uint8Array);
  const probe = provisionedProbe(MANIFEST, CONFIG, store.deps);
  expect(await probe("pdfium")).toBe(true);
  expect(await probe("tesseract.js")).toBe(false);
  expect(await probe("nieznany")).toBe(false);
  const report = await probeHostRuntime({ which: () => null, probes: [], resolveModule: () => null, isProvisioned: probe });
  expect(report.capabilities.find((status) => status.capability === "native-pdf")?.available).toBe(true);
  expect(report.capabilities.find((status) => status.capability === "native-ocr")?.available).toBe(false);
});

test("odczyt manifestu bez skonfigurowanego źródła daje wartość pustą", async () => {
  expect(await tryLoadManifest({}, { readFile: async () => "", fetchText: async () => "" })).toBeNull();
  const inline = JSON.stringify({ components: [{ id: "pdfium", version: "1.0.0", purpose: "test", sizeBytes: 1, checksum: { algorithm: "sha256", value: "ab" } }] });
  const loaded = await tryLoadManifest({ DANACO_CODE_CLI_PROVISIONING_MANIFEST_INLINE: inline }, { readFile: async () => "", fetchText: async () => "" });
  expect(loaded?.manifest.components.map((component) => component.id)).toEqual(["pdfium"]);
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
