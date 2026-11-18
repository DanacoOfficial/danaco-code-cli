// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Zgodność ze zmiennymi środowiska, które ustawia powłoka uruchamiająca silnik jako proces agenta.
// Powłoka przekazuje adres interfejsu API i poświadczenia pod nazwami pierwowzoru; silnik odczytuje
// je jako własne zmienne DANACO_*, aby działał bez modyfikacji powłoki. Mapowanie dotyczy wyłącznie
// adresowania API i uwierzytelniania; zmienna DANACO_* ustawiona wprost ma pierwszeństwo.

import type { EnvSource } from "./env.ts";

// Nazwa po lewej to zmienna silnika; po prawej nazwy, z których silnik ją uzupełnia, gdy jest pusta.
// Kolejność nazw źródłowych wyznacza pierwszeństwo: pierwsza obecna wartość wygrywa.
const COMPAT: Record<string, readonly string[]> = {
  DANACO_AUTH_API_URL: ["ANTHROPIC_BASE_URL"],
  DANACO_AUTH_API_KEY: ["ANTHROPIC_API_KEY"],
  DANACO_AUTH_TOKEN: ["ANTHROPIC_AUTH_TOKEN", "CLAUDE_CODE_OAUTH_TOKEN", "CLAUDE_CODE_SESSIONS_OAUTH_TOKEN"],
  DANACO_ACCOUNT_CONFIG_DIR: ["CLAUDE_CONFIG_DIR"],
  DANACO_ENGINE_TMPDIR: ["CLAUDE_CODE_TMPDIR"],
};

/** Zwraca pierwszą niepustą wartość spośród podanych nazw w środowisku. */
function firstPresent(env: EnvSource, names: readonly string[]): string | undefined {
  for (const name of names) {
    const value = env[name];
    if (value !== undefined && value !== "") return value;
  }
  return undefined;
}

/**
 * Składa środowisko uzupełnione o zgodność: dla każdej zmiennej silnika, która nie ma wartości,
 * bierze wartość ze zmiennej pierwowzoru. Zmienna DANACO_* już ustawiona pozostaje nietknięta, więc
 * konfiguracja Danaco zawsze ma pierwszeństwo przed nazwami pierwowzoru.
 */
function withLegacyEnv(env: EnvSource): EnvSource {
  const merged: EnvSource = { ...env };
  for (const [target, sources] of Object.entries(COMPAT)) {
    const current = merged[target];
    if (current !== undefined && current !== "") continue;
    const legacy = firstPresent(env, sources);
    if (legacy !== undefined) merged[target] = legacy;
  }
  return merged;
}

export { COMPAT, withLegacyEnv };
