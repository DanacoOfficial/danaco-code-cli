// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł: odczyt i walidacja manifestu pluginu podsystemu Code CLI.
// Odpowiedzialność: moduł lokalizuje, czyta i waliduje manifest pluginu oraz wyznacza bezwzględne
// ścieżki jego komponentów. Katalogiem kanonicznym jest katalog manifestu z plikiem plugin.json; moduł
// przyjmuje także zgodny katalog alternatywny oraz samodzielny plik plugin.json dla zgodności ze
// źródłami odniesienia. Dostęp do dysku przechodzi przez wstrzykiwany port, dzięki czemu moduł można
// sprawdzać bez rzeczywistych plików.
// Zależności: moduł korzysta z konstruktorów wyników modułu shared oraz z funkcji środowiska
// wykonawczego do odczytu systemu plików i pracy ze ścieżkami.

import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { err, ok } from "../shared/index.ts";
import type { Result } from "../shared/index.ts";

/** Port dostępu do dysku; domyślna implementacja opakowuje node:fs, test podaje wersję w pamięci. */
interface PluginFs {
  readFile(path: string): Result<string, string>;
  isDirectory(path: string): boolean;
  isFile(path: string): boolean;
  listEntries(path: string): string[];
}

/** Autor pluginu z manifestu. */
interface PluginAuthor {
  name: string;
  email?: string;
  url?: string;
}

/** Zawartość `plugin.json`: wymagana nazwa, reszta opcjonalna. */
interface PluginManifest {
  name: string;
  version?: string;
  description?: string;
  displayName?: string;
  author?: PluginAuthor;
  keywords?: string[];
  mcpServers?: Record<string, unknown>;
  commands?: string;
  agents?: string;
  hooks?: string;
  skills?: string;
}

/** Kod błędu manifestu: brak pliku, błąd parsowania JSON albo niepoprawna struktura. */
type ManifestErrorCode = "not_found" | "parse" | "invalid";

/** Błąd odczytu manifestu niesiony jako wynik, nie jako wyjątek. */
interface ManifestError {
  code: ManifestErrorCode;
  message: string;
}

/** Bezwzględne ścieżki komponentów pluginu po uwzględnieniu nadpisań z manifestu. */
interface PluginLayout {
  skills: string;
  hooks: string;
  commands: string;
  agents: string;
  mcp: string;
}

/** Wczytany manifest razem ze ścieżką pliku, z której pochodzi. */
interface ReadManifest {
  manifest: PluginManifest;
  manifestPath: string;
}

/**
 * Nazwa pliku manifestu pluginu.
 */
const MANIFEST_FILE = "plugin.json";
/**
 * Nazwy katalogów, w których wyszukiwany jest manifest pluginu, w kolejności preferencji.
 */
const MANIFEST_DIR_NAMES = [".danaco-plugin", ".claude-plugin"];
const SEMVER = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Domyślny port dysku oparty na node:fs; każdy błąd I/O staje się wynikiem, nie wyjątkiem. */
function nodePluginFs(): PluginFs {
  return {
    readFile(path) {
      try {
        return ok(readFileSync(path, "utf8"));
      } catch (error) {
        return err(error instanceof Error ? error.message : String(error));
      }
    },
    isDirectory(path) {
      try {
        return statSync(path).isDirectory();
      } catch {
        return false;
      }
    },
    isFile(path) {
      try {
        return statSync(path).isFile();
      } catch {
        return false;
      }
    },
    listEntries(path) {
      try {
        return readdirSync(path).sort();
      } catch {
        return [];
      }
    },
  };
}

/** Sprawdza, czy łańcuch jest wersją semantyczną wymaganą do publikacji i zależności. */
function isSemver(version: string): boolean {
  return SEMVER.test(version);
}

function coerceAuthor(value: unknown): Result<PluginAuthor | undefined, ManifestError> {
  if (value === undefined) return ok(undefined);
  if (!isRecord(value)) return err({ code: "invalid", message: "plugin manifest 'author' must be an object" });
  const name = value["name"];
  if (typeof name !== "string" || name.trim() === "")
    return err({ code: "invalid", message: "plugin manifest 'author.name' must be a non-empty string" });
  const author: PluginAuthor = { name };
  if (value["email"] !== undefined) {
    if (typeof value["email"] !== "string") return err({ code: "invalid", message: "plugin manifest 'author.email' must be a string" });
    author.email = value["email"];
  }
  if (value["url"] !== undefined) {
    if (typeof value["url"] !== "string") return err({ code: "invalid", message: "plugin manifest 'author.url' must be a string" });
    author.url = value["url"];
  }
  return ok(author);
}

