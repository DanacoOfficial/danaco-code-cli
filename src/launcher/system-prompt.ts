// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// -----------------------------------------------------------------------------
// Moduł: launcher/system-prompt (generowanie warstwowej konfiguracji systemowej).
// Odpowiedzialność: moduł składa konfigurację systemową sesji z bieżących plików pięciu bloków
//   warstwy konta, odczytuje rejestr zmiennych sterujących wyborem i kolejnością bloków, waliduje
//   ścieżki względne, wyznacza plik wynikowy oraz atomowo zapisuje wygenerowaną treść. Konfiguracja
//   powstaje przy każdym starcie sesji, aby sesja zawsze otrzymała aktualną treść bez ponownego
//   renderu profilu.
// Zależności: moduł korzysta z funkcji skrótu i generatora bajtów losowych, operacji systemu plików
//   oraz funkcji łączenia i relatywizacji ścieżek biblioteki standardowej.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { createHash, randomBytes } from "node:crypto";
import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  unlinkSync,
} from "node:fs";
import { writeFileSync, fsyncSync, openSync, closeSync } from "node:fs";
import { dirname, join, relative } from "node:path";

const BLOCK_COUNT = 5;
const SEPARATOR = "\n\n---\n\n";
const LAYER_PREFIX = "danaco-system-prompt-layer:";
const ACTIVE_SUFFIX = "-0";
const INACTIVE_SUFFIX = "-1";
const REGISTRY_RELATIVE = "danaco-code-cli-config/code-cli/danaco-code-cli-variables.json";
const OUTPUT_FILE_MODE = 0o600;
const PREFIX = "DANACO_SYSTEM_PROMPT_";
const ROOT_VARIABLE = `${PREFIX}ROOT`;
const OUTPUT_VARIABLE = `${PREFIX}OUTPUT`;

// Wartości używane, gdy rejestr zmiennych nie ma wpisu; muszą zgadzać się z generatorem w Pythonie.
const DEFAULTS: Record<string, unknown> = {
  [ROOT_VARIABLE]: "danaco-system-prompt-config",
  [`${PREFIX}DIR_1`]: "01-directive",
  [`${PREFIX}DIR_2`]: "02-policy",
  [`${PREFIX}DIR_3`]: "03-regulations-<server>",
  [`${PREFIX}DIR_4`]: "04-agent-report",
  [`${PREFIX}DIR_5`]: "05-reserved",
  [`${PREFIX}BLOCK_1_LOAD`]: true,
  [`${PREFIX}BLOCK_2_LOAD`]: true,
  [`${PREFIX}BLOCK_3_LOAD`]: true,
  [`${PREFIX}BLOCK_4_LOAD`]: true,
  [`${PREFIX}BLOCK_5_LOAD`]: true,
  [OUTPUT_VARIABLE]: "system-prompt/<profile>/system-prompt.conf",
};
const TRUE_VALUES: readonly unknown[] = [true, 1, "1", "true"];
const FALSE_VALUES: readonly unknown[] = [false, 0, "0", "false"];

/** Błąd zgłaszany, gdy konfiguracja systemowa nie może zostać zbudowana z plików bloków warstwy. */
class PromptBuildError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PromptBuildError";
  }
}

/** Stan pojedynczego bloku warstwy: wczytany, pusty, brakujący albo wyłączony. */
type BlockState = "loaded" | "empty" | "missing" | "disabled";

/** Wynik generowania konfiguracji systemowej: treść, sumy kontrolne bloków oraz ich stany. */
interface GeneratedPrompt {
  text: string;
  digests: Record<string, string>;
  blocks: [number, BlockState, string | null][];
}

/** Rejestr zmiennych sterujących wyborem, kolejnością i ścieżkami bloków warstwy. */
type Registry = Record<string, unknown>;

/** Pierwszeństwo ma pole `value`, przy `null` pole `default`, a bez wpisu wartość z `DEFAULTS`. */
function registryValue(registry: Registry, name: string): unknown {
  const variables = registry.variables;
  const entry =
    typeof variables === "object" && variables !== null ? (variables as Registry)[name] : undefined;
  if (typeof entry === "object" && entry !== null && !Array.isArray(entry)) {
    const record = entry as Registry;
    const value = record.value ?? record.default;
    if (value !== null && value !== undefined && value !== "") return value;
  }
  return DEFAULTS[name];
}

/**
 * Odczytuje z rejestru wartość tekstową zmiennej o podanej nazwie.
 *
 * @param registry Rejestr zmiennych, z którego pobierana jest wartość.
 * @param name Nazwa zmiennej, której wartość jest odczytywana.
 * @returns Wartość tekstowa zmiennej.
 * @throws PromptBuildError, gdy wartość zmiennej nie jest tekstem.
 */
function textValue(registry: Registry, name: string): string {
  const value = registryValue(registry, name);
  if (typeof value !== "string")
    throw new PromptBuildError(`variable ${name}: text required, value ${String(value)}`);
  return value;
}

