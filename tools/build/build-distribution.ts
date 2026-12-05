// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           tools/build/build-distribution.ts
// Responsibility:   skrypt kompiluje plik wykonywalny każdego wskazanego celu, pakuje komponenty pobierane w archiwa tar.gz (paczki właściwe dla każdego systemu i paczki wspólne), buduje wykaz paczek, podpisuje go kluczem prywatnym Ed25519 Danaco i układa wynik w gotowym katalogu do wysłania na punkt dystrybucji. Skrypt niczego nie wysyła. Wykaz powstaje dla każdego celu osobno (manifests/<cel>.json z podpisem manifests/<cel>.sig), a archiwa leżą w katalogu packages pod identyfikatorem paczki, zgodnie z umową interfejsu produktu. Pliki wykonywalne zbudowane tym skryptem zawierają klucz publiczny pary użytej do podpisu. Opcja --generate-key tworzy parę kluczy podpisu i wypisuje klucz publiczny, który należy wpisać jako stałą COMPONENTS_PUBLIC_KEY w pliku src/components/distribution.ts.
// Dependencies:     skrypty build-components i build-exe oraz moduły components/archive, components/distribution, components/manifest, components/target i crypto/ed25519.
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { processEnvironment } from "@danaco-code-cli/config/environment.ts";
import { chmodSync, copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createPrivateKey, createPublicKey } from "node:crypto";
import { join, resolve } from "node:path";
import { writeArchive } from "@danaco-code-cli/engine/components/archive.ts";
import type { Catalog, CatalogPackage } from "@danaco-code-cli/engine/components/distribution.ts";
import { unitsOfComponent } from "@danaco-code-cli/engine/components/manifest.ts";
import { COMPONENT_TARGETS } from "@danaco-code-cli/engine/components/target.ts";
import type { ComponentTarget } from "@danaco-code-cli/engine/components/target.ts";
import { fingerprintPublicKey, generateEd25519KeyPair, signEd25519 } from "@danaco-code-cli/crypto/ed25519.ts";
import { buildPlan, runPlan } from "./build-exe.ts";
import type { StagedComponents } from "./build-components.ts";

const REPOSITORY = resolve(import.meta.dir, "..", "..");
const DEFAULT_OUTPUT = join(REPOSITORY, "dist", "distribution");
const SIGNING_KEY_VARIABLE = "DANACO_CODE_CLI_COMPONENTS_SIGNING_KEY_FILE";

function optionValue(argv: readonly string[], name: string): string | undefined {
  const index = argv.indexOf(name);
  return index >= 0 ? argv[index + 1] : undefined;
}

function parseTargets(argv: readonly string[]): ComponentTarget[] {
  if (argv.includes("--all")) return [...COMPONENT_TARGETS];
  const chosen = argv.filter((word) => (COMPONENT_TARGETS as readonly string[]).includes(word)) as ComponentTarget[];
  if (chosen.length === 0) throw new Error("należy wskazać cele (na przykład linux-x64 windows-x64) albo opcję --all");
  return chosen;
}

/**
 * Tworzy parę kluczy podpisu Ed25519 i wypisuje klucz publiczny w zapisie szesnastkowym.
 *
 * @param directory Katalog, w którym powstają pliki kluczy.
 */
function generateKey(directory: string): void {
  mkdirSync(directory, { recursive: true });
  const pair = generateEd25519KeyPair();
  const privateFile = join(directory, "components-signing-key.pem");
  writeFileSync(privateFile, pair.privateKeyPem, { mode: 0o600 });
  chmodSync(privateFile, 0o600);
  writeFileSync(join(directory, "components-public-key.pem"), pair.publicKeyPem);
  const raw = createPublicKey(pair.publicKeyPem).export({ type: "spki", format: "der" }).subarray(-32).toString("hex");
  process.stdout.write(`klucz prywatny: ${privateFile}\nklucz publiczny (stała COMPONENTS_PUBLIC_KEY): ${raw}\nodcisk klucza: ${fingerprintPublicKey(pair.publicKeyPem)}\n`);
}

/**
 * Pakuje komponenty pobierane wybranych celów w archiwa i zwraca pozycje wykazu paczek każdego celu. Paczka wspólna
 * jest budowana raz i trafia do wykazu każdego celu.
 *
 * @param staged Zebrane komponenty.
 * @param targets Wybrane cele.
 * @param directory Katalog paczek w katalogu wynikowym.
 * @returns Pozycje wykazu paczek według celu.
 */
