// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: rule-store (sektor uprawnień Danaco Code).
// Odpowiedzialność: moduł utrzymuje magazyn reguł uprawnień według źródła, udostępniając filtr reguł
//   wyłącznie zarządzanych, dodanie, zastąpienie oraz usunięcie reguł, a także utrwalanie zmian w
//   pliku warstwy docelowej; warstwa polityki pozostaje tylko do odczytu.
// Zależności: moduł korzysta z funkcji modułu node:path, z funkcji err i ok oraz z typu Result
//   sektora współdzielonego, z funkcji rozpoznania trybu modułu modes, z funkcji guarded modułu
//   settings-sources oraz z typów reguł i utrwalania modułu types.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { err, ok } from "../shared/index.ts";
import type { Result } from "../shared/index.ts";
import { isExternalPermissionMode } from "./modes.ts";
import type { ExternalPermissionMode } from "./modes.ts";
import { guarded } from "./settings-sources.ts";
import type { SettingsLocations } from "./settings-sources.ts";
import type {
  DirectoryChange,
  FileSystemPort,
  PermissionRule,
  PersistedDestination,
  RuleCodec,
  RuleEffect,
  RuleSource,
  RuleStore,
  RuleStoreError,
  RuleStoreErrorCode,
  RuleValue,
  SettingsPersistence,
  UpdateDestination,
} from "./types.ts";

/**
 * Dane wejściowe budowy magazynu reguł. Pole `rules` zawiera wynik ładowania ustawień, pole
 * `managedRulesOnly` znacznik ograniczenia do reguł zarządzanych, pole `locations` położenia plików
 * warstw, pole `fs` port systemu plików, pole `codec` kodek reguł, a pole `roots` korzenie źródeł dla
 * nowych reguł.
 */
interface RuleStoreInput {
  rules: readonly PermissionRule[];
  managedRulesOnly: boolean;
  locations: SettingsLocations;
  fs: FileSystemPort;
  codec: RuleCodec;
  roots: Readonly<Record<UpdateDestination, string>>;
}

type Outcome<T = void> = Result<T, RuleStoreError>;

type JsonObject = Record<string, unknown>;

type ChangeKind = "add" | "replace" | "remove";

/** Zmiana bloku permissions; wynik true oznacza, że plik trzeba zapisać. */
type BlockEdit = (block: JsonObject, path: string) => Outcome<boolean>;

/** Reguła po kontroli: wartość z rozbioru, zapis tekstowy i tożsamość do porównań. */
interface RuleEntry {
  value: RuleValue;
  text: string;
  id: string;
}

const SOURCE_ORDER: readonly RuleSource[] = ["managed", "flag", "local", "project", "user", "cliArg", "session"];
const PERSISTED: readonly string[] = ["local", "project", "user"];
const RULE_EFFECTS: readonly string[] = ["allow", "deny", "ask"];
const SESSION = "session";
const USER = "user";
const BLOCK = "permissions";
const MODE_KEY = "defaultMode";
const DIRECTORIES_KEY = "additionalDirectories";
const INDENT = 2;
const BYTE_ORDER_MARK = String.fromCharCode(0xfeff);

function failure(code: RuleStoreErrorCode, message: string): Result<never, RuleStoreError> {
  return err({ code, message });
}

function isRecord(value: unknown): value is JsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isPersisted(destination: string): destination is PersistedDestination {
  return PERSISTED.includes(destination);
}

function identity(rule: RuleValue): string {
  return JSON.stringify([rule.tool, rule.content ?? null]);
}

/** Reguła musi przetrwać zapis i ponowny rozbiór bez zmiany, inaczej plik niósłby inną regułę. */
function toEntry(codec: RuleCodec, rule: RuleValue, effect: RuleEffect): RuleEntry | undefined {
  try {
    const text = codec.format(rule);
    const parsed = codec.parse(text, effect);
    if (!parsed.ok || identity(parsed.value) !== identity(rule)) return undefined;
    return { value: parsed.value, text, id: identity(parsed.value) };
  } catch {
    return undefined;
  }
}

