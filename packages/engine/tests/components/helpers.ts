// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/tests/components/helpers.ts
// Responsibility:   Funkcje wspierające testy komponentów: budowa małego punktu dystrybucji w katalogu tymczasowym z podpisanym wykazem i paczkami oraz lokalny serwer HTTP, który odtwarza umowę interfejsu produktu (wykaz z podpisem w nagłówku, paczki po identyfikatorze, uwierzytelnienie kluczem dostępu), obsługuje zakresy bajtów i potrafi przerwać pierwszy transfer.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { writeArchive } from "@danaco-code-cli/engine/components/archive.ts";
import type { Catalog, CatalogPackage } from "@danaco-code-cli/engine/components/distribution.ts";
import { downloadUnits } from "@danaco-code-cli/engine/components/manifest.ts";
import type { ComponentEntry, ComponentFile, ComponentManifest } from "@danaco-code-cli/engine/components/manifest.ts";
import type { ComponentTarget } from "@danaco-code-cli/engine/components/target.ts";
import { generateEd25519KeyPair, signEd25519 } from "@danaco-code-cli/crypto/ed25519.ts";

/** Stała zawiera klucz dostępu, który lokalny serwer uznaje za poprawny. */
const TEST_TOKEN = "klucz-dostepu-testowy";

/** Interfejs opisuje zbudowany w katalogu tymczasowym punkt dystrybucji wraz z manifestem i kluczami. */
interface TestDistribution {
  readonly root: string;
  readonly target: ComponentTarget;
  readonly manifest: ComponentManifest;
  readonly sources: Readonly<Record<string, string>>;
  readonly packages: readonly CatalogPackage[];
  readonly publicKey: string;
  readonly privateKey: string;
  readonly contents: Readonly<Record<string, string>>;
}

