// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// ============================================================================
// Moduł: crypto/trust-store
// Odpowiedzialność: Moduł gromadzi zaufane klucze publiczne pochodzące z konfiguracji.
//   Źródłem są wpisy podane bezpośrednio w zmiennej DANACO_CRYPTO_TRUSTED_KEYS oraz
//   pliki kluczy z katalogu wskazanego zmienną DANACO_CRYPTO_TRUSTED_KEYS_DIR. Moduł
//   klasyfikuje materiał klucza według schematu podpisu i wyznacza jego identyfikator,
//   a operacje plikowe są zależnościami wstrzykiwanymi, co ułatwia kontrolę w testach.
// Zależności: moduł node:crypto (createHash), node:fs/promises (readFile, readdir),
//   node:path (join) oraz wyznaczanie odcisku klucza z modułu ed25519.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Official.
// ============================================================================

import { createHash } from "node:crypto";
import { readFile as fsReadFile, readdir } from "node:fs/promises";
import { join } from "node:path";
import { fingerprintPublicKey } from "./ed25519.ts";
import type { CryptoConfig, SignatureAlgorithm } from "./settings.ts";

/**
 * Opis pojedynczego zaufanego klucza: jego identyfikator, schemat podpisu, materiał
 * klucza, źródło pochodzenia oraz opcjonalny komentarz.
 */
interface TrustedKey {
  keyId: string;
  algorithm: SignatureAlgorithm;
  material: string;
  source: string;
  comment?: string;
}

/**
 * Zbiór zależności plikowych magazynu zaufania, wstrzykiwanych w miejsce operacji
 * systemu plików, aby umożliwić kontrolę źródła danych.
 */
interface TrustStoreDeps {
  readFile: (path: string) => Promise<string>;
  readDir: (path: string) => Promise<string[]>;
}

/** Domyślne zależności plikowe oparte o funkcje biblioteki standardowej. */
const DEFAULT_DEPS: TrustStoreDeps = {
  readFile: (path) => fsReadFile(path, "utf8"),
  readDir: (path) => readdir(path),
};

/**
 * Wyznacza skrót SHA-256 łańcucha znaków w zapisie szesnastkowym.
 *
 * @param value Łańcuch znaków, dla którego obliczany jest skrót.
 * @returns Skrót zapisany jako łańcuch znaków szesnastkowych.
 */
