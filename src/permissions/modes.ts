// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Tryby uprawnień: lista, alias zapisu, ranking zawężania, dostępność według polityki oraz skutek
// żądania, które wymagałoby pytania operatora.

/** Tryb `bubble` jest wewnętrzny i dotyczy podagentów. */
type PermissionMode = "default" | "plan" | "acceptEdits" | "dontAsk" | "auto" | "bypassPermissions" | "bubble";

type ExternalPermissionMode = Exclude<PermissionMode, "bubble">;

const EXTERNAL_PERMISSION_MODES: readonly ExternalPermissionMode[] = [
  "default",
  "plan",
  "acceptEdits",
  "dontAsk",
  "auto",
  "bypassPermissions",
];

const PERMISSION_MODES: readonly PermissionMode[] = [...EXTERNAL_PERMISSION_MODES, "bubble"];

const MODE_ALIASES: Readonly<Record<string, ExternalPermissionMode>> = { manual: "default" };

/** Tryb zadeklarowany zastępuje nadrzędny tylko przy randze nie wyższej. */
const MODE_RANK: Readonly<Record<PermissionMode, number>> = {
  plan: 0,
  bubble: 1,
  default: 1,
  dontAsk: 1,
  acceptEdits: 2,
  auto: 3,
  bypassPermissions: 4,
};

interface ModeConstraints {
  bypassDisabled: boolean;
  bypassAvailable: boolean;
  forRemoteExecution: boolean;
  autoDisabled: boolean;
  classifierEnabled: boolean;
}

type ModeAvailability = { available: true } | { available: false; reason: string };

type AskResolution = "ask" | "deny" | "allow" | "classify" | "forward";

function isPermissionMode(value: string): value is PermissionMode {
  return (PERMISSION_MODES as readonly string[]).includes(value);
}

function isExternalPermissionMode(value: string): value is ExternalPermissionMode {
  return (EXTERNAL_PERMISSION_MODES as readonly string[]).includes(value);
}

function resolveModeAlias(value: string): string {
  return Object.hasOwn(MODE_ALIASES, value) ? (MODE_ALIASES[value] ?? value) : value;
}

function parseExternalMode(value: string): ExternalPermissionMode | undefined {
  const resolved = resolveModeAlias(value.trim());
  return isExternalPermissionMode(resolved) ? resolved : undefined;
}

/** Tryb wewnętrzny nie jest przyjmowany z łańcucha. */
function toPermissionMode(value: string, fallback: PermissionMode = "default"): PermissionMode {
  return parseExternalMode(value) ?? fallback;
}

function modeRank(mode: PermissionMode): number {
  return MODE_RANK[mode];
}

/** Zwraca tryb zadeklarowany tylko wtedy, gdy nie poszerza trybu nadrzędnego; pod dontAsk każdy inny tryb pytałby zamiast odmawiać. */
function narrowMode(declared: PermissionMode | undefined, parent: PermissionMode): PermissionMode | undefined {
  if (declared === undefined) return undefined;
  if (parent === "auto" && declared === "acceptEdits") return undefined;
  if (parent === "dontAsk" && declared !== "dontAsk") return undefined;
  return MODE_RANK[declared] <= MODE_RANK[parent] ? declared : undefined;
}

function unavailable(reason: string): ModeAvailability {
  return { available: false, reason };
}

function modeAvailability(mode: PermissionMode, constraints: ModeConstraints): ModeAvailability {
  if (mode === "bypassPermissions") {
    if (constraints.bypassDisabled) return unavailable("bypassPermissions is disabled by the disableBypassPermissionsMode setting");
    if (!constraints.bypassAvailable) return unavailable("bypassPermissions is not enabled for this session");
    if (constraints.forRemoteExecution) return unavailable("bypassPermissions is not available for remote execution");
  }
  if (mode === "auto") {
    if (constraints.autoDisabled) return unavailable("auto mode is disabled by the disableAutoMode setting");
    if (!constraints.classifierEnabled) return unavailable("auto mode needs the safety classifier, which is not enabled");
  }
  return { available: true };
}

/** Tryb niedostępny jest zastępowany trybem default. */
function effectiveMode(mode: PermissionMode, constraints: ModeConstraints): PermissionMode {
  return modeAvailability(mode, constraints).available ? mode : "default";
}

function bypassActive(mode: PermissionMode, isBypassAvailable: boolean, forRemoteExecution: boolean): boolean {
  return mode === "bypassPermissions" && isBypassAvailable && !forRemoteExecution;
}

function isPlanMode(mode: PermissionMode): boolean {
  return mode === "plan";
}

function isAutoMode(mode: PermissionMode): boolean {
  return mode === "auto";
}

function isBubbleMode(mode: PermissionMode): boolean {
  return mode === "bubble";
}

function autoAcceptsEdits(mode: PermissionMode): boolean {
  return mode === "acceptEdits";
}

/** Tryb dontAsk odmawia zamiast pytać, a bypass zezwala. */
function skipsConfirmation(mode: PermissionMode): boolean {
  return mode === "dontAsk" || mode === "bypassPermissions";
}

/** Skutek żądania wymagającego pytania; `bypassUsable` to wynik bypassActive. */
function resolveAsk(mode: PermissionMode, bypassUsable: boolean): AskResolution {
  if (mode === "auto") return "classify";
  if (mode === "dontAsk") return "deny";
  if (mode === "bubble") return "forward";
  if (mode === "bypassPermissions" && bypassUsable) return "allow";
  return "ask";
}

export {
  PERMISSION_MODES,
  EXTERNAL_PERMISSION_MODES,
  MODE_RANK,
  isPermissionMode,
  isExternalPermissionMode,
  resolveModeAlias,
  parseExternalMode,
  toPermissionMode,
  modeRank,
  narrowMode,
  modeAvailability,
  effectiveMode,
  bypassActive,
  isPlanMode,
  isAutoMode,
  isBubbleMode,
  autoAcceptsEdits,
  skipsConfirmation,
  resolveAsk,
};
export type { PermissionMode, ExternalPermissionMode, ModeConstraints, ModeAvailability, AskResolution };