function digest(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

function describe(path: string, text: string): ComponentFile {
  const bytes = new TextEncoder().encode(text);
  return { path, size: bytes.length, sha256: digest(bytes) };
}

/**
 * Buduje punkt dystrybucji z jednym komponentem osadzonym i dwoma pobieranymi: komponent z plikami wspólnymi
 * i plikiem właściwym dla celu oraz komponent z samymi plikami celu. Wykaz leży w pliku `manifests/<cel>.json`
 * z podpisem w pliku `manifests/<cel>.sig`, a archiwa w katalogu `packages` pod identyfikatorem paczki.
 *
 * @param target Cel komponentów, dla którego powstają paczki.
 * @param large Zawartość dużego pliku wspólnego; długa treść pozwala sprawdzić wznawianie transferu.
 * @returns Opis punktu dystrybucji.
 */
async function buildDistribution(target: ComponentTarget, large = "x".repeat(300_000)): Promise<TestDistribution> {
  const root = mkdtempSync(join(tmpdir(), "danaco-distribution-"));
  const files = join(root, "files");
  mkdirSync(files, { recursive: true });
  mkdirSync(join(root, "manifests"), { recursive: true });
  const contents: Record<string, string> = {
    "node_modules/embedded/index.js": "module.exports = 1;\n",
    "media/models/large.bin": large,
    "media/models/small.txt": "mały plik modelu\n",
    [`node_modules/native-${target}/native.node`]: "binarna zawartość biblioteki natywnej\n",
    "bin/rg": "#!/bin/sh\necho ripgrep\n",
  };
  const sources: Record<string, string> = {};
  for (const [path, text] of Object.entries(contents)) {
    const source = join(files, path.replaceAll("/", "__"));
    writeFileSync(source, text, { mode: path.startsWith("bin/") ? 0o755 : 0o644 });
    sources[path] = source;
  }
  const embedded: ComponentEntry = { id: "embedded", name: "embedded", version: "1.0.0", kind: "package", delivery: "embedded", purpose: "komponent osadzony w próbie", packages: [], shared: [describe("node_modules/embedded/index.js", contents["node_modules/embedded/index.js"] ?? "")], targets: {} };
  const models: ComponentEntry = {
    id: "models",
    name: "models",
    version: "1.0.0",
    kind: "data",
    delivery: "download",
    purpose: "modele próby",
    packages: [],
    shared: [describe("media/models/large.bin", large), describe("media/models/small.txt", contents["media/models/small.txt"] ?? "")],
    targets: {},
  };
  const natives: ComponentEntry = {
    id: "natives",
    name: "natives",
    version: "1.0.0",
    kind: "package",
    delivery: "download",
    purpose: "biblioteki natywne próby",
    packages: [],
    shared: [],
    targets: { [target]: [describe(`node_modules/native-${target}/native.node`, contents[`node_modules/native-${target}/native.node`] ?? ""), describe("bin/rg", contents["bin/rg"] ?? "")] },
  };
  const manifest: ComponentManifest = { format: 2, components: [embedded, models, natives] };
  const packages: CatalogPackage[] = [];
  for (const unit of downloadUnits(manifest, target)) {
    const summary = await writeArchive(join(root, "packages", unit.archive), unit.files.map((file) => ({ path: file.path, source: sources[file.path] ?? "" })));
    packages.push({ id: unit.archive.replace(/\.tar\.gz$/, ""), component: unit.component.id, scope: unit.scope, version: unit.component.version, size: summary.size, sha256: summary.sha256 });
  }
  const pair = generateEd25519KeyPair();
  const catalog: Catalog = { format: 1, release: "1.0.0", target, generatedAt: new Date(0).toISOString(), packages };
  const body = JSON.stringify(catalog, null, 2) + "\n";
  writeFileSync(join(root, "manifests", `${target}.json`), body);
  writeFileSync(join(root, "manifests", `${target}.sig`), signEd25519(pair.privateKeyPem, body) + "\n");
  return { root, target, manifest, sources: { "node_modules/embedded/index.js": sources["node_modules/embedded/index.js"] ?? "" }, packages, publicKey: pair.publicKeyPem, privateKey: pair.privateKeyPem, contents };
}

/** Interfejs opisuje zachowanie lokalnego serwera: liczniki żądań i usterki wstrzykiwane do transferu. */
interface ServerBehavior {
  /** Pole zawiera liczbę bajtów, po których serwer przerywa pierwszą odpowiedź na pobranie paczki. */
  interruptFirstAfter?: number;
  /** Pole zawiera liczbę odpowiedzi z kodem 503, które serwer zwraca przed właściwą odpowiedzią. */
  failures?: number;
  /** Pole zawiera znacznik wyłączenia obsługi zakresów bajtów. */
  ignoreRanges?: boolean;
  /** Pole zawiera klucz dostępu, którego serwer wymaga w nagłówku Authorization; brak pola oznacza brak uwierzytelniania. */
  token?: string;
  requests: Array<{ path: string; range: string | null; authorization: string | null; query: string }>;
}

/** Stała zawiera przedrostek adresów interfejsu komponentów. */
const API_PREFIX = "v1/code/components/";

/**
 * Uruchamia lokalny serwer HTTP odtwarzający umowę interfejsu komponentów produktu na podstawie katalogu punktu
 * dystrybucji: wykaz z podpisem w nagłówku `X-Danaco-Signature` i paczki pod identyfikatorem.
 *
 * @param root Katalog punktu dystrybucji.
 * @param behavior Zachowanie serwera; obiekt jest zmieniany przez serwer, który dopisuje do niego żądania.
 * @returns Serwer wraz z adresem bazowym.
 */
function serve(root: string, behavior: ServerBehavior): { url: string; stop: () => void } {
  let interrupted = false;
  let failed = 0;
  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    async fetch(request) {
      const url = new URL(request.url);
      const path = url.pathname.slice(1);
      behavior.requests.push({ path, range: request.headers.get("range"), authorization: request.headers.get("authorization"), query: url.search });
      if (behavior.token !== undefined && request.headers.get("authorization") !== `Bearer ${behavior.token}`) return new Response("brak uprawnień", { status: 401 });
      if (!path.startsWith(API_PREFIX) || path.includes("..")) return new Response("zabronione", { status: 403 });
      const route = path.slice(API_PREFIX.length);
      const isPackage = route.startsWith("packages/");
      if (isPackage && failed < (behavior.failures ?? 0)) {
        failed += 1;
        return new Response("niedostępne", { status: 503 });
      }
      let bytes: Uint8Array;
      const headers: Record<string, string> = {};
      try {
        if (route === "manifest") {
          const target = url.searchParams.get("target") ?? "";
          if (!/^[a-z0-9-]+$/.test(target) || (url.searchParams.get("version") ?? "") === "") return new Response("zły parametr", { status: 400 });
          bytes = new Uint8Array(readFileSync(join(root, "manifests", `${target}.json`)));
          headers["x-danaco-signature"] = readFileSync(join(root, "manifests", `${target}.sig`), "utf8").trim();
        } else if (isPackage && /^[A-Za-z0-9._-]+$/.test(route.slice("packages/".length))) {
          bytes = new Uint8Array(readFileSync(join(root, "packages", `${route.slice("packages/".length)}.tar.gz`)));
        } else {
          return new Response("brak", { status: 404 });
        }
      } catch {
        return new Response("brak", { status: 404 });
      }
      const range = /^bytes=(\d+)-$/.exec(request.headers.get("range") ?? "");
      const start = range !== null && behavior.ignoreRanges !== true ? Number(range[1]) : 0;
      const body = bytes.subarray(start);
      headers["content-length"] = String(body.length);
      if (start > 0) headers["content-range"] = `bytes ${start}-${bytes.length - 1}/${bytes.length}`;
      if (isPackage && !interrupted && behavior.interruptFirstAfter !== undefined && body.length > behavior.interruptFirstAfter) {
        interrupted = true;
        const limit = behavior.interruptFirstAfter;
        return new Response(
          new ReadableStream({
            start(controller) {
              controller.enqueue(body.subarray(0, limit));
              setTimeout(() => controller.error(new Error("przerwane połączenie")), 20);
            },
          }),
          { status: start > 0 ? 206 : 200, headers },
        );
      }
      return new Response(body, { status: start > 0 ? 206 : 200, headers });
    },
  });
  return { url: `http://127.0.0.1:${server.port}`, stop: () => void server.stop(true) };
}

export { TEST_TOKEN, buildDistribution, serve };
export type { ServerBehavior, TestDistribution };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
