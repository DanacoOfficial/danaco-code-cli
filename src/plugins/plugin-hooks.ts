// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł: rejestracja hooków pluginu w rejestrze hooków Code CLI.
// Odpowiedzialność: moduł parsuje deklaratywny opis hooków pluginu i rejestruje go w istniejącym
// rejestrze hooków rdzenia. Zdolności pluginu odwzorowują się na cele rdzenia: zdolność opisu
// narzędzia na site o tej nazwie, zdolność wywołania narzędzia na zdarzenie PreToolUse, a zdolność
// kontroli narzędzia na zdarzenie PermissionRequest. Handlery pluginu wykonują się przed rdzeniem, a
// samo działanie hooka realizuje wstrzykiwany runner.
// Zależności: moduł korzysta z konstruktorów wyników modułu shared, z rejestru hooków oraz z typów
// kontekstu, rozstrzygnięcia hooka, handlera i celu modułu hooks.

import { err, ok } from "../shared/index.ts";
import type { Result } from "../shared/index.ts";
import type { HookRegistry } from "../hooks/registry.ts";
import type { HookContext, HookDecision, HookHandler, HookTarget } from "../hooks/types.ts";

/**
 * Zdolności, które może deklarować hook pluginu: opis narzędzia, wywołanie narzędzia i kontrola narzędzia.
 */
const PLUGIN_HOOK_CAPABILITIES = ["tool.describe", "tool.call", "tool.check"] as const;
/**
 * Domyślny budżet czasu wykonania pojedynczego hooka pluginu, wyrażony w milisekundach.
 */
const DEFAULT_HOOK_BUDGET_MS = 5000;

/**
 * Zdolność hooka pluginu: jedna z wartości zbioru zdolności.
 */
type PluginHookCapability = (typeof PLUGIN_HOOK_CAPABILITIES)[number];

/** Deklaratywny opis jednego hooka pluginu po sparsowaniu pliku hooks. */
interface PluginHookSpec {
  capability: PluginHookCapability;
  name?: string;
  matcher?: string;
  command?: string;
  timeoutMs?: number;
}

/** Wynik parsowania pliku hooks: lista rozpoznanych opisów oraz lista pominiętych kluczy. */
interface ParsedHooks {
  specs: PluginHookSpec[];
  ignored: string[];
}

/** Runner wykonujący działanie hooka; integrator kieruje je przez bramkę uprawnień, test podaje mock. */
type PluginHookRunner = (
  spec: PluginHookSpec,
  payload: unknown,
  context: HookContext,
) => Promise<HookDecision | void> | HookDecision | void;

/** Zależności rejestracji hooków: runner wykonujący działanie oraz opcjonalny budżet czasu. */
interface PluginHooksDeps {
  runner: PluginHookRunner;
  budgetMs?: number;
}

