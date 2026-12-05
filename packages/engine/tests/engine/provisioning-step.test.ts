// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/engine/provisioning-step.test.ts
// Responsibility:   Testy kroku provisioningu przy starcie sesji Code CLI: brak skonfigurowanego źródła nie wywołuje żadnej pracy, a skonfigurowany manifest uruchamia obowiązkowe dociągnięcie bez pobierania czegokolwiek.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { expect, test } from "bun:test";
import { provisioningConfigured, runProvisioning } from "@danaco-code-cli/engine/engine/provisioning-step.ts";
import { resolveProvisioningConfig } from "@danaco-code-cli/engine/provisioning/index.ts";
import type { InstallOptions, InstallReport } from "@danaco-code-cli/engine/provisioning/index.ts";

const MANIFEST = JSON.stringify({
  components: [{ id: "tool-a", version: "1.0.0", purpose: "test component", sizeBytes: 3, checksum: { algorithm: "sha256", value: "ab" } }],
});

const REPORT: InstallReport = { ok: true, components: [], installed: 0, alreadyPresent: 1, failed: 0 };

test("an unconfigured provisioning step returns without reading a manifest or calling the installer", async () => {
  let touched = 0;
  const result = await runProvisioning(
    {},
    {
      manifest: { readFile: async () => (touched += 1, ""), fetchText: async () => (touched += 1, "") },
      ensure: async () => (touched += 1, REPORT),
    },
  );
  expect(result).toBeUndefined();
  expect(touched).toBe(0);
  expect(provisioningConfigured(resolveProvisioningConfig({}))).toBe(false);
});

test("a configured inline manifest is passed to the mandatory installer", async () => {
  const seen: InstallOptions[] = [];
  const env = { DANACO_CODE_CLI_PROVISIONING_MANIFEST_INLINE: MANIFEST };
  const result = await runProvisioning(env, {
    ensure: async (options) => {
      seen.push(options);
      return REPORT;
    },
  });
  expect(result).toEqual(REPORT);
  expect(seen).toHaveLength(1);
  expect(seen[0]?.manifest.components.map((component) => component.id)).toEqual(["tool-a"]);
});

test("a manifest path is read through the injected reader and a missing component aborts the start", async () => {
  const env = { DANACO_CODE_CLI_PROVISIONING_MANIFEST_PATH: "manifest.json" };
  const paths: string[] = [];
  const deps = {
    manifest: { readFile: async (path: string) => (paths.push(path), MANIFEST), fetchText: async () => "" },
    ensure: async (): Promise<InstallReport> => {
      throw new Error("component not delivered");
    },
  };
  await expect(runProvisioning(env, deps)).rejects.toThrow("component not delivered");
  expect(paths).toEqual(["manifest.json"]);
});

test("a manifest address is downloaded through the injected transport and an insecure address is refused", async () => {
  const requested: string[] = [];
  const fetch = async (url: string) => {
    requested.push(url);
    return { ok: true, status: 200, arrayBuffer: async () => new TextEncoder().encode(MANIFEST).buffer as ArrayBuffer };
  };
  const secure = { DANACO_CODE_CLI_PROVISIONING_MANIFEST_URL: "https://source.example.test/manifest.json" };
  const result = await runProvisioning(secure, { download: { fetch }, ensure: async () => REPORT });
  expect(result).toEqual(REPORT);
  expect(requested).toEqual(["https://source.example.test/manifest.json"]);

  const insecure = { DANACO_CODE_CLI_PROVISIONING_MANIFEST_URL: "http://source.example.test/manifest.json" };
  await expect(runProvisioning(insecure, { download: { fetch }, ensure: async () => REPORT })).rejects.toThrow();
  expect(requested).toHaveLength(1);
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