function textIdentity(codec: RuleCodec, item: unknown, effect: RuleEffect): string | undefined {
  if (typeof item !== "string") return undefined;
  try {
    const parsed = codec.parse(item, effect);
    return parsed.ok ? identity(parsed.value) : undefined;
  } catch {
    return undefined;
  }
}

/** Miejscem docelowym jest sesja albo plik warstwy zapisywalnej; inne źródła są tylko do odczytu. */
function checkChange(
  codec: RuleCodec,
  destination: UpdateDestination,
  effect: RuleEffect,
  values: readonly RuleValue[],
): Outcome<RuleEntry[]> {
  if (destination !== SESSION && !isPersisted(destination)) {
    return failure("read-only", `rules of the ${String(destination)} source cannot be changed`);
  }
  if (!RULE_EFFECTS.includes(effect)) return failure("invalid-rule", `unknown rule effect ${String(effect)}`);
  if (!Array.isArray(values)) return failure("invalid-rule", "expected a list of rules");
  const entries = new Map<string, RuleEntry>();
  for (const [index, value] of values.entries()) {
    const entry = toEntry(codec, value, effect);
    if (entry === undefined) return failure("invalid-rule", `rule ${index + 1} cannot be stored as a ${effect} rule`);
    entries.set(entry.id, entry);
  }
  return ok([...entries.values()]);
}

function mergeEntries<T>(
  kind: ChangeKind,
  current: readonly T[],
  entries: readonly RuleEntry[],
  idOf: (item: T) => string | undefined,
  make: (entry: RuleEntry) => T,
): T[] {
  if (kind === "replace") return entries.map(make);
  const ids = new Set(entries.map((entry) => entry.id));
  if (kind === "remove") return current.filter((item) => !ids.has(idOf(item) ?? ""));
  const present = new Set(current.map(idOf));
  return [...current, ...entries.filter((entry) => !present.has(entry.id)).map(make)];
}

/** Dla nieistniejącego celu rozwiązywany jest najbliższy istniejący przodek. */
function realTarget(fs: FileSystemPort, path: string): string {
  let current = resolve(path);
  const tail: string[] = [];
  for (;;) {
    const probe = current;
    const real = guarded(probe, () => fs.realPath(probe));
    if (real.ok) return join(real.value, ...tail);
    const parent = dirname(probe);
    if (parent === probe) return join(probe, ...tail);
    tail.unshift(basename(probe));
    current = parent;
  }
}

/** Cel zapisu nie może być plikiem polityki, plikiem flagi ani leżeć w katalogu dokładek. */
function isProtected(input: RuleStoreInput, path: string): boolean {
  const { fs, locations } = input;
  const target = realTarget(fs, path);
  const files = [locations.managed, locations.flag].flatMap((file) => (file === undefined ? [] : [realTarget(fs, file)]));
  if (files.includes(target)) return true;
  if (locations.managedDropInDir === undefined) return false;
  const dropIn = realTarget(fs, locations.managedDropInDir);
  return target === dropIn || target.startsWith(dropIn + sep);
}

/** Pliki warstw project i local leżą w drzewie repozytorium; dowiązanie na drodze do nich skierowałoby odczyt i zapis poza projekt. */
function leavesRoot(input: RuleStoreInput, destination: PersistedDestination, path: string): boolean {
  if (destination === USER) return false;
  const root = input.roots[destination];
  if (typeof root !== "string") return true;
  const inside = relative(resolve(root), resolve(path));
  if (inside === "" || inside === ".." || inside.startsWith(`..${sep}`) || isAbsolute(inside)) return true;
  return realTarget(input.fs, path) !== join(realTarget(input.fs, root), inside);
}

