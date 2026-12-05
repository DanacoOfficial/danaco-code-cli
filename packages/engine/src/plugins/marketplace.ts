// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/plugins/marketplace.ts
// Responsibility:   moduł czyta lokalny indeks marketplace, prowadzi rejestr znanych źródeł z obsługą blokad oraz wyszukuje wpisy po nazwie i opisie. Moduł nie pobiera niczego z sieci; pobieranie realizuje warstwa integracyjna przez wstrzykiwany port sieciowy. Identyfikator pluginu ma postać samej nazwy albo nazwy połączonej z identyfikatorem marketplace.
// Dependencies:     moduł korzysta z konstruktorów wyników modułu shared, z typu PluginFs oraz nazw katalogów manifestu modułu manifest, a także z funkcji środowiska wykonawczego do pracy ze ścieżkami.
// Author:           Danaco Official
// Version:          1.1.0
// License:          see the LICENSE file or https://www.danaco-group.pl

import { join } from "node:path";
import { err, ok } from "@danaco-code-cli/shared/index.ts";
import type { Result } from "@danaco-code-cli/shared/index.ts";
import type { PluginFs } from "./manifest.ts";
import { MANIFEST_DIR_NAMES } from "./manifest.ts";

/** To wpis katalogu marketplace: nazwa pluginu i jego źródło. */
interface MarketplaceEntry {
  name: string;
  source: string;
  version?: string;
  description?: string;
}

/** To konto opiekujące się marketplace. */
interface MarketplaceOwner {
  name?: string;
  email?: string;
  url?: string;
}

/** To indeks marketplace: nazwa, opcjonalny opiekun, metadane i lista wpisów. */
interface Marketplace {
  name: string;
  owner?: MarketplaceOwner;
  metadata?: Record<string, unknown>;
  plugins: MarketplaceEntry[];
}

/** To kod błędu marketplace: brak pliku, błąd parsowania JSON albo niepoprawna struktura. */
type MarketplaceErrorCode = "not_found" | "parse" | "invalid";

/** To błąd odczytu marketplace niesiony jako wynik. */
interface MarketplaceError {
  code: MarketplaceErrorCode;
  message: string;
}

/** Wpis rozwiązany do źródłowego marketplace, z którego pochodzi. */
interface ResolvedEntry {
  entry: MarketplaceEntry;
  marketplace: string;
}

/**
 * To nazwa pliku katalogu marketplace.
 */
const MARKETPLACE_FILE = "marketplace.json";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function optString(value: unknown, key: string, where: string): Result<string | undefined, MarketplaceError> {
  if (value === undefined) return ok(undefined);
  if (typeof value !== "string") return err({ code: "invalid", message: `${where} '${key}' must be a string` });
  return ok(value);
}

function coerceOwner(value: unknown): Result<MarketplaceOwner | undefined, MarketplaceError> {
  if (value === undefined) return ok(undefined);
  if (!isRecord(value)) return err({ code: "invalid", message: "marketplace 'owner' must be an object" });
  const owner: MarketplaceOwner = {};
  for (const key of ["name", "email", "url"] as const) {
    const field = optString(value[key], key, "marketplace owner");
    if (!field.ok) return field;
    if (field.value !== undefined) owner[key] = field.value;
  }
  return ok(owner);
}

function coerceEntry(value: unknown, index: number): Result<MarketplaceEntry, MarketplaceError> {
  if (!isRecord(value)) return err({ code: "invalid", message: `marketplace plugin #${index} must be an object` });
  const name = value["name"];
  if (typeof name !== "string" || name.trim() === "")
    return err({ code: "invalid", message: `marketplace plugin #${index} requires a non-empty 'name'` });
  const source = value["source"];
  if (typeof source !== "string" || source.trim() === "")
    return err({ code: "invalid", message: `marketplace plugin '${name}' requires a non-empty 'source'` });
  const entry: MarketplaceEntry = { name: name.trim(), source: source.trim() };
  const version = optString(value["version"], "version", `marketplace plugin '${name}'`);
  if (!version.ok) return version;
  if (version.value !== undefined) entry.version = version.value;
  const description = optString(value["description"], "description", `marketplace plugin '${name}'`);
  if (!description.ok) return description;
  if (description.value !== undefined) entry.description = description.value;
  return ok(entry);
}

function coercePlugins(value: unknown): Result<MarketplaceEntry[], MarketplaceError> {
  if (!Array.isArray(value)) return err({ code: "invalid", message: "marketplace 'plugins' must be an array" });
  const entries: MarketplaceEntry[] = [];
  for (let index = 0; index < value.length; index++) {
    const coerced = coerceEntry(value[index], index);
    if (!coerced.ok) return coerced;
    entries.push(coerced.value);
  }
  return ok(entries);
}