// Ścieżki z rejestru nie mogą wyjść poza katalog danaco-config, stąd zakaz `..` i ścieżek
// bezwzględnych.
function relativePath(value: string, name: string): string {
  const parts = value.split("/");
  if (!value || value.startsWith("/") || parts.includes("..") || parts.includes("")) {
    throw new PromptBuildError(
      `variable ${name}: a relative path without \`..\` is required, value '${value}'`,
    );
  }
  return value;
}

/**
 * Rozstrzyga, czy blok o podanym numerze jest włączony, na podstawie wartości przełącznika w rejestrze.
 *
 * @param registry Rejestr zmiennych, z którego odczytywany jest przełącznik bloku.
 * @param number Numer bloku warstwy.
 * @returns Wartość logiczna wskazująca, czy blok jest włączony.
 * @throws PromptBuildError, gdy wartość przełącznika nie jest poprawną wartością logiczną.
 */
function blockEnabled(registry: Registry, number: number): boolean {
  const name = `${PREFIX}BLOCK_${number}_LOAD`;
  const value = registryValue(registry, name);
  if (TRUE_VALUES.includes(value)) return true;
  if (FALSE_VALUES.includes(value)) return false;
  throw new PromptBuildError(
    `variable ${name}: a switch (true or false) is required, value ${String(value)}`,
  );
}

function blockState(fileName: string): string | null {
  const stem = fileName.includes(".") ? fileName.slice(0, fileName.lastIndexOf(".")) : fileName;
  if (stem.endsWith(ACTIVE_SUFFIX)) return ACTIVE_SUFFIX;
  if (stem.endsWith(INACTIVE_SUFFIX)) return INACTIVE_SUFFIX;
  return null;
}

function isDirectory(path: string): boolean {
  try {
    return lstatSync(path).isDirectory();
  } catch {
    return false;
  }
}

function isFile(path: string): boolean {
  try {
    return lstatSync(path).isFile();
  } catch {
    return false;
  }
}

/**
 * Wybiera plik aktywny bloku w podanym katalogu na podstawie przyrostka nazwy.
 *
 * @param directory Katalog bloku warstwy, w którym wyszukiwany jest plik aktywny.
 * @returns Ścieżka pliku aktywnego bloku albo wartość null, gdy brak takiego pliku.
 * @throws PromptBuildError, gdy katalog bloku nie istnieje albo zawiera więcej niż jeden plik aktywny.
 */
function selectBlockFile(directory: string): string | null {
  if (!isDirectory(directory)) throw new PromptBuildError(`missing block directory: ${directory}`);
  const active = readdirSync(directory)
    .sort()
    .filter(
      (entry) =>
        !entry.startsWith(".") &&
        isFile(join(directory, entry)) &&
        blockState(entry) === ACTIVE_SUFFIX,
    )
    .map((entry) => join(directory, entry));
  if (active.length > 1) {
    const names = active.map((path) => path.slice(directory.length + 1)).join(", ");
    throw new PromptBuildError(
      `the block directory ${directory} has more than one ` +
        `file with the suffix ${ACTIVE_SUFFIX}: ${names}`,
    );
  }
  return active[0] ?? null;
}

/** Brak pliku rejestru nie jest błędem: generator używa wtedy wartości z `DEFAULTS`. */
function loadRegistry(configRoot: string): Registry {
  const path = join(configRoot, REGISTRY_RELATIVE);
  let text: string;
  try {
    text = readFileSync(path, "utf8");
  } catch (error) {
    if ((error as { code?: string }).code === "ENOENT") return {};
    throw new PromptBuildError(`registry ${path}: ${(error as Error).message}`);
  }
  try {
    const data: unknown = JSON.parse(text);
    return typeof data === "object" && data !== null && !Array.isArray(data)
      ? (data as Registry)
      : {};
  } catch (error) {
    throw new PromptBuildError(`registry ${path}: ${(error as Error).message}`);
  }
}

function readBlock(
  file: string,
  configRoot: string,
): { text: string; relative: string; sum: string } {
  const raw = readFileSync(file);
  const path = relative(configRoot, file);
  const sum = createHash("sha256").update(raw).digest("hex");
  try {
    return {
      text: new TextDecoder("utf-8", { fatal: true }).decode(raw).trim(),
      relative: path,
      sum,
    };
  } catch (error) {
    throw new PromptBuildError(`block file ${path}: invalid UTF-8 (${(error as Error).message})`);
  }
}

/**
 * Blok bez pliku aktywnego, pusty albo wyłączony znika razem z separatorem; pusty wynik jest
 * błędem.
 */
