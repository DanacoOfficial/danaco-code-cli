// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0

import { createHash } from "node:crypto";
import { createReadStream, existsSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { ToolError } from "../core/index.ts";

/** Sposób przygotowania pliku zasobu z pliku źródłowego. */
type AssetBuild = "link" | "voice_model" | "voice_tokens";

interface AssetEntry {
  id: string;
  /** Funkcja, której służy zasób: `ocr`, `speech`, `voice`. */
  group: string;
  file: string;
  bytes: number;
  sha256: string;
  source: string;
  license: string;
  build: AssetBuild;
}

interface VoiceEntry {
  id: string;
  label: string;
  language: string;
  model: string;
  tokens: string;
  sampleRate: number;
  noiseScale: number;
  noiseW: number;
  lengthScale: number;
}

interface AssetManifest {
  version: number;
  assets: AssetEntry[];
  voices: VoiceEntry[];
}

interface AssetStatus {
  id: string;
  group: string;
  present: boolean;
  bytes: number;
  expected: number;
}

const MANIFEST_PATH = join(import.meta.dir, "assets", "manifest.json");

function unavailable(feature: string, reason: string): ToolError {
  return new ToolError("backend_unavailable", "Moduł " + feature + " niedostępny: " + reason + ".", "Zasoby przygotowuje polecenie: bun native/media/assets/prepare.ts.");
}

function loadManifest(path: string = MANIFEST_PATH): AssetManifest {
  const parsed = JSON.parse(readFileSync(path, "utf8")) as Partial<AssetManifest>;
  return { version: parsed.version ?? 1, assets: parsed.assets ?? [], voices: parsed.voices ?? [] };
}

async function fileDigest(path: string): Promise<string> {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(path, { highWaterMark: 4 * 1024 * 1024 })) hash.update(chunk as Uint8Array);
  return hash.digest("hex");
}

/** Katalog zasobów modeli: położenie plików, kontrola rozmiaru i skrótu przed pierwszym użyciem. */
class AssetStore {
  readonly dir: string;
  readonly manifest: AssetManifest;
  private readonly mode: "full" | "size";
  private readonly checked = new Map<string, Promise<void>>();

  constructor(dir: string, mode: "full" | "size" = "full", manifest: AssetManifest = loadManifest()) {
    this.dir = dir;
    this.mode = mode;
    this.manifest = manifest;
  }

  entry(id: string): AssetEntry {
    const found = this.manifest.assets.find((asset) => asset.id === id);
    if (found === undefined) throw unavailable(id, "zasób " + id + " nie występuje w wykazie zasobów");
    return found;
  }

  group(group: string): AssetEntry[] {
    return this.manifest.assets.filter((asset) => asset.group === group);
  }

  path(id: string): string {
    return join(this.dir, this.entry(id).file);
  }

  status(): AssetStatus[] {
    return this.manifest.assets.map((asset) => {
      const path = join(this.dir, asset.file);
      const present = existsSync(path);
      return { id: asset.id, group: asset.group, present, bytes: present ? statSync(path).size : 0, expected: asset.bytes };
    });
  }

  /** Sprawdza zasoby raz na proces; brak, zły rozmiar albo zły skrót wyłącza funkcję. */
  async require(feature: string, ids: readonly string[]): Promise<void> {
    for (const id of ids) {
      let pending = this.checked.get(id);
      if (pending === undefined) {
        pending = this.verify(feature, id);
        this.checked.set(id, pending);
        pending.catch(() => this.checked.delete(id));
      }
      await pending;
    }
  }

  private async verify(feature: string, id: string): Promise<void> {
    const asset = this.manifest.assets.find((item) => item.id === id);
    if (asset === undefined) throw unavailable(feature, "zasób " + id + " nie występuje w wykazie zasobów");
    const path = join(this.dir, asset.file);
    if (!existsSync(path)) throw unavailable(feature, "brak pliku zasobu " + asset.file);
    const size = statSync(path).size;
    if (size !== asset.bytes) throw unavailable(feature, "zasób " + asset.file + " ma rozmiar " + size + " zamiast " + asset.bytes);
    if (this.mode === "full" && (await fileDigest(path)) !== asset.sha256) throw unavailable(feature, "zasób " + asset.file + " ma inny skrót SHA-256 niż wykaz zasobów");
  }
}

export { MANIFEST_PATH, AssetStore, fileDigest, loadManifest, unavailable };
export type { AssetBuild, AssetEntry, AssetManifest, AssetStatus, VoiceEntry };
