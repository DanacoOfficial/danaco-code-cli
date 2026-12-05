// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/components/install.test.ts
// Responsibility:   Testy instalacji komponentów: odtwarzanie komponentów osadzonych, dociąganie pobieranych z lokalnego punktu dystrybucji, drugi start bez zmian, naprawa uszkodzonego pliku, odmowa przy braku adresu, klucza publicznego lub klucza dostępu, niedostępnym punkcie, paczce o złej zawartości i wykazie o złym podpisie.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { API_URL_VARIABLE, PUBLIC_KEY_PARAMETER } from "@danaco-code-cli/engine/components/distribution.ts";
import { ComponentInstallError, ComponentsUnavailableError, DOWNLOAD_DIRECTORY, STAGING_DIRECTORY, VERIFIED_FILE, ensureComponents, inspectComponents } from "@danaco-code-cli/engine/components/install.ts";
import { filesForTarget } from "@danaco-code-cli/engine/components/manifest.ts";
import { generateEd25519KeyPair } from "@danaco-code-cli/crypto/ed25519.ts";
import { TEST_TOKEN, buildDistribution, serve } from "./helpers.ts";
import type { ServerBehavior, TestDistribution } from "./helpers.ts";

const TARGET = "linux-x64";
let distribution: TestDistribution;
let behavior: ServerBehavior = { requests: [], token: TEST_TOKEN };
let server: { url: string; stop: () => void };
let directory = "";
let logs: string[] = [];

beforeAll(async () => {
  distribution = await buildDistribution(TARGET, "dane modelu ".repeat(40_000));
  server = serve(distribution.root, new Proxy({} as ServerBehavior, { get: (_target, key) => behavior[key as keyof ServerBehavior] }));
});

afterAll(() => {
  server.stop();
  rmSync(distribution.root, { recursive: true, force: true });
});

beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), "danaco-components-"));
  behavior = { requests: [], token: TEST_TOKEN };
  logs = [];
});

afterEach(() => {
  rmSync(directory, { recursive: true, force: true });
});

function options(env: Record<string, string> | undefined = { [API_URL_VARIABLE]: server.url }, extra: Record<string, unknown> = {}): Parameters<typeof ensureComponents>[0] {
  return { manifest: distribution.manifest, target: TARGET, directory, sources: distribution.sources, env: env ?? {}, publicKey: distribution.publicKey, token: TEST_TOKEN, retries: 1, retryDelayMs: 1, sleep: async () => undefined, log: (line: string) => void logs.push(line), ...extra } as Parameters<typeof ensureComponents>[0];
}

function mtimes(): Map<string, number> {
  return new Map(filesForTarget(distribution.manifest, TARGET).map((item) => [item.file.path, statSync(join(directory, item.file.path)).mtimeMs]));
}

describe("instalacja komponentów z punktu dystrybucji", () => {
  test("pierwsza instalacja odtwarza komponent osadzony i pobiera komplet paczek tylko dla bieżącego celu", async () => {
    const report = await ensureComponents(options());
    expect(report.restored).toBe(1);
    expect(report.downloadedArchives).toBe(2);
    expect(await inspectComponents(distribution.manifest, TARGET, directory)).toEqual([]);
    expect(readFileSync(join(directory, "bin/rg"), "utf8")).toContain("ripgrep");
    const requested = behavior.requests.map((item) => item.path).filter((path) => path.includes("/packages/"));
    expect(requested.length).toBe(2);
    expect(requested.every((path) => path.includes("-shared-") || path.includes(`-${TARGET}-`))).toBe(true);
    expect(logs.some((line) => line.startsWith("pobieranie models"))).toBe(true);
    expect(statSync(join(directory, "bin/rg")).mode & 0o111).not.toBe(0);
  });

  test("po instalacji nie zostają pliki częściowe, katalog tymczasowy ani pobrane archiwa", async () => {
    await ensureComponents(options());
    const names = readdirSync(directory, { recursive: true }).map(String);
    expect(names.some((name) => name.endsWith(".part"))).toBe(false);
    expect(existsSync(join(directory, STAGING_DIRECTORY))).toBe(false);
    expect(readdirSync(join(directory, DOWNLOAD_DIRECTORY))).toEqual([]);
  });

  test("drugi start niczego nie zmienia i nie łączy się z siecią", async () => {
    await ensureComponents(options());
    const before = mtimes();
    behavior.requests.length = 0;
    const second = await ensureComponents(options({}));
    expect(second.restored + second.downloadedArchives).toBe(0);
    expect(mtimes()).toEqual(before);
    expect(behavior.requests).toEqual([]);
    expect(existsSync(join(directory, VERIFIED_FILE))).toBe(true);
  });

  test("uszkodzony plik zostaje naprawiony przez pobranie jego paczki", async () => {
    await ensureComponents(options());
    const target = join(directory, "media/models/small.txt");
    const original = readFileSync(target);
    writeFileSync(target, "uszkodzone");
    behavior.requests.length = 0;
    const report = await ensureComponents(options());
    expect(report.downloadedArchives).toBe(1);
    expect(readFileSync(target)).toEqual(original);
    expect(behavior.requests.filter((item) => item.path.includes("/packages/")).length).toBe(1);
  });

  test("zmieniony bez zmiany rozmiaru plik jest wykrywany po sumie, a usunięty plik jest przywracany", async () => {
    await ensureComponents(options());
    const library = join(directory, `node_modules/native-${TARGET}/native.node`);
    const bytes = readFileSync(library);
    bytes[0] = (bytes[0] ?? 0) ^ 0xff;
    writeFileSync(library, bytes);
    rmSync(join(directory, "node_modules/embedded/index.js"));
    const issues = await inspectComponents(distribution.manifest, TARGET, directory);
    expect(issues.map((item) => `${item.item.file.path}:${item.reason}`).sort()).toEqual([`node_modules/embedded/index.js:missing`, `node_modules/native-${TARGET}/native.node:digest`]);
    const report = await ensureComponents(options());
    expect(report.restored).toBe(1);
    expect(report.downloadedArchives).toBe(1);
    expect(await inspectComponents(distribution.manifest, TARGET, directory)).toEqual([]);
  });

  test("przerwane pobieranie jest wznawiane i instalacja kończy się kompletem", async () => {
    behavior.interruptFirstAfter = 1000;
    await ensureComponents(options());
    expect(await inspectComponents(distribution.manifest, TARGET, directory)).toEqual([]);
    expect(behavior.requests.some((item) => item.range !== null)).toBe(true);
  });
});

