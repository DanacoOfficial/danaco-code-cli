// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Wyłączanie i ograniczanie umiejętności w ustawieniach. Mapa skillOverrides przypisuje nazwie tryb, a
// skrót DANACO_SKILLS_DISABLED wymusza tryb off. Tryb wraz z polami nagłówka wyznacza, kto uruchomi umiejętność.

type SkillOverrideMode = "on" | "name-only" | "user-invocable-only" | "off";
type SkillOverrides = Map<string, SkillOverrideMode>;

interface SkillInvocationFlags {
  userInvocable?: boolean;
  disableModelInvocation?: boolean;
}

interface SkillInvocation {
  override: SkillOverrideMode;
  enabled: boolean;
  listed: boolean;
  modelInvocable: boolean;
  userInvocable: boolean;
}

const OVERRIDE_MODES: readonly SkillOverrideMode[] = ["on", "name-only", "user-invocable-only", "off"];

function normalizeMode(value: string): SkillOverrideMode | undefined {
  return (OVERRIDE_MODES as readonly string[]).includes(value) ? (value as SkillOverrideMode) : undefined;
}

/** Buduje mapę trybów z ustawień; skrót wyłączeń wymusza off nawet przy innym trybie z ustawień. */
function resolveOverrides(settings: Record<string, string> | undefined, disabled: readonly string[] = []): SkillOverrides {
  const map: SkillOverrides = new Map();
  for (const [name, mode] of Object.entries(settings ?? {})) {
    const normalized = normalizeMode(mode.trim());
    if (normalized !== undefined) map.set(name, normalized);
  }
  for (const name of disabled) {
    const trimmed = name.trim();
    if (trimmed !== "") map.set(trimmed, "off");
  }
  return map;
}

function overrideFor(name: string, overrides: SkillOverrides | undefined): SkillOverrideMode {
  return overrides?.get(name) ?? "on";
}

/** Łączy tryb z ustawień z polami nagłówka: disable-model-invocation i user-invocable domyślnie dopuszczają. */
function resolveInvocation(skill: SkillInvocationFlags, override: SkillOverrideMode): SkillInvocation {
  const authorUser = skill.userInvocable !== false;
  const authorModel = skill.disableModelInvocation !== true;
  switch (override) {
    case "off":
      return { override, enabled: false, listed: false, modelInvocable: false, userInvocable: false };
    case "name-only":
      return { override, enabled: true, listed: true, modelInvocable: false, userInvocable: authorUser };
    case "user-invocable-only":
      return { override, enabled: true, listed: false, modelInvocable: false, userInvocable: true };
    case "on":
      return { override, enabled: true, listed: authorModel, modelInvocable: authorModel, userInvocable: authorUser };
  }
}

function disabledSkillMessage(name: string): string {
  return `Skill "${name}" is disabled via skillOverrides. Remove the override from your settings to run it.`;
}

function modelInvocationBlockedMessage(name: string): string {
  return `Skill "${name}" can only be invoked by the user via /${name}, not by the model.`;
}

export {
  OVERRIDE_MODES,
  normalizeMode,
  resolveOverrides,
  overrideFor,
  resolveInvocation,
  disabledSkillMessage,
  modelInvocationBlockedMessage,
};
export type { SkillOverrideMode, SkillOverrides, SkillInvocation, SkillInvocationFlags };