function coerceKeywords(value: unknown): Result<string[] | undefined, ManifestError> {
  if (value === undefined) return ok(undefined);
  if (!Array.isArray(value) || value.some((item) => typeof item !== "string"))
    return err({ code: "invalid", message: "plugin manifest 'keywords' must be an array of strings" });
  return ok([...(value as string[])]);
}

const STRING_FIELDS = ["version", "description", "displayName", "commands", "agents", "hooks", "skills"] as const;

function coerceStringFields(data: Record<string, unknown>, manifest: PluginManifest): ManifestError | undefined {
  for (const key of STRING_FIELDS) {
    const value = data[key];
    if (value === undefined) continue;
    if (typeof value !== "string") return { code: "invalid", message: `plugin manifest field '${key}' must be a string` };
    manifest[key] = value;
  }
  return undefined;
}

/** Waliduje rozpakowany obiekt JSON i składa z niego manifest; nie dotyka dysku. */
function coerceManifest(data: unknown): Result<PluginManifest, ManifestError> {
  if (!isRecord(data)) return err({ code: "invalid", message: "plugin manifest must be a JSON object" });
  const name = data["name"];
  if (typeof name !== "string" || name.trim() === "")
    return err({ code: "invalid", message: "plugin manifest requires a non-empty 'name'" });
  const manifest: PluginManifest = { name: name.trim() };
  const stringError = coerceStringFields(data, manifest);
  if (stringError !== undefined) return err(stringError);
  const author = coerceAuthor(data["author"]);
  if (!author.ok) return author;
  if (author.value !== undefined) manifest.author = author.value;
  const keywords = coerceKeywords(data["keywords"]);
  if (!keywords.ok) return keywords;
  if (keywords.value !== undefined) manifest.keywords = keywords.value;
  if (data["mcpServers"] !== undefined) {
    if (!isRecord(data["mcpServers"])) return err({ code: "invalid", message: "plugin manifest 'mcpServers' must be an object" });
    manifest.mcpServers = data["mcpServers"];
  }
  return ok(manifest);
}

/** Parsuje treść `plugin.json`; błąd składni i zła struktura wracają jako wynik. */
function parseManifest(raw: string): Result<PluginManifest, ManifestError> {
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch (error) {
    return err({ code: "parse", message: error instanceof Error ? error.message : "invalid JSON" });
  }
  return coerceManifest(data);
}

/** Znajduje ścieżkę manifestu w katalogu pluginu, próbując kolejnych znanych położeń. */
function locateManifest(dir: string, fs: PluginFs): Result<string, ManifestError> {
  for (const sub of MANIFEST_DIR_NAMES) {
    const candidate = join(dir, sub, MANIFEST_FILE);
    if (fs.isFile(candidate)) return ok(candidate);
  }
  const bare = join(dir, MANIFEST_FILE);
  if (fs.isFile(bare)) return ok(bare);
  return err({ code: "not_found", message: `no plugin manifest found in ${dir}` });
}

/** Lokalizuje, czyta i waliduje manifest katalogu pluginu. */
function readManifest(dir: string, fs: PluginFs): Result<ReadManifest, ManifestError> {
  const located = locateManifest(dir, fs);
  if (!located.ok) return located;
  const raw = fs.readFile(located.value);
  if (!raw.ok) return err({ code: "not_found", message: raw.error });
  const parsed = parseManifest(raw.value);
  if (!parsed.ok) return parsed;
  return ok({ manifest: parsed.value, manifestPath: located.value });
}

/** Składa bezwzględne ścieżki komponentów, honorując nadpisania ścieżek z manifestu. */
function componentLayout(manifest: PluginManifest, dir: string): PluginLayout {
  return {
    skills: resolve(dir, manifest.skills ?? "skills"),
    hooks: resolve(dir, manifest.hooks ?? "hooks"),
    commands: resolve(dir, manifest.commands ?? "commands"),
    agents: resolve(dir, manifest.agents ?? "agents"),
    mcp: resolve(dir, ".mcp.json"),
  };
}

export {
  nodePluginFs,
  isSemver,
  parseManifest,
  locateManifest,
  readManifest,
  componentLayout,
  MANIFEST_FILE,
  MANIFEST_DIR_NAMES,
};
export type { PluginFs, PluginAuthor, PluginManifest, ManifestError, ManifestErrorCode, PluginLayout, ReadManifest };

// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe produktu Danaco Code udostępniane na warunkach licencji własnościowej;
// redystrybucja oraz modyfikacja bez pisemnej zgody podmiotu uprawnionego są zabronione.
// Wsparcie: support@danaco-group.pl.
// Koniec pliku.
