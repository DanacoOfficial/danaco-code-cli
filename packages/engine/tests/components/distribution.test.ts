// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/components/distribution.test.ts
// Responsibility:   Testy punktu dystrybucji: wyznaczanie adresu produktu i klucza publicznego, zapisy klucza, żądanie wykazu zgodne z umową interfejsu (cel, wersja, klucz dostępu), kontrola podpisu Ed25519 oraz odrzucanie wykazów niepodpisanych, zmienionych, dla innego celu i niedostępnych.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { createPublicKey } from "node:crypto";
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { API_URL_VARIABLE, DistributionError, PRODUCT_API_URL, PRODUCT_VERSION, PUBLIC_KEY_PARAMETER, fetchCatalog, normalizeBaseUrl, packageUrl, parseCatalog, parsePublicKey, resolveDistribution } from "@danaco-code-cli/engine/components/distribution.ts";
import { generateEd25519KeyPair } from "@danaco-code-cli/crypto/ed25519.ts";
import { TEST_TOKEN, buildDistribution, serve } from "./helpers.ts";
import type { ServerBehavior, TestDistribution } from "./helpers.ts";

const TARGET = "linux-x64";
let distribution: TestDistribution;
let server: { url: string; stop: () => void };
const behavior: ServerBehavior = { requests: [], token: TEST_TOKEN };

beforeAll(async () => {
  distribution = await buildDistribution(TARGET);
  server = serve(distribution.root, behavior);
});

afterAll(() => {
  server.stop();
  rmSync(distribution.root, { recursive: true, force: true });
});

describe("parametry punktu dystrybucji", () => {
  test("domyślnie adres produktu i klucz publiczny są puste i wymienione jako brakujące", () => {
    expect(PRODUCT_API_URL).toBe("");
    const config = resolveDistribution({});
    expect(config.url).toBeUndefined();
    expect(config.publicKey).toBeUndefined();
    expect(config.missing).toEqual([API_URL_VARIABLE, PUBLIC_KEY_PARAMETER]);
  });

  test("adres może zastąpić zmienna DANACO_CODE_CLI_CODE_API_URL, a klucz publiczny jest argumentem budowy", () => {
    const partial = resolveDistribution({ [API_URL_VARIABLE]: " https://api.example.test/ " });
    expect(partial.url).toBe("https://api.example.test");
    expect(partial.missing).toEqual([PUBLIC_KEY_PARAMETER]);
    expect(resolveDistribution({ [API_URL_VARIABLE]: "https://a.example" }, "klucz").missing).toEqual([]);
    expect(resolveDistribution({}, "klucz").missing).toEqual([API_URL_VARIABLE]);
  });

  test("przyjmuje adres https oraz adres http wyłącznie dla hosta lokalnego", () => {
    expect(normalizeBaseUrl("https://a.example/x")).toBe("https://a.example/x/");
    expect(normalizeBaseUrl("http://127.0.0.1:8080")).toBe("http://127.0.0.1:8080/");
    expect(() => normalizeBaseUrl("http://a.example")).toThrow("https");
    expect(() => normalizeBaseUrl("to nie adres")).toThrow(DistributionError);
  });
});

describe("klucz publiczny", () => {
  const pair = generateEd25519KeyPair();
  const raw = createPublicKey(pair.publicKeyPem).export({ type: "spki", format: "der" }).subarray(-32);

  test("przyjmuje zapis PEM, szesnastkowy i base64", () => {
    const fingerprint = (key: ReturnType<typeof parsePublicKey>): string => key.export({ type: "spki", format: "der" }).toString("hex");
    const expected = createPublicKey(pair.publicKeyPem).export({ type: "spki", format: "der" }).toString("hex");
    expect(fingerprint(parsePublicKey(pair.publicKeyPem))).toBe(expected);
    expect(fingerprint(parsePublicKey(raw.toString("hex")))).toBe(expected);
    expect(fingerprint(parsePublicKey(raw.toString("base64")))).toBe(expected);
  });

  test("odrzuca zapis, który nie jest kluczem Ed25519", () => {
    expect(() => parsePublicKey("abc")).toThrow(DistributionError);
    expect(() => parsePublicKey("00".repeat(31))).toThrow("nieprawidłowy");
  });
});