/** Uchwyt zarejestrowanych hooków: operacja wyrejestrowania, lista celów oraz liczba hooków. */
interface RegisteredPluginHooks {
  dispose(): void;
  targets: HookTarget[];
  count: number;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isCapability(key: string): key is PluginHookCapability {
  return (PLUGIN_HOOK_CAPABILITIES as readonly string[]).includes(key);
}

/** Odwzorowuje zdolność pluginu na cel w rejestrze hooków rdzenia. */
function hookTargetFor(capability: PluginHookCapability): HookTarget {
  switch (capability) {
    case "tool.describe":
      return "tool.describe";
    case "tool.call":
      return "PreToolUse";
    case "tool.check":
      return "PermissionRequest";
  }
}

/** Dopasowuje nazwę narzędzia do wzorca: pusty lub `*` pasuje do wszystkiego, `/re/` to wyrażenie. */
function matchesTool(matcher: string, toolName: string | undefined): boolean {
  const trimmed = matcher.trim();
  if (trimmed === "" || trimmed === "*") return true;
  if (toolName === undefined) return false;
  if (trimmed.length >= 2 && trimmed.startsWith("/") && trimmed.endsWith("/")) {
    try {
      return new RegExp(trimmed.slice(1, -1)).test(toolName);
    } catch {
      return false;
    }
  }
  return trimmed
    .split(/[|,]/)
    .map((part) => part.trim())
    .filter((part) => part !== "")
    .includes(toolName);
}

function toolNameOf(payload: unknown): string | undefined {
  if (!isRecord(payload)) return undefined;
  for (const key of ["tool", "name", "toolName"]) {
    const value = payload[key];
    if (typeof value === "string") return value;
  }
  return undefined;
}

function optStr(value: unknown, label: string): Result<string | undefined, string> {
  if (value === undefined) return ok(undefined);
  if (typeof value !== "string") return err(`${label} must be a string`);
  return ok(value);
}

function coerceHookEntry(capability: PluginHookCapability, value: unknown, index: number): Result<PluginHookSpec, string> {
  if (!isRecord(value)) return err(`hook '${capability}' entry #${index} must be an object`);
  const spec: PluginHookSpec = { capability };
  for (const key of ["name", "matcher", "command"] as const) {
    const field = optStr(value[key], `hook '${capability}' field '${key}'`);
    if (!field.ok) return field;
    if (field.value !== undefined) spec[key] = field.value;
  }
  const timeout = value["timeout"] ?? value["timeoutMs"];
  if (timeout !== undefined) {
    if (typeof timeout !== "number" || !Number.isFinite(timeout) || timeout < 0)
      return err(`hook '${capability}' field 'timeout' must be a non-negative number`);
    spec.timeoutMs = timeout;
  }
  return ok(spec);
}

/** Parsuje plik hooks pluginu: obiekt kluczowany zdolnościami, każda wartość to tablica opisów. */
function parseHooksFile(raw: string): Result<ParsedHooks, string> {
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch (error) {
    return err(error instanceof Error ? error.message : "invalid JSON");
  }
  if (!isRecord(data)) return err("hooks file must be a JSON object");
  const specs: PluginHookSpec[] = [];
  const ignored: string[] = [];
  for (const [key, value] of Object.entries(data)) {
    if (!isCapability(key)) {
      ignored.push(key);
      continue;
    }
    if (!Array.isArray(value)) return err(`hook '${key}' must be an array`);
    for (let index = 0; index < value.length; index++) {
      const entry = coerceHookEntry(key, value[index], index);
      if (!entry.ok) return entry;
      specs.push(entry.value);
    }
  }
  return ok({ specs, ignored });
}

/** Rejestruje opisy hooków w `HookRegistry` i zwraca uchwyt do wyrejestrowania. */
function registerPluginHooks(
  registry: HookRegistry,
  pluginName: string,
  specs: readonly PluginHookSpec[],
  deps: PluginHooksDeps,
): RegisteredPluginHooks {
  const disposers: (() => void)[] = [];
  const targets: HookTarget[] = [];
  const budgetMs = deps.budgetMs ?? DEFAULT_HOOK_BUDGET_MS;
  for (const spec of specs) {
    const target = hookTargetFor(spec.capability);
    const handler: HookHandler = {
      name: `${pluginName}:${spec.name ?? spec.capability}`,
      budgetMs,
      run(payload, context) {
        if (spec.matcher !== undefined && !matchesTool(spec.matcher, toolNameOf(payload))) return undefined;
        return deps.runner(spec, payload, context);
      },
    };
    disposers.push(registry.register(target, handler));
    targets.push(target);
  }
  return {
    dispose() {
      for (const dispose of disposers) dispose();
    },
    targets,
    count: disposers.length,
  };
}

export {
  PLUGIN_HOOK_CAPABILITIES,
  DEFAULT_HOOK_BUDGET_MS,
  hookTargetFor,
  matchesTool,
  parseHooksFile,
  registerPluginHooks,
};
export type { PluginHookCapability, PluginHookSpec, ParsedHooks, PluginHookRunner, PluginHooksDeps, RegisteredPluginHooks };

// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe produktu Danaco Code udostępniane na warunkach licencji własnościowej;
// redystrybucja oraz modyfikacja bez pisemnej zgody podmiotu uprawnionego są zabronione.
// Wsparcie: support@danaco-group.pl.
// Koniec pliku.
