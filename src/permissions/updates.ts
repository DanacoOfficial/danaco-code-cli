// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: updates (sektor uprawnień Danaco Code).
// Odpowiedzialność: moduł obsługuje aktualizacje uprawnień pochodzące z rozstrzygnięcia Operatora, z
//   hooka żądania uprawnień oraz z propozycji, wykonując rozbiór i zapis postaci protokołu, walidację
//   względem polityki oraz zastosowanie na magazynie reguł i katalogach.
// Zależności: moduł korzysta z funkcji modułu node:path, z funkcji err i ok oraz z typu Result sektora
//   współdzielonego, z grupy PERMISSION, ze stałych MCP, z funkcji trybów modułu modes oraz z typów
//   aktualizacji modułu types.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { posix } from "node:path";
import { err, ok } from "../shared/index.ts";
import type { Result } from "../shared/index.ts";
import { PERMISSION } from "./keys.ts";
import { MCP_SEPARATOR, MCP_TOOL_PREFIX } from "./mcp.ts";
import { isExternalPermissionMode, isPermissionMode, modeAvailability, resolveModeAlias } from "./modes.ts";
import type { ExternalPermissionMode } from "./modes.ts";
import type {
  AppliedUpdates,
  PermissionUpdate,
  RuleEffect,
  RuleStoreError,
  RuleValue,
  UpdateConstraints,
  UpdateDestination,
  UpdateError,
  UpdateErrorCode,
  UpdateTargets,
} from "./types.ts";

type RuleUpdate = Extract<PermissionUpdate, { rules: RuleValue[] }>;
type DirectoryUpdate = Extract<PermissionUpdate, { directories: string[] }>;
type ModeUpdate = Extract<PermissionUpdate, { type: "setMode" }>;

interface Failure {
  code: UpdateErrorCode;
  message: string;
}

/**
 * Domyślny łączny limit aktualizacji, reguł i katalogów jednej listy protokołu, odpowiadający
 * wartości domyślnej klucza konfiguracji UPDATE_MAX_ITEMS.
 */
const DEFAULT_MAX_UPDATE_ITEMS: number = PERMISSION.members.UPDATE_MAX_ITEMS.fallback;

/** Miejsca docelowe protokołu; warstwy polityki, flag i argumentów nie mają wpisu. */
const WIRE_DESTINATIONS: Readonly<Record<string, UpdateDestination>> = {
  userSettings: "user",
  projectSettings: "project",
  localSettings: "local",
  session: "session",
};

const WIRE_NAMES: Readonly<Record<UpdateDestination, string>> = {
  user: "userSettings",
  project: "projectSettings",
  local: "localSettings",
  session: "session",
};

const RULE_EFFECTS: readonly string[] = ["allow", "deny", "ask"];

/** Znaki nazwy narzędzia dopuszczone przez zapis reguł. */
const TOOL_NAME = /^[A-Za-z0-9_.*-]+$/;

const DESCRIBE_LIMIT = 80;

