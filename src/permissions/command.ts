// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Walidacja poleceń powłoki dla trybu acceptEdits i rozpoznanie poleceń tylko do odczytu dla trybu
// plan: rozbiór powłoki, lista poleceń z konfiguracji oraz kontrola argumentów i przekierowań.

import { readGroup } from "../config/index.ts";
import type { EnvSource } from "../config/index.ts";
import { PERMISSION } from "./keys.ts";
import { createCommandAnalyzer, shellLimitsFromConfig } from "./shell-parser.ts";
import { DEFAULT_BLOCKED_OPTIONS, assessCommand, lexicalScope } from "./shell-safety.ts";
import type { SafetyProfile } from "./shell-safety.ts";
import type { AcceptEditsOptions, PathScopeCheck } from "./types.ts";

const SEPARATORS = /\s*(?:&&|\|\||[;|]|\n)\s*/;

const SIMPLE_ARGUMENT = /^['"]?[\w./~@=:+-]+['"]?$/;

/** Opcje z grupy PERMISSION; bez funkcji zakresu działa kontrola leksykalna. */
function acceptEditsOptionsFromConfig(env: EnvSource, scope?: PathScopeCheck): AcceptEditsOptions {
  const values = readGroup(PERMISSION, env);
  const options: AcceptEditsOptions = {
    safeCommands: new Set(values.ACCEPT_EDITS_COMMANDS),
    writeCommands: new Set(values.ACCEPT_EDITS_WRITE_COMMANDS),
    safeRedirectTargets: new Set(values.SAFE_REDIRECT_TARGETS),
    blockedOptions: new Set(values.ACCEPT_EDITS_BLOCKED_OPTIONS),
    analyzer: createCommandAnalyzer(shellLimitsFromConfig(env)),
  };
  if (scope !== undefined) options.scope = scope;
  return options;
}

const DEFAULT_OPTIONS = acceptEditsOptionsFromConfig({});
const DEFAULT_ANALYZER = createCommandAnalyzer(shellLimitsFromConfig({}));
const BLOCKED_OPTIONS: ReadonlySet<string> = new Set(DEFAULT_BLOCKED_OPTIONS);
const EMPTY: ReadonlySet<string> = new Set();

const AUTO_EDIT_SAFE: ReadonlySet<string> = DEFAULT_OPTIONS.safeCommands ?? EMPTY;

function profileOf(options: AcceptEditsOptions, readOnly: boolean): SafetyProfile {
  return {
    safeCommands: options.safeCommands ?? AUTO_EDIT_SAFE,
    writeCommands: options.writeCommands ?? DEFAULT_OPTIONS.writeCommands ?? EMPTY,
    safeRedirectTargets: options.safeRedirectTargets ?? DEFAULT_OPTIONS.safeRedirectTargets ?? EMPTY,
    blockedOptions: options.blockedOptions ?? BLOCKED_OPTIONS,
    scope: options.scope ?? lexicalScope,
    readOnly,
  };
}

/** Błąd portu rozbioru albo zakresu oznacza brak zgody, nigdy zgodę. */
function isSafe(command: string, options: AcceptEditsOptions, readOnly: boolean): boolean {
  try {
    const analysis = (options.analyzer ?? DEFAULT_ANALYZER).analyze(command);
    return assessCommand(analysis, profileOf(options, readOnly)).safe;
  } catch {
    return false;
  }
}

/** Zwraca allow tylko dla polecenia rozebranego w całości i bezpiecznego w zakresie. */
function validateForAcceptEdits(command: string, options: AcceptEditsOptions = {}): "allow" | "passthrough" {
  return isSafe(command, options, false) ? "allow" : "passthrough";
}

/** Polecenie tylko do odczytu: bez poleceń zapisu i bez przekierowania zapisu poza cele bezpieczne. */
function isReadOnlyCommand(command: string, options: AcceptEditsOptions = {}): boolean {
  return isSafe(command, options, true);
}

function splitCommands(command: string): string[] {
  return command
    .split(SEPARATORS)
    .map((segment) => segment.trim())
    .filter((segment) => segment.length > 0);
}

function baseCommand(segment: string): string {
  const [head] = segment.split(/\s+/);
  return head ?? "";
}

function touchIsSimple(segment: string): boolean {
  const parts = segment.split(/\s+/).slice(1);
  return parts.every((part) => SIMPLE_ARGUMENT.test(part));
}

export {
  AUTO_EDIT_SAFE,
  splitCommands,
  baseCommand,
  touchIsSimple,
  validateForAcceptEdits,
  isReadOnlyCommand,
  acceptEditsOptionsFromConfig,
};
