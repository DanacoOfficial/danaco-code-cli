// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł: provisioning/store.
// Odpowiedzialność: umieszcza artefakty komponentów w katalogu danych właściwym dla systemu
//   operacyjnego, sprawdza obecność i integralność składowanych artefaktów oraz zapisuje nowe
//   artefakty w sposób atomowy przez plik tymczasowy i zmianę nazwy.
// Zależności: crypto/index (skrót), provisioning/manifest, provisioning/source.
// Autor: Danaco Official — Danaco Agent.
// Licencja: licencja własnościowa Danaco.

import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { hash } from "../crypto/index.ts";
import { componentFileName } from "./manifest.ts";
import type { RequiredComponent } from "./manifest.ts";
import type { ProvisioningConfig } from "./source.ts";

/**
 * Zależności systemu plików składu artefaktów. Rozdzielenie umożliwia weryfikację zachowania bez
 * dostępu do rzeczywistego systemu plików.
 */
interface StoreDeps {
  readonly mkdir: (path: string) => Promise<void>;
  readonly writeFile: (path: string, data: Uint8Array) => Promise<void>;
  readonly rename: (from: string, to: string) => Promise<void>;
  readonly readFile: (path: string) => Promise<Uint8Array>;
}

/** Domyślne zależności magazynu zaopatrzenia oparte na systemie plików. */
const DEFAULT_STORE_DEPS: StoreDeps = {
  mkdir: async (path) => {
    await mkdir(path, { recursive: true });
  },
  writeFile: (path, data) => writeFile(path, data),
  rename: (from, to) => rename(from, to),
  readFile: async (path) => new Uint8Array(await readFile(path)),
};

/**
 * Wyznacza bezwzględną ścieżkę artefaktu komponentu w katalogu składu.
 *
 * @param config Rozwiązana konfiguracja sektora provisioningu z katalogiem składu.
 * @param component Opis komponentu, dla którego ustalana jest ścieżka.
 * @returns Bezwzględna ścieżka docelowa artefaktu komponentu.
 */
function componentPath(config: ProvisioningConfig, component: RequiredComponent): string {
  return join(config.storeDir, componentFileName(component));
}

function matchesIntegrity(bytes: Uint8Array, component: RequiredComponent): boolean {
  return bytes.length === component.sizeBytes && hash(bytes, component.checksum.algorithm) === component.checksum.value;
}

/**
 * Sprawdza, czy komponent jest już zainstalowany w składzie i czy jego zawartość jest spójna z
 * manifestem. Niezgodny rozmiar lub suma kontrolna są traktowane jako brak komponentu, co prowadzi
 * do ponownego dociągnięcia zgodnie z regułą obowiązkowej instalacji.
 *
 * @param config Rozwiązana konfiguracja sektora provisioningu.
 * @param component Opis komponentu poddawanego sprawdzeniu.
 * @param deps Zależności systemu plików; domyślnie operacje rzeczywistego systemu plików.
 * @returns Prawda, gdy artefakt istnieje i jest spójny z manifestem.
 */
async function isComponentInstalled(config: ProvisioningConfig, component: RequiredComponent, deps: StoreDeps = DEFAULT_STORE_DEPS): Promise<boolean> {
  let bytes: Uint8Array;
  try {
    bytes = await deps.readFile(componentPath(config, component));
  } catch {
    return false;
  }
  return matchesIntegrity(bytes, component);
}

/**
 * Zapisuje artefakt komponentu w składzie w sposób atomowy: tworzy katalog składu, zapisuje plik
 * tymczasowy, a następnie zmienia jego nazwę na docelową, dzięki czemu przerwanie zapisu nie
 * pozostawia niekompletnego artefaktu pod nazwą docelową.
 *
 * @param config Rozwiązana konfiguracja sektora provisioningu z katalogiem składu.
 * @param component Opis komponentu zapisywanego do składu.
 * @param bytes Zweryfikowana zawartość artefaktu.
 * @param deps Zależności systemu plików; domyślnie operacje rzeczywistego systemu plików.
 * @returns Bezwzględna ścieżka zapisanego artefaktu.
 */
async function writeComponent(config: ProvisioningConfig, component: RequiredComponent, bytes: Uint8Array, deps: StoreDeps = DEFAULT_STORE_DEPS): Promise<string> {
  const target = componentPath(config, component);
  const temporary = `${target}.${randomUUID()}.partial`;
  await deps.mkdir(config.storeDir);
  await deps.writeFile(temporary, bytes);
  await deps.rename(temporary, target);
  return target;
}

export { componentPath, isComponentInstalled, writeComponent, DEFAULT_STORE_DEPS };
export type { StoreDeps };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Licencja własnościowa Danaco; użycie wyłącznie na warunkach licencji produktu Danaco Code.
// Wsparcie: support@danaco-group.pl
// Koniec pliku.