function fail(code: UpdateErrorCode, message: string, update?: PermissionUpdate): Result<never, UpdateError> {
  return err(update === undefined ? { code, message } : { code, message, update });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function describe(value: unknown): string {
  const text = typeof value === "string" ? JSON.stringify(value) : typeof value;
  return text.length > DESCRIBE_LIMIT ? `${text.slice(0, DESCRIBE_LIMIT)}...` : text;
}

function isRuleEffect(value: unknown): value is RuleEffect {
  return typeof value === "string" && RULE_EFFECTS.includes(value);
}

function isDestination(value: unknown): value is UpdateDestination {
  return typeof value === "string" && Object.hasOwn(WIRE_NAMES, value);
}

function wireDestination(value: unknown): UpdateDestination | undefined {
  return typeof value === "string" && Object.hasOwn(WIRE_DESTINATIONS, value) ? WIRE_DESTINATIONS[value] : undefined;
}

function wireItemCount(value: unknown): number {
  if (!isRecord(value)) return 1;
  const rules: unknown = value["rules"];
  const directories: unknown = value["directories"];
  return 1 + (Array.isArray(rules) ? rules.length : 0) + (Array.isArray(directories) ? directories.length : 0);
}

function tooMany(limit: number): Result<never, UpdateError> {
  return fail("invalid", `permission updates hold more than ${limit} updates, rules and directories in all`);
}

/** Alias `manual` oznacza `default`; tryb wewnętrzny jest odrzucany osobnym kodem. */
function checkMode(mode: unknown): Result<ExternalPermissionMode, UpdateError> {
  if (typeof mode !== "string") return fail("invalid", "setMode needs a mode name");
  const resolved = resolveModeAlias(mode.trim());
  if (isExternalPermissionMode(resolved)) return ok(resolved);
  if (isPermissionMode(resolved)) return fail("internal-mode", `mode ${describe(resolved)} is internal and cannot be set`);
  return fail("invalid", `unknown permission mode ${describe(mode)}`);
}

function wireRule(value: unknown): RuleValue | undefined {
  if (!isRecord(value)) return undefined;
  const tool = value["toolName"];
  const content = value["ruleContent"];
  if (typeof tool !== "string") return undefined;
  if (content === undefined) return { tool };
  return typeof content === "string" ? { tool, content } : undefined;
}

function wireRules(value: unknown): RuleValue[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const rules: RuleValue[] = [];
  for (const entry of value) {
    const rule = wireRule(entry);
    if (rule === undefined) return undefined;
    rules.push(rule);
  }
  return rules;
}

function parseRuleUpdate(
  type: RuleUpdate["type"],
  value: Record<string, unknown>,
  destination: UpdateDestination,
): Result<PermissionUpdate, UpdateError> {
  const behavior = value["behavior"];
  if (!isRuleEffect(behavior)) return fail("invalid", `${type} has an unknown behavior ${describe(behavior)}`);
  const rules = wireRules(value["rules"]);
  if (rules === undefined) return fail("invalid", `${type} needs a list of rules shaped { toolName, ruleContent? }`);
  return ok({ type, rules, behavior, destination });
}

function parseDirectoryUpdate(
  type: DirectoryUpdate["type"],
  value: Record<string, unknown>,
  destination: UpdateDestination,
): Result<PermissionUpdate, UpdateError> {
  const list: unknown = value["directories"];
  if (!Array.isArray(list) || !list.every((entry) => typeof entry === "string")) {
    return fail("invalid", `${type} needs a list of directory paths`);
  }
  return ok({ type, directories: list.map(String), destination });
}

/**
 * Odwzorowuje pojedynczą aktualizację w postaci protokołu na model wewnętrzny. Miejsce docelowe
 * spoza czterech warstw zapisywalnych jest traktowane jako błąd.
 *
 * @param value Aktualizacja w postaci protokołu.
 * @param limit Łączny limit aktualizacji, reguł i katalogów.
 * @returns Wynik pomyślny z aktualizacją albo wynik błędu z opisem.
 */
function parseWireUpdate(value: unknown, limit: number = DEFAULT_MAX_UPDATE_ITEMS): Result<PermissionUpdate, UpdateError> {
  if (!isRecord(value)) return fail("invalid", "permission update must be an object");
  if (!(wireItemCount(value) <= limit)) return tooMany(limit);
  const type = value["type"];
  const destination = wireDestination(value["destination"]);
  if (destination === undefined) {
    return fail("invalid", `permission update has an unknown or read-only destination ${describe(value["destination"])}`);
  }
  if (type === "addRules" || type === "replaceRules" || type === "removeRules") {
    return parseRuleUpdate(type, value, destination);
  }
  if (type === "addDirectories" || type === "removeDirectories") return parseDirectoryUpdate(type, value, destination);
  if (type !== "setMode") return fail("invalid", `unknown permission update type ${describe(type)}`);
  const mode = checkMode(value["mode"]);
  return mode.ok ? ok({ type, mode: mode.value, destination }) : mode;
}

/**
 * Odwzorowuje listę aktualizacji w postaci protokołu na model wewnętrzny. Jedna błędna pozycja
 * odrzuca całą listę.
 *
 * @param value Lista aktualizacji w postaci protokołu.
 * @param limit Łączny limit aktualizacji, reguł i katalogów.
 * @returns Wynik pomyślny z listą aktualizacji albo wynik błędu z opisem.
 */
function parseWireUpdates(value: unknown, limit: number = DEFAULT_MAX_UPDATE_ITEMS): Result<PermissionUpdate[], UpdateError> {
  if (!Array.isArray(value)) return fail("invalid", "permission updates must be a list");
  let total = 0;
  for (const entry of value) total += wireItemCount(entry);
  if (!(total <= limit)) return tooMany(limit);
  const updates: PermissionUpdate[] = [];
  for (const entry of value) {
    const parsed = parseWireUpdate(entry, limit);
    if (!parsed.ok) return parsed;
    updates.push(parsed.value);
  }
  return ok(updates);
}

function formatWireRule(rule: RuleValue): Record<string, unknown> {
  return rule.content === undefined ? { toolName: rule.tool } : { toolName: rule.tool, ruleContent: rule.content };
}

/**
 * Zapisuje aktualizację w postaci protokołu, stanowiącej operację odwrotną do rozbioru.
 *
 * @param update Aktualizacja w modelu wewnętrznym.
 * @returns Aktualizacja w postaci protokołu.
 */
function formatWireUpdate(update: PermissionUpdate): Record<string, unknown> {
  const destination = WIRE_NAMES[update.destination];
  if (update.type === "setMode") return { type: update.type, mode: update.mode, destination };
  if (update.type === "addDirectories" || update.type === "removeDirectories") {
    return { type: update.type, directories: [...update.directories], destination };
  }
  return { type: update.type, rules: update.rules.map(formatWireRule), behavior: update.behavior, destination };
}

/** Gwiazdka w nazwie reguły zezwolenia jest dozwolona tylko po dosłownym przedrostku serwera MCP. */
function wildcardAllowed(tool: string): boolean {
  const star = tool.indexOf("*");
  if (star === -1) return true;
  const head = tool.slice(0, star);
  return head.startsWith(MCP_TOOL_PREFIX) && head.slice(MCP_TOOL_PREFIX.length).indexOf(MCP_SEPARATOR) > 0;
}

/** Zwraca regułę w postaci, w jakiej wróci z zapisu tekstowego; `allowAdded` odrzuca regułę, którą zapis by poszerzył. */
function normalizeRule(value: unknown, allowAdded: boolean): RuleValue | undefined {
  if (!isRecord(value)) return undefined;
  const tool = value["tool"];
  const content = value["content"];
  if (typeof tool !== "string" || !TOOL_NAME.test(tool)) return undefined;
  if (allowAdded && !wildcardAllowed(tool)) return undefined;
  if (content === undefined) return { tool };
  if (content === "*") return allowAdded ? undefined : { tool };
  if (typeof content !== "string" || content.trim().length === 0) return undefined;
  return tool.startsWith(MCP_TOOL_PREFIX) ? undefined : { tool, content };
}

function validateRules(update: RuleUpdate, constraints: UpdateConstraints): Result<PermissionUpdate, UpdateError> {
  const { type, behavior, destination } = update;
  if (!isRuleEffect(behavior)) return fail("invalid", `${type} has an unknown behavior ${describe(behavior)}`, update);
  const allowAdded = behavior === "allow" && type !== "removeRules";
  if (constraints.origin === "hook" && behavior !== "allow" && type !== "addRules") {
    return fail("not-permitted", `a hook cannot remove or replace ${behavior} rules`, update);
  }
  if (allowAdded && constraints.managedRulesOnly) {
    const message = `allowManagedPermissionRulesOnly is set: ${constraints.origin} cannot add allow rules`;
    return fail("managed-only", message, update);
  }
  const list: unknown = update.rules;
  if (!Array.isArray(list)) return fail("invalid", `${type} needs a list of rules`, update);
  if (list.length === 0 && type !== "replaceRules") return fail("invalid", `${type} needs at least one rule`, update);
  const rules: RuleValue[] = [];
  for (const entry of list) {
    const rule = normalizeRule(entry, allowAdded);
    if (rule === undefined) return fail("invalid", `${type} (${behavior}) carries a rule that is not valid`, update);
    rules.push(rule);
  }
  return ok({ type, rules, behavior, destination });
}

function validateMode(update: ModeUpdate, constraints: UpdateConstraints): Result<PermissionUpdate, UpdateError> {
  const mode = checkMode(update.mode);
  if (!mode.ok) return fail(mode.error.code, mode.error.message, update);
  const availability = modeAvailability(mode.value, constraints.modes);
  if (!availability.available) {
    const message = `${constraints.origin} cannot set mode ${mode.value}: ${availability.reason}`;
    return fail("mode-unavailable", message, update);
  }
  return ok({ type: "setMode", mode: mode.value, destination: update.destination });
}

function isDirectoryName(value: unknown): boolean {
  return typeof value === "string" && value.trim().length > 0 && !value.includes("\0");
}

function isFileSystemRoot(value: unknown): boolean {
  return posix.normalize(String(value).trim()) === posix.sep;
}

/** Hook nie dodaje korzenia systemu plików, bo zniosłoby to zakres katalogów w całości. */
function validateDirectories(update: DirectoryUpdate, constraints: UpdateConstraints): Result<PermissionUpdate, UpdateError> {
  const { type, destination } = update;
  const list: unknown = update.directories;
  if (!Array.isArray(list) || list.length === 0) return fail("invalid", `${type} needs at least one directory`, update);
  if (!list.every(isDirectoryName)) return fail("invalid", `${type} carries an empty or malformed directory`, update);
  if (constraints.origin === "hook" && type === "addDirectories" && list.some(isFileSystemRoot)) {
    return fail("not-permitted", "a hook cannot add the file system root as a working directory", update);
  }
  return ok({ type, directories: list.map(String), destination });
}

/**
 * Waliduje aktualizację względem ograniczeń polityki i zwraca jej postać znormalizowaną. Hook nie
 * usuwa ani nie zastępuje reguł odmowy i pytania.
 *
 * @param update Aktualizacja poddawana walidacji.
 * @param constraints Ograniczenia polityki obejmujące pochodzenie oraz dopuszczone tryby.
 * @returns Wynik pomyślny ze znormalizowaną aktualizacją albo wynik błędu z opisem.
 */
function validateUpdate(update: PermissionUpdate, constraints: UpdateConstraints): Result<PermissionUpdate, UpdateError> {
  if (!isRecord(update)) return fail("invalid", "permission update must be an object");
  if (!isDestination(update.destination)) {
    return fail("read-only", `${constraints.origin} update targets a destination that cannot be written`, update);
  }
  switch (update.type) {
    case "addRules":
    case "replaceRules":
    case "removeRules":
      return validateRules(update, constraints);
    case "setMode":
      return validateMode(update, constraints);
    case "addDirectories":
    case "removeDirectories":
      return validateDirectories(update, constraints);
    default:
      return fail("invalid", "unknown permission update type", update);
  }
}

function isRestrictive(update: PermissionUpdate): boolean {
  if (!isRecord(update)) return false;
  if (update.type === "addRules") return update.behavior === "deny" || update.behavior === "ask";
  if (update.type === "removeRules") return update.behavior === "allow";
  return update.type === "removeDirectories";
}

/**
 * Pozostawia wyłącznie aktualizacje zacieśniające uprawnienia.
 *
 * @param updates Lista aktualizacji.
 * @returns Lista aktualizacji zacieśniających uprawnienia.
 */
function restrictiveOnly(updates: readonly PermissionUpdate[]): PermissionUpdate[] {
  return updates.filter(isRestrictive);
}

function storeFailure(result: Result<void, RuleStoreError>): Failure | undefined {
  return result.ok ? undefined : { code: "store-failed", message: `${result.error.code}: ${result.error.message}` };
}

/** Tryb sesji zmienia się dopiero po udanym utrwaleniu. */
function applyMode(update: ModeUpdate, targets: UpdateTargets): Failure | undefined {
  if (update.destination !== "session") {
    const saved = storeFailure(targets.persistence.saveDefaultMode(update.destination, update.mode));
    if (saved !== undefined) return saved;
  }
  targets.setMode(update.mode);
  return undefined;
}

function applyDirectories(update: DirectoryUpdate, targets: UpdateTargets): Failure | undefined {
  const adding = update.type === "addDirectories";
  for (const directory of update.directories) {
    const result = adding
      ? targets.directories.add(directory, update.destination)
      : targets.directories.remove(directory, update.destination);
    if (!result.ok) return { code: "directory-failed", message: `${result.error.code}: ${result.error.message}` };
  }
  if (update.destination === "session") return undefined;
  const change = adding ? "add" : "remove";
  return storeFailure(targets.persistence.saveDirectories(update.destination, update.directories, change));
}

function applyOne(update: PermissionUpdate, targets: UpdateTargets): Failure | undefined {
  switch (update.type) {
    case "addRules":
      return storeFailure(targets.rules.add(update.destination, update.behavior, update.rules));
    case "replaceRules":
      return storeFailure(targets.rules.replace(update.destination, update.behavior, update.rules));
    case "removeRules":
      return storeFailure(targets.rules.remove(update.destination, update.behavior, update.rules));
    case "setMode":
      return applyMode(update, targets);
    case "addDirectories":
    case "removeDirectories":
      return applyDirectories(update, targets);
  }
}

/**
 * Stosuje listę aktualizacji na wskazanych celach. Błąd walidacji odrzuca całość bez zmian, a błąd
 * zastosowania zostawia pozycje wcześniejsze i wskazuje pozycję, która zawiodła.
 *
 * @param updates Lista aktualizacji do zastosowania.
 * @param targets Cele zastosowania obejmujące magazyn reguł, katalogi, utrwalanie oraz zmianę trybu.
 * @param constraints Ograniczenia polityki.
 * @returns Wynik pomyślny z zastosowanymi aktualizacjami i opcjonalnym trybem albo wynik błędu.
 */
function applyUpdates(
  updates: readonly PermissionUpdate[],
  targets: UpdateTargets,
  constraints: UpdateConstraints,
): Result<AppliedUpdates, UpdateError> {
  if (!Array.isArray(updates)) return fail("invalid", "permission updates must be a list");
  const checked: PermissionUpdate[] = [];
  for (const update of updates) {
    const result = validateUpdate(update, constraints);
    if (!result.ok) return result;
    checked.push(result.value);
  }
  let mode: ExternalPermissionMode | undefined;
  for (const [index, update] of checked.entries()) {
    const failure = applyOne(update, targets);
    if (failure !== undefined) {
      const position = `update ${index + 1} of ${checked.length} failed`;
      return fail(failure.code, `${position}: ${failure.message}`, update);
    }
    if (update.type === "setMode") mode = update.mode;
  }
  return ok(mode === undefined ? { applied: checked } : { applied: checked, mode });
}

export {
  DEFAULT_MAX_UPDATE_ITEMS,
  parseWireUpdate,
  parseWireUpdates,
  formatWireUpdate,
  validateUpdate,
  restrictiveOnly,
  applyUpdates,
};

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