/** Plik istniejący, który nie jest obiektem JSON, nie jest nadpisywany. */
function readDocument(fs: FileSystemPort, path: string): Outcome<JsonObject> {
  const read = guarded(path, () => fs.readText(path));
  if (!read.ok) {
    if (read.error.code === "not-found") return ok({});
    return failure("write-failed", `cannot read ${path}: ${read.error.message}`);
  }
  const text = read.value.startsWith(BYTE_ORDER_MARK) ? read.value.slice(BYTE_ORDER_MARK.length) : read.value;
  if (text.trim() === "") return ok({});
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return failure("write-failed", `${path} is not valid JSON and was not overwritten`);
  }
  if (isRecord(parsed)) return ok(parsed);
  return failure("write-failed", `${path} does not contain a JSON object and was not overwritten`);
}

function sectionOf(document: JsonObject, path: string): Outcome<JsonObject> {
  if (!Object.hasOwn(document, BLOCK)) {
    const created: JsonObject = {};
    document[BLOCK] = created;
    return ok(created);
  }
  const block = document[BLOCK];
  if (isRecord(block)) return ok(block);
  return failure("write-failed", `${BLOCK} in ${path} is not an object and was not overwritten`);
}

function listOf(block: JsonObject, key: string, path: string): Outcome<unknown[]> {
  if (!Object.hasOwn(block, key)) return ok([]);
  const list: unknown = block[key];
  if (Array.isArray(list)) return ok([...list]);
  return failure("write-failed", `${BLOCK}.${key} in ${path} is not an array and was not overwritten`);
}

function updateFile(input: RuleStoreInput, destination: PersistedDestination, edit: BlockEdit): Outcome {
  const path = input.locations[destination];
  if (!isAbsolute(path)) return failure("write-failed", `the ${destination} settings path is not absolute: ${path}`);
  if (isProtected(input, path)) {
    return failure("read-only", `the ${destination} settings file resolves to a read-only policy or flag file: ${path}`);
  }
  if (leavesRoot(input, destination, path)) {
    return failure("write-failed", `the ${destination} settings file is outside its root or is reached through a link: ${path}`);
  }
  const document = readDocument(input.fs, path);
  if (!document.ok) return document;
  const block = sectionOf(document.value, path);
  if (!block.ok) return block;
  const edited = edit(block.value, path);
  if (!edited.ok) return edited;
  if (!edited.value) return ok(undefined);
  const text = `${JSON.stringify(document.value, null, INDENT)}\n`;
  const written = guarded(path, () => input.fs.writeText(path, text));
  return written.ok ? ok(undefined) : failure("write-failed", `cannot write ${path}: ${written.error.message}`);
}

/** Wpisy pliku, których rozbiór się nie udaje, są zachowywane przy dodaniu i usunięciu. */
function ruleEdit(codec: RuleCodec, kind: ChangeKind, effect: RuleEffect, entries: readonly RuleEntry[]): BlockEdit {
  return (block, path) => {
    const list = listOf(block, effect, path);
    if (!list.ok) return list;
    const idOf = (item: unknown): string | undefined => textIdentity(codec, item, effect);
    const next = mergeEntries<unknown>(kind, list.value, entries, idOf, (entry) => entry.text);
    block[effect] = next;
    return ok(JSON.stringify(next) !== JSON.stringify(list.value));
  };
}

function ordered(rules: readonly PermissionRule[]): PermissionRule[] {
  return [...rules].sort((left, right) => SOURCE_ORDER.indexOf(left.source) - SOURCE_ORDER.indexOf(right.source));
}

function changeRules(
  rules: readonly PermissionRule[],
  kind: ChangeKind,
  destination: UpdateDestination,
  effect: RuleEffect,
  entries: readonly RuleEntry[],
  root: string,
): PermissionRule[] {
  const targeted = (rule: PermissionRule): boolean => rule.source === destination && rule.effect === effect;
  const make = (entry: RuleEntry): PermissionRule => Object.freeze({ ...entry.value, source: destination, effect, root });
  const next = mergeEntries(kind, rules.filter(targeted), entries, identity, make);
  const kept = new Set(next);
  const retained = rules.filter((rule) => !targeted(rule) || kept.has(rule));
  return ordered([...retained, ...next.filter((rule) => !rules.includes(rule))]);
}

