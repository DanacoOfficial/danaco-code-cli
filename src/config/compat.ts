// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł: config/compat.
// Odpowiedzialność: Zgodność ze zmiennymi powłoki, w której Code CLI działa jako proces agenta. Pod alternatywnymi
//   nazwami zgodności powłoka przekazuje adres API, poświadczenia i nadpisania podagenta; Code CLI
//   odczytuje je jako własne zmienne DANACO_*. Zmienna DANACO_* ustawiona wprost ma pierwszeństwo
//   przed nazwą zgodności.
// Zależności: moduły env.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.

import type { EnvSource } from "./env.ts";

// Klucz to docelowa zmienna Code CLI; lista to alternatywne nazwy zgodności uzupełniające ją
// (pierwsza obecna wygrywa).
/** Odwzorowanie zmiennych `DANACO_*` na zmienne starszych nazw uznawane jako źródło zastępcze. */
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
  // Nadpisania podagenta spod nazw zgodności: model i limit równoległych podagentów.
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

// Uzupełnia każdą pustą zmienną Code CLI wartością ze zmiennej zgodności; zmienna DANACO_* już
// ustawiona pozostaje nietknięta, więc konfiguracja Danaco ma pierwszeństwo.
/**
 * Zwraca kopię środowiska uzupełnioną o zmienne `DANACO_*` wyprowadzone ze zmiennych starszych
 * nazw.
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

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