function generate(
  configRoot: string,
  server: string,
  layer: string,
  given?: Registry,
): GeneratedPrompt {
  const registry = given ?? loadRegistry(configRoot);
  relativePath(layer, "layer");
  const root = join(configRoot, relativePath(textValue(registry, ROOT_VARIABLE), ROOT_VARIABLE));
  if (!isDirectory(join(root, layer)))
    throw new PromptBuildError(`missing layer directory ${layer} in ${root}`);
  const parts: string[] = [];
  const digests: Record<string, string> = {};
  const blocks: GeneratedPrompt["blocks"] = [];
  for (let number = 1; number <= BLOCK_COUNT; number++) {
    if (!blockEnabled(registry, number)) {
      blocks.push([number, "disabled", null]);
      continue;
    }
    const variable = `${PREFIX}DIR_${number}`;
    const name = relativePath(
      textValue(registry, variable).replaceAll("<server>", server),
      variable,
    );
    const active = selectBlockFile(join(root, layer, name));
    if (active === null) {
      blocks.push([number, "missing", null]);
      continue;
    }
    const block = readBlock(active, configRoot);
    digests[block.relative] = block.sum;
    if (block.text) parts.push(block.text);
    blocks.push([number, block.text ? "loaded" : "empty", block.relative]);
  }
  if (parts.length === 0) {
    throw new PromptBuildError(
      `layer ${layer}: the system configuration is empty (no block has content)`,
    );
  }
  return { text: `${parts.join(SEPARATOR)}\n`, digests, blocks };
}

/**
 * Składa znacznik warstwy konfiguracji systemowej dla podanej nazwy warstwy.
 *
 * @param layer Nazwa warstwy konfiguracji systemowej.
 * @returns Znacznik warstwy złożony z przedrostka warstwy i jej nazwy.
 */
function marker(layer: string): string {
  return LAYER_PREFIX + layer;
}

/**
 * Wyodrębnia nazwę warstwy ze znacznika warstwy konfiguracji systemowej.
 *
 * @param value Wartość potencjalnie zawierająca znacznik warstwy.
 * @returns Nazwa warstwy albo wartość null, gdy wartość nie jest znacznikiem warstwy.
 */
function layerOf(value: unknown): string | null {
  return typeof value === "string" && value.startsWith(LAYER_PREFIX)
    ? value.slice(LAYER_PREFIX.length)
    : null;
}

/**
 * Wyznacza ścieżkę pliku wynikowego konfiguracji systemowej dla profilu na podstawie rejestru.
 *
 * @param store Katalog magazynu, względem którego rozwiązywana jest ścieżka pliku wynikowego.
 * @param profile Identyfikator profilu podstawiany w ścieżce pliku wynikowego.
 * @param registry Rejestr zmiennych dostarczający wzorzec ścieżki pliku wynikowego.
 * @returns Bezwzględna ścieżka pliku wynikowego konfiguracji systemowej.
 * @throws PromptBuildError, gdy wzorzec ścieżki nie jest poprawną ścieżką względną.
 */
function outputPath(store: string, profile: string, registry: Registry): string {
  const value = textValue(registry, OUTPUT_VARIABLE).replaceAll("<profile>", profile);
  return join(store, relativePath(value, OUTPUT_VARIABLE));
}

/**
 * Odczytuje bieżącą treść pliku wynikowego konfiguracji systemowej.
 *
 * @param path Ścieżka pliku wynikowego konfiguracji systemowej.
 * @returns Treść pliku albo wartość null, gdy plik nie istnieje lub nie może zostać odczytany.
 */
function readOutput(path: string): string | null {
  try {
    return readFileSync(path, "utf8");
  } catch {
    return null;
  }
}

/** Zapis atomowy przez plik tymczasowy w tym samym katalogu; zwraca, czy treść się zmieniła. */
function writeOutput(path: string, text: string): boolean {
  if (readOutput(path) === text) return false;
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  const temporary = join(dirname(path), `.system-prompt.${randomBytes(6).toString("hex")}`);
  try {
    writeFileSync(temporary, text, { mode: OUTPUT_FILE_MODE });
    chmodSync(temporary, OUTPUT_FILE_MODE);
    const descriptor = openSync(temporary, "r");
    try {
      fsyncSync(descriptor);
    } finally {
      closeSync(descriptor);
    }
    renameSync(temporary, path);
  } catch (error) {
    if (existsSync(temporary)) unlinkSync(temporary);
    throw error;
  }
  return true;
}

export {
  BLOCK_COUNT,
  SEPARATOR,
  LAYER_PREFIX,
  ACTIVE_SUFFIX,
  INACTIVE_SUFFIX,
  REGISTRY_RELATIVE,
  PREFIX,
  ROOT_VARIABLE,
  OUTPUT_VARIABLE,
  DEFAULTS,
  PromptBuildError,
  registryValue,
  textValue,
  relativePath,
  blockEnabled,
  blockState,
  selectBlockFile,
  loadRegistry,
  generate,
  marker,
  layerOf,
  outputPath,
  readOutput,
  writeOutput,
};
export type { GeneratedPrompt, BlockState, Registry };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