/** Przy regułach wyłącznie zarządzanych zostają reguły polityki oraz odmowy i pytania z flag i sesji. */
function isActive(rule: PermissionRule, managedRulesOnly: boolean): boolean {
  if (!managedRulesOnly || rule.source === "managed") return true;
  return (rule.source === "cliArg" || rule.source === SESSION) && rule.effect !== "allow";
}

function saveDefaultMode(input: RuleStoreInput, destination: PersistedDestination, mode: ExternalPermissionMode): Outcome {
  if (!isPersisted(destination)) return failure("read-only", `the ${String(destination)} source has no settings file`);
  if (typeof mode !== "string" || !isExternalPermissionMode(mode)) {
    return failure("invalid-rule", `${String(mode)} is not an external permission mode`);
  }
  return updateFile(input, destination, (block) => {
    const changed = block[MODE_KEY] !== mode;
    block[MODE_KEY] = mode;
    return ok(changed);
  });
}

function saveDirectories(
  input: RuleStoreInput,
  destination: PersistedDestination,
  directories: readonly string[],
  change: DirectoryChange,
): Outcome {
  if (!isPersisted(destination)) return failure("read-only", `the ${String(destination)} source has no settings file`);
  if (!Array.isArray(directories) || directories.some((entry: unknown) => typeof entry !== "string" || entry.trim() === "")) {
    return failure("invalid-rule", "expected a list of non-empty directory paths");
  }
  const wanted = [...new Set(directories)];
  return updateFile(input, destination, (block, path) => {
    const list = listOf(block, DIRECTORIES_KEY, path);
    if (!list.ok) return list;
    const next =
      change === "add"
        ? [...list.value, ...wanted.filter((entry) => !list.value.includes(entry))]
        : list.value.filter((item) => typeof item !== "string" || !wanted.includes(item));
    block[DIRECTORIES_KEY] = next;
    return ok(next.length !== list.value.length);
  });
}

/**
 * Tworzy magazyn reguł uprawnień. Pamięć wewnętrzna zmienia się dopiero po udanym zapisie pliku
 * warstwy docelowej, dzięki czemu nieudany zapis nie wprowadza zmiany.
 *
 * @param input Dane wejściowe obejmujące reguły, położenia plików, port systemu plików, kodek oraz
 *   korzenie źródeł.
 * @returns Magazyn reguł udostępniający odczyt, zmianę oraz utrwalanie ustawień.
 */
function createRuleStore(input: RuleStoreInput): RuleStore & SettingsPersistence {
  let rules = ordered(input.rules.map((rule) => Object.freeze({ ...rule })));

  const change = (kind: ChangeKind, destination: UpdateDestination, effect: RuleEffect, values: readonly RuleValue[]): Outcome => {
    const checked = checkChange(input.codec, destination, effect, values);
    if (!checked.ok) return checked;
    if (isPersisted(destination)) {
      const saved = updateFile(input, destination, ruleEdit(input.codec, kind, effect, checked.value));
      if (!saved.ok) return saved;
    }
    rules = changeRules(rules, kind, destination, effect, checked.value, input.roots[destination]);
    return ok(undefined);
  };

  return {
    all: () => [...rules],
    active: () => rules.filter((rule) => isActive(rule, input.managedRulesOnly)),
    add: (destination, effect, values) => change("add", destination, effect, values),
    replace: (destination, effect, values) => change("replace", destination, effect, values),
    remove: (destination, effect, values) => change("remove", destination, effect, values),
    saveDefaultMode: (destination, mode) => saveDefaultMode(input, destination, mode),
    saveDirectories: (destination, directories, kind) => saveDirectories(input, destination, directories, kind),
  };
}

export { createRuleStore };
export type { RuleStoreInput };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------

// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe produktu Danaco Code udostępniane na warunkach licencji własnościowej;
// redystrybucja oraz modyfikacja bez pisemnej zgody podmiotu uprawnionego są zabronione.
// Wsparcie: support@danaco-group.pl.
// Koniec pliku.