async function packArchives(staged: StagedComponents, targets: readonly ComponentTarget[], directory: string): Promise<Map<ComponentTarget, CatalogPackage[]>> {
  const built = new Map<string, CatalogPackage>();
  const byTarget = new Map<ComponentTarget, CatalogPackage[]>();
  for (const target of targets) {
    const list: CatalogPackage[] = [];
    for (const component of staged.components) {
      if (component.entry.delivery !== "download") continue;
      for (const unit of unitsOfComponent(component.entry, target)) {
        let entry = built.get(unit.archive);
        if (entry === undefined) {
          const files = unit.scope === "shared" ? component.shared : (component.byTarget.get(target) ?? []);
          const summary = await writeArchive(join(directory, unit.archive), files.map((file) => ({ path: file.path, source: file.source })));
          entry = { id: unit.archive.replace(/\.tar\.gz$/, ""), component: component.entry.id, scope: unit.scope, version: component.entry.version, size: summary.size, sha256: summary.sha256 };
          built.set(unit.archive, entry);
          process.stdout.write(`paczka ${unit.archive}: ${summary.size} B, ${unit.files.length} plików\n`);
        }
        list.push(entry);
      }
    }
    byTarget.set(target, list.sort((left, right) => left.id.localeCompare(right.id)));
  }
  return byTarget;
}

async function main(argv: readonly string[]): Promise<number> {
  const keyDirectory = optionValue(argv, "--generate-key");
  if (keyDirectory !== undefined) {
    generateKey(resolve(keyDirectory));
    return 0;
  }
  const targets = parseTargets(argv.filter((word) => word === "--all" || (!word.startsWith("--") && word !== optionValue(argv, "--out") && word !== optionValue(argv, "--signing-key"))));
  const output = resolve(optionValue(argv, "--out") ?? DEFAULT_OUTPUT);
  const keyFile = optionValue(argv, "--signing-key") ?? processEnvironment()[SIGNING_KEY_VARIABLE];
  if (keyFile === undefined || !existsSync(keyFile)) throw new Error(`należy wskazać plik klucza prywatnego opcją --signing-key albo zmienną ${SIGNING_KEY_VARIABLE}`);
  const privateKey = readFileSync(keyFile, "utf8");
  rmSync(output, { recursive: true, force: true });
  mkdirSync(join(output, "packages"), { recursive: true });
  mkdirSync(join(output, "manifests"), { recursive: true });

  const publicKey = createPublicKey(createPrivateKey(privateKey)).export({ type: "spki", format: "der" }).subarray(-32).toString("hex");
  writeFileSync(join(output, "components-public-key.txt"), `${publicKey}\n`);
  processEnvironment()["DANACO_CODE_CLI_BUILD_TARGETS"] = targets.map((target) => `bun-${target}`).join(",");
  processEnvironment()["DANACO_CODE_CLI_BUILD_OUTPUT_DIR"] = join(output, "executables");
  processEnvironment()["DANACO_CODE_CLI_BUILD_COMPONENTS_KEY"] = publicKey;
  const { staged, reports } = await runPlan(buildPlan([]));
  if (staged === undefined) throw new Error("budowa nie zebrała komponentów");

  const release = (JSON.parse(readFileSync(join(REPOSITORY, "package.json"), "utf8")) as { version: string }).version;
  const generatedAt = new Date().toISOString();
  for (const [target, packages] of await packArchives(staged, targets, join(output, "packages"))) {
    const catalog: Catalog = { format: 1, release, target, generatedAt, packages };
    const body = JSON.stringify(catalog, null, 2) + "\n";
    writeFileSync(join(output, "manifests", `${target}.json`), body);
    writeFileSync(join(output, "manifests", `${target}.sig`), signEd25519(privateKey, body) + "\n");
  }
  copyFileSync(join(output, "executables", "SHA256SUMS"), join(output, "SHA256SUMS"));
  for (const report of reports) process.stdout.write(`plik wykonywalny ${report.file}: ${report.sizeBytes} B\n`);
  process.stdout.write(`katalog do wysłania na punkt dystrybucji: ${output}\n`);
  return 0;
}

if (import.meta.main) process.exit(await main(process.argv.slice(2)));

export { generateKey, main, packArchives };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