describe("wykaz paczek", () => {
  test("żądanie niesie cel, wersję produktu i klucz dostępu, a wykaz z poprawnym podpisem zostaje przyjęty", async () => {
    behavior.requests.length = 0;
    const catalog = await fetchCatalog(server.url, TARGET, PRODUCT_VERSION, TEST_TOKEN, distribution.publicKey);
    expect(catalog.target).toBe(TARGET);
    expect(catalog.packages.map((item) => `${item.component}:${item.scope}`).sort()).toEqual(["models:shared", `natives:${TARGET}`]);
    expect(behavior.requests).toEqual([{ path: "v1/code/components/manifest", range: null, authorization: `Bearer ${TEST_TOKEN}`, query: `?target=${TARGET}&version=${PRODUCT_VERSION}` }]);
    const first = catalog.packages[0];
    expect(first === undefined ? "" : packageUrl(server.url, first)).toBe(`${server.url}/v1/code/components/packages/${first?.id}`);
  });

  test("odrzuca klucz dostępu, który punkt dystrybucji uznaje za niepoprawny", async () => {
    await expect(fetchCatalog(server.url, TARGET, PRODUCT_VERSION, "obcy-klucz", distribution.publicKey)).rejects.toThrow("odrzucił klucz dostępu");
  });

  test("odrzuca wykaz podpisany innym kluczem", async () => {
    await expect(fetchCatalog(server.url, TARGET, PRODUCT_VERSION, TEST_TOKEN, generateEd25519KeyPair().publicKeyPem)).rejects.toThrow("podpis wykazu");
  });

  test("odrzuca wykaz zmieniony po podpisaniu", async () => {
    const tampered = await buildDistribution(TARGET);
    writeFileSync(join(tampered.root, "manifests", `${TARGET}.json`), JSON.stringify({ format: 1, release: "9.9.9", target: TARGET, generatedAt: "2026-01-01T00:00:00.000Z", packages: [] }));
    const local = serve(tampered.root, { requests: [] });
    try {
      await expect(fetchCatalog(local.url, TARGET, PRODUCT_VERSION, TEST_TOKEN, tampered.publicKey)).rejects.toThrow("podpis wykazu");
    } finally {
      local.stop();
      rmSync(tampered.root, { recursive: true, force: true });
    }
  });

  test("odrzuca poprawnie podpisany wykaz dla innego celu", async () => {
    const other = await buildDistribution("linux-arm64");
    writeFileSync(join(other.root, "manifests", "linux-x64.json"), readFileSync(join(other.root, "manifests", "linux-arm64.json")));
    writeFileSync(join(other.root, "manifests", "linux-x64.sig"), readFileSync(join(other.root, "manifests", "linux-arm64.sig")));
    const local = serve(other.root, { requests: [] });
    try {
      await expect(fetchCatalog(local.url, "linux-x64", PRODUCT_VERSION, TEST_TOKEN, other.publicKey)).rejects.toThrow("dotyczy celu linux-arm64");
    } finally {
      local.stop();
      rmSync(other.root, { recursive: true, force: true });
    }
  });

  test("zgłasza niedostępny punkt dystrybucji i brak wykazu", async () => {
    const dead = serve(distribution.root, { requests: [] });
    dead.stop();
    await expect(fetchCatalog(dead.url, TARGET, PRODUCT_VERSION, TEST_TOKEN, distribution.publicKey)).rejects.toThrow("niedostępny");
    await expect(fetchCatalog(server.url, "darwin-arm64", PRODUCT_VERSION, TEST_TOKEN, distribution.publicKey)).rejects.toThrow("404");
  });

  test("odrzuca pozycje o niedozwolonym identyfikatorze albo złej strukturze", () => {
    const entry = { id: "natives-linux-x64-1", component: "natives", scope: "linux-x64", version: "1", size: 1, sha256: "a".repeat(64) };
    const base = { format: 1, release: "1", target: "linux-x64", generatedAt: "t", packages: [entry] };
    expect(parseCatalog(base).packages).toHaveLength(1);
    expect(() => parseCatalog({ ...base, packages: [{ ...entry, id: "../tajne" }] })).toThrow("niedozwolony identyfikator");
    expect(() => parseCatalog({ ...base, packages: [{ ...entry, id: ".ukryta" }] })).toThrow("niedozwolony identyfikator");
    expect(() => parseCatalog({ ...base, packages: [{ ...entry, sha256: "xyz" }] })).toThrow("nieprawidłowa");
    expect(() => parseCatalog({ ...base, packages: [{ ...entry, scope: "linux-mips" }] })).toThrow("nieprawidłowa");
    expect(() => parseCatalog({ format: 2 })).toThrow("struktur");
  });
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