describe("odmowa instalacji", () => {
  test("brak adresu produktu i klucza publicznego daje odmowę z listą brakujących komponentów i nazwami parametrów", async () => {
    const failure = await ensureComponents(options({}, { publicKey: undefined })).catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(ComponentsUnavailableError);
    const text = (failure as Error).message;
    expect(text).toContain("brak punktu dystrybucji komponentów (do dokończenia)");
    expect(text).toContain(API_URL_VARIABLE);
    expect(text).toContain(PUBLIC_KEY_PARAMETER);
    expect(text).toContain("brakujące komponenty: models, natives");
    expect(existsSync(join(directory, "media/models/small.txt"))).toBe(false);
    expect(behavior.requests).toEqual([]);
  });

  test("brak klucza dostępu konta daje odmowę bez żądania do punktu dystrybucji", async () => {
    const home = mkdtempSync(join(tmpdir(), "danaco-home-"));
    const previous = process.env["HOME"];
    process.env["HOME"] = home;
    try {
      const failure = await ensureComponents(options({ [API_URL_VARIABLE]: server.url, DANACO_CODE_CLI_CODE_CONFIG_DIR: join(home, ".danaco") }, { token: undefined })).catch((error: unknown) => error);
      expect(failure).toBeInstanceOf(ComponentsUnavailableError);
      expect((failure as Error).message).toContain("brak klucza dostępu konta Danaco");
      expect(behavior.requests).toEqual([]);
    } finally {
      if (previous === undefined) delete process.env["HOME"];
      else process.env["HOME"] = previous;
      rmSync(home, { recursive: true, force: true });
    }
  });

  test("klucz dostępu odrzucony przez punkt dystrybucji daje odmowę i nie pobiera paczek", async () => {
    const failure = await ensureComponents(options(undefined, { token: "obcy-klucz" })).catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(ComponentsUnavailableError);
    expect((failure as Error).message).toContain("odrzucił klucz dostępu");
    expect(behavior.requests.some((item) => item.path.includes("/packages/"))).toBe(false);
  });

  test("żądania niosą klucz dostępu, cel i wersję produktu", async () => {
    await ensureComponents(options());
    const manifest = behavior.requests.find((item) => item.path === "v1/code/components/manifest");
    expect(manifest?.query).toMatch(new RegExp(`^\\?target=${TARGET}&version=\\S+$`));
    expect(behavior.requests.every((item) => item.authorization === `Bearer ${TEST_TOKEN}`)).toBe(true);
  });

  test("niedostępny punkt dystrybucji daje odmowę i nie zostawia plików komponentów pobieranych", async () => {
    const dead = serve(distribution.root, { requests: [] });
    dead.stop();
    const failure = await ensureComponents(options({ [API_URL_VARIABLE]: dead.url })).catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(ComponentsUnavailableError);
    expect((failure as Error).message).toContain("niedostępny");
    expect(existsSync(join(directory, "media"))).toBe(false);
  });

  test("wykaz podpisany obcym kluczem zostaje odrzucony przed pobraniem jakiejkolwiek paczki", async () => {
    const failure = await ensureComponents(options(undefined, { publicKey: generateEd25519KeyPair().publicKeyPem })).catch((error: unknown) => error);
    expect((failure as Error).message).toContain("podpis wykazu");
    expect(behavior.requests.some((item) => item.path.includes("/packages/"))).toBe(false);
  });

  test("paczka, której zawartość nie zgadza się z manifestem, nie instaluje żadnego pliku", async () => {
    const wrong = await buildDistribution(TARGET, "inna zawartość modelu");
    const local = serve(wrong.root, { requests: [], token: TEST_TOKEN });
    try {
      const failure = await ensureComponents({ ...options({ [API_URL_VARIABLE]: local.url }, { publicKey: wrong.publicKey }), manifest: distribution.manifest }).catch((error: unknown) => error);
      expect(failure).toBeInstanceOf(ComponentsUnavailableError);
      expect((failure as Error).message).toMatch(/instalacja paczki|różni się/);
      expect(existsSync(join(directory, "media/models/large.bin"))).toBe(false);
      expect(existsSync(join(directory, "media/models/small.txt"))).toBe(false);
    } finally {
      local.stop();
      rmSync(wrong.root, { recursive: true, force: true });
    }
  });

  test("komponent osadzony bez zawartości w pliku wykonywalnym kończy się błędem z nazwą komponentu", async () => {
    const failure = await ensureComponents(options(undefined, { sources: {} })).catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(ComponentInstallError);
    expect((failure as ComponentInstallError).component).toBe("embedded");
  });

  test("utrzymuje katalog komponentów bez plików częściowych po odmowie", async () => {
    await ensureComponents(options({})).catch(() => undefined);
    mkdirSync(directory, { recursive: true });
    expect(readdirSync(directory, { recursive: true }).map(String).filter((name) => name.endsWith(".part"))).toEqual([]);
  });
});

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
