// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: overrides (sektor umiejętności Danaco Code).
// Odpowiedzialność: moduł wyłącza i ogranicza umiejętności zgodnie z
//   ustawieniami. Mapa trybów przypisuje nazwie umiejętności tryb pracy, a lista
//   umiejętności wyłączonych wymusza tryb wyłączenia. Tryb wraz z polami
//   nagłówka wyznacza, kto może uruchomić umiejętność.
// Zależności: moduł nie korzysta z zależności zewnętrznych.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

/** Tryb umiejętności: w pełni dostępna, tylko wymieniona, tylko dla użytkownika albo wyłączona. */
type SkillOverrideMode = "on" | "name-only" | "user-invocable-only" | "off";

/** Mapa przypisująca nazwie umiejętności jej tryb pracy. */
type SkillOverrides = Map<string, SkillOverrideMode>;

/**
 * Pola nagłówka wpływające na wywołanie umiejętności. Pole `userInvocable`
 * dopuszcza wywołanie przez użytkownika, a `disableModelInvocation` blokuje
 * wywołanie przez model; brak pola oznacza zachowanie domyślne.
 */
interface SkillInvocationFlags {
  userInvocable?: boolean;
  disableModelInvocation?: boolean;
}

/**
 * Rozstrzygnięcie sposobu wywołania umiejętności. Pole `override` zawiera
 * zastosowany tryb, `enabled` dostępność umiejętności, `listed` obecność w
 * wykazie dla modelu, `modelInvocable` możliwość wywołania przez model, a
 * `userInvocable` możliwość wywołania przez użytkownika.
 */
interface SkillInvocation {
  override: SkillOverrideMode;
  enabled: boolean;
  listed: boolean;
  modelInvocable: boolean;
  userInvocable: boolean;
}

/** Pełny zbiór dopuszczalnych trybów umiejętności. */
const OVERRIDE_MODES: readonly SkillOverrideMode[] = ["on", "name-only", "user-invocable-only", "off"];

/**
 * Sprawdza, czy łańcuch znaków jest dopuszczalnym trybem umiejętności.
 *
 * @param value Łańcuch znaków do rozpoznania.
 * @returns Rozpoznany tryb albo wartość nieokreślona, gdy łańcuch nie jest
 *   dopuszczalnym trybem.
 */
function normalizeMode(value: string): SkillOverrideMode | undefined {
  return (OVERRIDE_MODES as readonly string[]).includes(value) ? (value as SkillOverrideMode) : undefined;
}

/**
 * Buduje mapę trybów umiejętności z ustawień. Wpisy o nierozpoznanym trybie
 * zostają pominięte, a lista umiejętności wyłączonych wymusza tryb wyłączenia
 * niezależnie od trybu wskazanego w ustawieniach.
 *
 * @param settings Mapa nazw umiejętności na tryby z ustawień albo wartość
 *   nieokreślona.
 * @param disabled Lista nazw umiejętności wyłączonych bezwarunkowo.
 * @returns Mapa trybów umiejętności.
 */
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

/**
 * Zwraca tryb umiejętności o danej nazwie. Brak wpisu w mapie trybów oznacza
 * tryb w pełni dostępny.
 *
 * @param name Nazwa umiejętności.
 * @param overrides Mapa trybów umiejętności albo wartość nieokreślona.
 * @returns Tryb przypisany umiejętności.
 */
function overrideFor(name: string, overrides: SkillOverrides | undefined): SkillOverrideMode {
  return overrides?.get(name) ?? "on";
}

/**
 * Łączy tryb z ustawień z polami nagłówka w rozstrzygnięcie sposobu wywołania.
 * Pola `disable-model-invocation` oraz `user-invocable` przy braku wartości
 * dopuszczają odpowiednio wywołanie przez model i przez użytkownika, a tryb z
 * ustawień zawęża te uprawnienia.
 *
 * @param skill Pola nagłówka wpływające na wywołanie umiejętności.
 * @param override Tryb umiejętności z ustawień.
 * @returns Rozstrzygnięcie sposobu wywołania umiejętności.
 */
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

/**
 * Buduje komunikat o umiejętności wyłączonej w ustawieniach.
 *
 * @param name Nazwa umiejętności.
 * @returns Komunikat informujący o wyłączeniu umiejętności.
 */
function disabledSkillMessage(name: string): string {
  return `Skill "${name}" is disabled via skillOverrides. Remove the override from your settings to run it.`;
}

/**
 * Buduje komunikat o umiejętności, której model nie może wywołać.
 *
 * @param name Nazwa umiejętności.
 * @returns Komunikat informujący, że umiejętność może wywołać wyłącznie
 *   użytkownik.
 */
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

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
