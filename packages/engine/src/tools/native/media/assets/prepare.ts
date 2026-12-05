#!/usr/bin/env bun
// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/tools/native/media/assets/prepare.ts
// Responsibility:   Moduł prepare.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { processEnvironment } from "@danaco-code-cli/config/environment.ts";
import { copyFileSync, appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { MANIFEST_PATH, fileDigest, loadManifest } from "../assets.ts";
import type { AssetEntry, AssetManifest } from "../assets.ts";
import { readMediaSettings } from "../settings.ts";
import { voiceMetadata, voiceTokens } from "./build.ts";
import type { VoiceConfig } from "./build.ts";

const USAGE = [
  "Użycie: bun native/media/assets/prepare.ts [--dir KATALOG] [--write-manifest] [--check]",
  "",
  "  bez opcji          tworzy brakujące pliki katalogu zasobów i sprawdza rozmiar oraz skrót SHA-256",
  "  --check            wyłącznie sprawdza katalog zasobów",
  "  --write-manifest   zapisuje do wykazu rozmiar i skrót plików przygotowanych ze źródeł",
  "  --dir KATALOG      katalog zasobów; domyślnie zmienna DANACO_CODE_CLI_TOOLS_MEDIA_ASSETS_DIR albo native/media/assets/store",
].join("\n");

interface PrepareOptions {
  dir: string;
  check: boolean;
  write: boolean;
  manifestPath: string;
  out(text: string): void;
}

/** Stała dotyczy: znacznik katalogu wykazu zasobów w ścieżce źródła zasobu w wykazie. */
const HERE_TOKEN = "{here}";

/** Stała zawiera nazwę podkatalogu katalogu zasobów, w którym leżą pobrane pliki źródłowe. */
const SOURCES_DIRECTORY = ".sources";

/**
 * Ścieżka źródła zasobu: znacznik katalogu wykazu zastępuje katalog pliku wykazu. Źródłem jest plik w repozytorium
 * albo adres https oficjalnego źródła, z którego zasób jest pobierany i sprawdzany sumą SHA-256 z wykazu.
 */
function sourceOf(asset: AssetEntry, here: string = dirname(MANIFEST_PATH)): string {
  return asset.source.split(HERE_TOKEN).join(here);
}

/** Sprawdza, czy źródło zasobu jest adresem https, z którego zasób należy pobrać. */
function isRemote(source: string): boolean {
  return source.startsWith("https://");
}

/** Pobiera plik ze źródła zdalnego, sprawdza jego skrót SHA-256 i zapisuje go jedną operacją zmiany nazwy; poprawny plik z poprzedniego przebiegu jest ponownie używany. */
async function fetchVerified(url: string, destination: string, sha256: string): Promise<void> {
  if (existsSync(destination) && (await fileDigest(destination)) === sha256) return;
  mkdirSync(dirname(destination), { recursive: true });
  const partial = destination + ".part";
  const response = await fetch(url, { redirect: "follow" });
  if (!response.ok) throw new Error("źródło " + url + " odpowiedziało kodem " + response.status);
  await Bun.write(partial, response);
  if ((await fileDigest(partial)) !== sha256) {
    rmSync(partial, { force: true });
    throw new Error("plik pobrany z " + url + " ma inny skrót SHA-256 niż wykaz zasobów");
  }
  renameSync(partial, destination);
}

/**
 * Zwraca lokalną ścieżkę pliku źródłowego zasobu: plik z repozytorium albo plik pobrany z oficjalnego źródła do
 * podkatalogu katalogu zasobów. Skrót pobieranego pliku pochodzi z pola `sha256` dla zasobu dołączanego bez zmian
 * oraz z pola `sourceSha256` dla zasobu budowanego z pliku źródłowego; dla modelu głosu pobierany jest także plik
 * konfiguracji o skrócie z pola `configSha256`.
 */
async function localSource(asset: AssetEntry, directory: string, here: string): Promise<string> {
  const source = sourceOf(asset, here);
  if (!isRemote(source)) return source;
  const expected = asset.build === "link" ? asset.sha256 : asset.sourceSha256;
  if (expected === undefined || expected === "") throw new Error("wykaz zasobów nie zawiera skrótu źródła zasobu " + asset.id);
  const local = join(directory, SOURCES_DIRECTORY, asset.id + "-" + basename(new URL(source).pathname));
  await fetchVerified(source, local, expected);
  if (asset.build === "voice_model") {
    if (asset.configSha256 === undefined) throw new Error("wykaz zasobów nie zawiera skrótu konfiguracji głosu " + asset.id);
    await fetchVerified(source + ".json", local + ".json", asset.configSha256);
  }
  return local;
}

function voiceConfig(source: string): VoiceConfig {
  return JSON.parse(readFileSync(source.endsWith(".json") ? source : source + ".json", "utf8")) as VoiceConfig;
}

/** Tworzy plik zasobu obok celu i podmienia cel jedną operacją. */
async function build(asset: AssetEntry, target: string, directory: string, here: string): Promise<void> {
  const staged = target + ".part";
  const source = await localSource(asset, directory, here);
  mkdirSync(dirname(target), { recursive: true });
  rmSync(staged, { force: true });
  if (asset.build === "link") {
    symlinkSync(source, staged);
  } else if (asset.build === "voice_model") {
    copyFileSync(source, staged);
    appendFileSync(staged, voiceMetadata(voiceConfig(source)));
  } else {
    writeFileSync(staged, voiceTokens(voiceConfig(source)));
  }
  renameSync(staged, target);
}

async function prepareAsset(asset: AssetEntry, options: PrepareOptions): Promise<string> {
  const target = join(options.dir, asset.file);
  if (!existsSync(target)) {
    if (options.check) return "brak";
    const here = dirname(options.manifestPath);
    const source = sourceOf(asset, here);
    if (!isRemote(source) && !existsSync(source)) return "brak źródła " + source;
    try {
      await build(asset, target, options.dir, here);
    } catch (error) {
      return "błąd przygotowania: " + (error instanceof Error ? error.message : String(error));
    }
  }
  const bytes = statSync(target).size;
  const digest = await fileDigest(target);
  if (options.write) {
    asset.bytes = bytes;
    asset.sha256 = digest;
    return "zapisano w wykazie";
  }
  if (bytes !== asset.bytes) return "zły rozmiar " + bytes + " zamiast " + asset.bytes;
  return digest === asset.sha256 ? "zgodny" : "zły skrót SHA-256 " + digest;
}

/** Przygotowuje i sprawdza katalog zasobów; zwraca liczbę zasobów niezgodnych. */
async function prepare(options: PrepareOptions): Promise<number> {
  const manifest: AssetManifest = loadManifest(options.manifestPath);
  let failed = 0;
  for (const asset of manifest.assets) {
    const verdict = await prepareAsset(asset, options);
    if (verdict !== "zgodny" && verdict !== "zapisano w wykazie") failed += 1;
    options.out(asset.id + "\t" + verdict);
  }
  if (options.write) writeFileSync(options.manifestPath, JSON.stringify(manifest, null, 2) + "\n");
  return failed;
}

async function main(argv: readonly string[], out: (text: string) => void): Promise<number> {
  const options: PrepareOptions = { dir: readMediaSettings(processEnvironment()).assetsDir, check: false, write: false, manifestPath: MANIFEST_PATH, out };
  for (let index = 0; index < argv.length; index += 1) {
    const word = argv[index] ?? "";
    if (word === "--check") options.check = true;
    else if (word === "--write-manifest") options.write = true;
    else if (word === "--dir" && argv[index + 1] !== undefined) options.dir = argv[(index += 1)] ?? options.dir;
    else if (word === "--manifest" && argv[index + 1] !== undefined) options.manifestPath = argv[(index += 1)] ?? options.manifestPath;
    else {
      out(USAGE);
      return word === "--help" ? 0 : 2;
    }
  }
  return (await prepare(options)) === 0 ? 0 : 1;
}

if (import.meta.main) process.exit(await main(process.argv.slice(2), (text) => void process.stdout.write(text + "\n")));

export { USAGE, HERE_TOKEN, SOURCES_DIRECTORY, main, prepare, sourceOf };
export type { PrepareOptions };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