function sha256Hex(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

/**
 * Rozpoznaje schemat podpisu na podstawie postaci materiału klucza i wyznacza jego
 * identyfikator. Materiał w formacie klucza SSH oraz blok OpenPGP są identyfikowane
 * skrótem, a materiał Ed25519 odciskiem klucza publicznego.
 *
 * @param material Surowy materiał klucza w postaci tekstowej.
 * @returns Para: rozpoznany schemat podpisu oraz identyfikator klucza.
 */
function classifyMaterial(material: string): { algorithm: SignatureAlgorithm; keyId: string } {
  const trimmed = material.trim();
  if (trimmed.startsWith("ssh-") || trimmed.startsWith("ecdsa-") || trimmed.startsWith("sk-")) {
    const blob = trimmed.split(/\s+/)[1] ?? trimmed;
    return { algorithm: "ssh", keyId: sha256Hex(blob) };
  }
  if (trimmed.includes("PGP PUBLIC KEY")) return { algorithm: "openpgp", keyId: sha256Hex(trimmed) };
  return { algorithm: "ed25519", keyId: fingerprintPublicKey(trimmed) };
}

/**
 * Rozkłada pojedynczy wpis inline w formacie "algorytm:identyfikator:materiał" na
 * strukturę zaufanego klucza.
 *
 * @param entry Wpis zaufanego klucza podany bezpośrednio w konfiguracji.
 * @returns Struktura zaufanego klucza albo wartość pominięta, gdy wpis jest
 *   niekompletny lub pozbawiony identyfikatora albo materiału.
 */
function parseInlineEntry(entry: string): TrustedKey | undefined {
  const firstColon = entry.indexOf(":");
  const secondColon = firstColon === -1 ? -1 : entry.indexOf(":", firstColon + 1);
  if (firstColon === -1 || secondColon === -1) return undefined;
  const algorithm = entry.slice(0, firstColon).toLowerCase().trim() as SignatureAlgorithm;
  const keyId = entry.slice(firstColon + 1, secondColon).trim();
  const material = entry.slice(secondColon + 1).trim();
  if (keyId === "" || material === "") return undefined;
  return { keyId, algorithm, material, source: "inline" };
}

/**
 * Magazyn zaufanych kluczy publicznych indeksowany identyfikatorem klucza.
 * Zapewnia dodawanie kluczy bez powtórzeń oraz wyszukiwanie według identyfikatora
 * i schematu podpisu.
 */
class TrustStore {
  readonly #byId = new Map<string, TrustedKey>();
  readonly #keys: TrustedKey[] = [];
  /**
   * Dodaje klucz do magazynu, pomijając wpis o już obecnym identyfikatorze.
   *
   * @param key Zaufany klucz do dodania.
   */
  add(key: TrustedKey): void {
    if (this.#byId.has(key.keyId)) return;
    this.#byId.set(key.keyId, key);
    this.#keys.push(key);
  }
  /**
   * Zwraca kopię listy wszystkich zaufanych kluczy w kolejności dodania.
   *
   * @returns Nowa tablica zaufanych kluczy.
   */
  list(): TrustedKey[] {
    return [...this.#keys];
  }
  /**
   * Wyszukuje zaufany klucz po jego identyfikatorze.
   *
   * @param keyId Identyfikator poszukiwanego klucza.
   * @returns Zaufany klucz albo wartość pominięta, gdy klucz nie występuje.
   */
  byKeyId(keyId: string): TrustedKey | undefined {
    return this.#byId.get(keyId);
  }
  /**
   * Zwraca wszystkie zaufane klucze związane ze wskazanym schematem podpisu.
   *
   * @param algorithm Schemat podpisu, według którego filtrowane są klucze.
   * @returns Tablica zaufanych kluczy danego schematu podpisu.
   */
  byAlgorithm(algorithm: SignatureAlgorithm): TrustedKey[] {
    return this.#keys.filter((key) => key.algorithm === algorithm);
  }
  /**
   * Rozstrzyga, czy klucz o podanym identyfikatorze należy do magazynu, opcjonalnie
   * wymagając zgodności schematu podpisu.
   *
   * @param keyId Identyfikator sprawdzanego klucza.
   * @param algorithm Opcjonalny schemat podpisu, któremu klucz musi odpowiadać.
   * @returns Prawda, gdy klucz jest obecny i spełnia warunek schematu podpisu.
   */
  isTrusted(keyId: string, algorithm?: SignatureAlgorithm): boolean {
    const key = this.#byId.get(keyId);
    return key !== undefined && (algorithm === undefined || key.algorithm === algorithm);
  }
  /** Liczba zaufanych kluczy zgromadzonych w magazynie. */
  get size(): number {
    return this.#keys.length;
  }
}

/**
 * Ładuje do magazynu zaufane klucze z plików katalogu, biorąc pod uwagę wyłącznie pliki
 * o rozszerzeniach kluczy. Błąd odczytu katalogu lub pojedynczego pliku jest pomijany,
 * aby pojedyncza niedostępność nie przerywała ładowania pozostałych kluczy.
 *
 * @param store Magazyn zaufania, do którego dodawane są klucze.
 * @param dir Ścieżka katalogu z plikami kluczy.
 * @param deps Zależności plikowe stosowane do odczytu katalogu i plików.
 * @returns Obietnica rozwiązywana po zakończeniu ładowania.
 */
async function loadFromDir(store: TrustStore, dir: string, deps: TrustStoreDeps): Promise<void> {
  let names: string[];
  try {
    names = await deps.readDir(dir);
  } catch {
    return;
  }
  for (const name of names) {
    if (!/\.(pub|pem|asc|key)$/i.test(name)) continue;
    const path = join(dir, name);
    let material: string;
    try {
      material = await deps.readFile(path);
    } catch {
      continue;
    }
    const classified = classifyMaterial(material);
    store.add({ keyId: classified.keyId, algorithm: classified.algorithm, material: material.trim(), source: path, comment: name });
  }
}

/**
 * Buduje magazyn zaufania na podstawie konfiguracji: najpierw dodaje wpisy inline,
 * a następnie, jeśli wskazano katalog kluczy, ładuje klucze z plików.
 *
 * @param config Konfiguracja warstwy kryptografii ze źródłami zaufanych kluczy.
 * @param deps Zależności plikowe; domyślnie oparte o bibliotekę standardową.
 * @returns Obietnica rozwiązywana zbudowanym magazynem zaufania.
 */
async function loadTrustStore(config: CryptoConfig, deps: TrustStoreDeps = DEFAULT_DEPS): Promise<TrustStore> {
  const store = new TrustStore();
  for (const entry of config.trustedKeys) {
    const parsed = parseInlineEntry(entry);
    if (parsed !== undefined) store.add(parsed);
  }
  if (config.trustedKeysDir !== undefined) await loadFromDir(store, config.trustedKeysDir, deps);
  return store;
}

export { TrustStore, loadTrustStore, parseInlineEntry, classifyMaterial };
export type { TrustedKey, TrustStoreDeps };

// ----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe; redystrybucja i użycie poza warunkami licencji
// Danaco Official są zabronione.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku: crypto/trust-store.
// ----------------------------------------------------------------------------
