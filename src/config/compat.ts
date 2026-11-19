// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Zgodność ze zmiennymi powłoki, która uruchamia silnik jako proces agenta. Pod nazwami pierwowzoru
// przekazuje adres API, poświadczenia i nadpisania podagenta; silnik czyta je jako własne zmienne
// DANACO_*. Zmienna DANACO_* ustawiona wprost ma pierwszeństwo przed nazwą pierwowzoru.

import type { EnvSource } from "./env.ts";

// Klucz to zmienna silnika; lista to nazwy pierwowzoru uzupełniające ją (pierwsza obecna wygrywa).
const COMPAT: Record<string, readonly string[]> = {
  DANACO_AUTH_API_URL: ["ANTHROPIC_BASE_URL"],
  DANACO_AUTH_API_KEY: ["ANTHROPIC_API_KEY"],
  DANACO_AUTH_TOKEN: [
    "ANTHROPIC_AUTH_TOKEN",
    "CLAUDE_CODE_OAUTH_TOKEN",
    "CLAUDE_CODE_SESSIONS_OAUTH_TOKEN",
    "DANACO_CODE_OAUTH_TOKEN",
    "DANACO_CODE_SESSIONS_OAUTH_TOKEN",
  ],
  DANACO_ACCOUNT_CONFIG_DIR: ["CLAUDE_CONFIG_DIR"],
  DANACO_ENGINE_TMPDIR: ["CLAUDE_CODE_TMPDIR"],
  // Nadpisania podagenta z pierwowzoru: model i limit równoległych podagentów.
  DANACO_AGENT_DEFAULT_MODEL: ["CLAUDE_CODE_SUBAGENT_MODEL"],
  DANACO_AGENTS_MAX_RUNNING: ["CLAUDE_CODE_MAX_CONCURRENT_SUBAGENTS"],
};

/** Zwraca pierwszą niepustą wartość spośród podanych nazw w środowisku. */
function firstPresent(env: EnvSource, names: readonly string[]): string | undefined {
  for (const name of names) {
    const value = env[name];
    if (value !== undefined && value !== "") return value;
  }
  return undefined;
}

// Uzupełnia każdą pustą zmienną silnika wartością ze zmiennej pierwowzoru; zmienna DANACO_* już
// ustawiona pozostaje nietknięta, więc konfiguracja Danaco ma pierwszeństwo.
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