/** Parsuje treść `marketplace.json`; błąd składni i zła struktura wracają jako wynik. */
function parseMarketplace(raw: string): Result<Marketplace, MarketplaceError> {
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch (error) {
    return err({ code: "parse", message: error instanceof Error ? error.message : "invalid JSON" });
  }
  if (!isRecord(data)) return err({ code: "invalid", message: "marketplace index must be a JSON object" });
  const name = data["name"];
  if (typeof name !== "string" || name.trim() === "")
    return err({ code: "invalid", message: "marketplace index requires a non-empty 'name'" });
  const plugins = coercePlugins(data["plugins"]);
  if (!plugins.ok) return plugins;
  const owner = coerceOwner(data["owner"]);
  if (!owner.ok) return owner;
  const marketplace: Marketplace = { name: name.trim(), plugins: plugins.value };
  if (owner.value !== undefined) marketplace.owner = owner.value;
  if (data["metadata"] !== undefined) {
    if (!isRecord(data["metadata"])) return err({ code: "invalid", message: "marketplace 'metadata' must be an object" });
    marketplace.metadata = data["metadata"];
  }
  return ok(marketplace);
}

/** Lokalizuje i czyta indeks marketplace w katalogu źródła, próbując znanych położeń. */
function readMarketplace(dir: string, fs: PluginFs): Result<Marketplace, MarketplaceError> {
  for (const sub of MANIFEST_DIR_NAMES) {
    const candidate = join(dir, sub, MARKETPLACE_FILE);
    if (fs.isFile(candidate)) return readIndexFile(candidate, fs);
  }
  const bare = join(dir, MARKETPLACE_FILE);
  if (fs.isFile(bare)) return readIndexFile(bare, fs);
  return err({ code: "not_found", message: `no marketplace index found in ${dir}` });
}

function readIndexFile(path: string, fs: PluginFs): Result<Marketplace, MarketplaceError> {
  const raw = fs.readFile(path);
  if (!raw.ok) return err({ code: "not_found", message: raw.error });
  return parseMarketplace(raw.value);
}

/** Dzieli identyfikator pluginu `name@marketplace` na części; brak `@` zostawia samą nazwę. */
function parsePluginRef(ref: string): { name: string; marketplace?: string } {
  const at = ref.indexOf("@");
  if (at <= 0) return { name: ref };
  return { name: ref.slice(0, at), marketplace: ref.slice(at + 1) };
}

/** To rejestr znanych marketplace z obsługą blokad i wyszukiwaniem wpisów. */
class MarketplaceRegistry {
  #sources: { id: string; marketplace: Marketplace }[] = [];
  #blocked: Set<string>;

  constructor(blocked: readonly string[] = []) {
    this.#blocked = new Set(blocked);
  }

  /** Rejestruje indeks marketplace pod identyfikatorem; źródło zablokowane jest odrzucane. */
  register(marketplace: Marketplace, id?: string): Result<void, MarketplaceError> {
    const sourceId = id ?? marketplace.name;
    if (this.#blocked.has(sourceId) || this.#blocked.has(marketplace.name))
      return err({ code: "invalid", message: `marketplace '${sourceId}' is blocked` });
    this.#sources.push({ id: sourceId, marketplace });
    return ok(undefined);
  }

  /** Zwraca identyfikatory zarejestrowanych źródeł. */
  sources(): string[] {
    return this.#sources.map((source) => source.id);
  }

  /** Spłaszcza wszystkie wpisy z zachowaniem źródła. */
  entries(): ResolvedEntry[] {
    const all: ResolvedEntry[] = [];
    for (const source of this.#sources)
      for (const entry of source.marketplace.plugins) all.push({ entry, marketplace: source.id });
    return all;
  }

  /** Znajduje wpis po nazwie i opcjonalnym źródle; przy wielu dopasowaniach zwraca pierwsze. */
  find(name: string, marketplace?: string): ResolvedEntry | undefined {
    return this.entries().find(
      (item) => item.entry.name === name && (marketplace === undefined || item.marketplace === marketplace),
    );
  }

  /** Wyszukuje wpisy, dopasowując frazę do nazwy i opisu bez rozróżniania wielkości liter. */
  search(query: string): ResolvedEntry[] {
    const needle = query.trim().toLowerCase();
    if (needle === "") return this.entries();
    return this.entries().filter((item) => {
      const haystack = `${item.entry.name} ${item.entry.description ?? ""}`.toLowerCase();
      return haystack.includes(needle);
    });
  }
}

/** Buduje rejestr z katalogów źródeł marketplace; błędne indeksy trafiają do wykazu błędów. */
function loadMarketplaces(
  dirs: readonly string[],
  fs: PluginFs,
  blocked: readonly string[] = [],
): { registry: MarketplaceRegistry; failures: Record<string, string> } {
  const registry = new MarketplaceRegistry(blocked);
  const failures: Record<string, string> = {};
  for (const dir of dirs) {
    const marketplace = readMarketplace(dir, fs);
    if (!marketplace.ok) {
      failures[dir] = `${marketplace.error.code}: ${marketplace.error.message}`;
      continue;
    }
    const registered = registry.register(marketplace.value, dir);
    if (!registered.ok) failures[dir] = `${registered.error.code}: ${registered.error.message}`;
  }
  return { registry, failures };
}

export {
  parseMarketplace,
  readMarketplace,
  parsePluginRef,
  loadMarketplaces,
  MarketplaceRegistry,
  MARKETPLACE_FILE,
};
export type { MarketplaceEntry, MarketplaceOwner, Marketplace, MarketplaceError, MarketplaceErrorCode, ResolvedEntry };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
