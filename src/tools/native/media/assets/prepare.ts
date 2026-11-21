#!/usr/bin/env bun
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0

import { copyFileSync, appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { programsRoot } from "../../../../hooks/danaco/host-slots.ts";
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
  "  --dir KATALOG      katalog zasobów; domyślnie zmienna DANACO_TOOLS_MEDIA_ASSETS_DIR albo native/media/assets/store",
].join("\n");

interface PrepareOptions {
  dir: string;
  check: boolean;
  write: boolean;
  manifestPath: string;
  out(text: string): void;
}

/** Stała dotyczy: znacznik korzenia katalogu programów w ścieżce źródła zasobu w wykazie. */
const PROGRAMS_TOKEN = "{programs}";

/** Ścieżka źródła zasobu: znacznik korzenia katalogu programów zastępuje `DANACO_PROGRAMS_ROOT` albo katalog domyślny. */
function sourceOf(asset: AssetEntry, env: Record<string, string | undefined> = process.env): string {
  return asset.source.split(PROGRAMS_TOKEN).join(programsRoot(env));
}

function voiceConfig(source: string): VoiceConfig {
  return JSON.parse(readFileSync(source.endsWith(".json") ? source : source + ".json", "utf8")) as VoiceConfig;
}

/** Tworzy plik zasobu obok celu i podmienia cel jedną operacją. */
function build(asset: AssetEntry, target: string): void {
  const staged = target + ".part";
  const source = sourceOf(asset);
  mkdirSync(dirname(target), { recursive: true });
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
    if (!existsSync(sourceOf(asset))) return "brak źródła " + sourceOf(asset);
    build(asset, target);
  }
  const bytes = statSync(target).size;
  const digest = await fileDigest(target);
  if (options.write) {
    asset.bytes = bytes;
    asset.sha256 = digest;
    return "zapisano w wykazie";
  }
  if (bytes !== asset.bytes) return "zły rozmiar " + bytes + " zamiast " + asset.bytes;
  return digest === asset.sha256 ? "zgodny" : "zły skrót SHA-256";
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
  const options: PrepareOptions = { dir: readMediaSettings(process.env).assetsDir, check: false, write: false, manifestPath: MANIFEST_PATH, out };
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

export { USAGE, PROGRAMS_TOKEN, main, prepare, sourceOf };
export type { PrepareOptions };
