// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/config/src/models.ts
// Responsibility:   Katalog kodów modeli. Interfejs i dziennik posługują się krótkimi kodami o1, s1, h1, f1, a pełna nazwa dostawcy pojawia się wyłącznie w żądaniu do API. Mapowanie jest konfigurowalne, więc nowy model można dodać bez zmiany kodu.
// Dependencies:     moduły group, env.
// Author:           Danaco Official
// Version:          1.1.0
// License:          see the LICENSE file or https://www.danaco-group.pl

import { defineGroup, readGroup } from "./group.ts";
import type { EnvSource } from "./env.ts";

// Każda zmienna wiąże jeden kod widoczny dla użytkownika z aliasem modelu klienta (przedrostek `danaco-`); nazwę
// dostawcy wyznacza dopiero SDK przy połączeniu wprost.
/** To grupa zmiennych wskazujących identyfikatory modeli dla poszczególnych klas modeli. */
const MODELS = defineGroup("MODELS", {
  OPUS: { kind: "string", fallback: "danaco-opus-4-8" },
  SONNET: { kind: "string", fallback: "danaco-sonnet-4-5" },
  HAIKU: { kind: "string", fallback: "danaco-haiku-4-5" },
  FABLE: { kind: "string", fallback: "danaco-fable-5-2" },
});

/** To jeden model w katalogu: krótki kod, nazwa widoczna dla użytkownika i nazwa po stronie dostawcy. */
interface ModelChoice {
  code: string;
  label: string;
  provider: string;
}

/** Przedrostek aliasu modelu po stronie klienta i przedrostek nazwy dostawcy, który alias zastępuje w interfejsie. */
const CLIENT_PREFIX = "danaco-";
const UPSTREAM_PREFIX = "claude-";

const LABELS: Record<string, { code: string; label: string }> = {
  OPUS: { code: "o1", label: "Opus" },
  SONNET: { code: "s1", label: "Sonnet" },
  HAIKU: { code: "h1", label: "Haiku" },
  FABLE: { code: "f1", label: "Fable" },
};

/** Zwraca katalog modeli złożony z konfiguracji; kolejność odpowiada kolejności w interfejsie. */
function modelCatalog(env: EnvSource): ModelChoice[] {
  const providers = readGroup(MODELS, env);
  return Object.entries(LABELS).map(([key, meta]) => ({
    code: meta.code,
    label: meta.label,
    provider: clientAlias(providers[key as keyof typeof providers]),
  }));
}

/** Sprowadza nazwę modelu z przedrostkiem dostawcy do aliasu klienta; inne nazwy zostają bez zmiany. */
function clientAlias(name: string): string {
  return name.startsWith(UPSTREAM_PREFIX) ? CLIENT_PREFIX + name.slice(UPSTREAM_PREFIX.length) : name;
}

/**
 * Zamienia kod albo nazwę modelu na alias klienta dla żądania API. Nazwa z przedrostkiem dostawcy staje się aliasem
 * klienta; nazwa nienależąca do katalogu jest zwracana bez innej zmiany, bo operator może wskazać model spoza listy.
 */
function resolveModel(codeOrProvider: string, env: EnvSource): string {
  const name = clientAlias(codeOrProvider);
  const found = modelCatalog(env).find((choice) => choice.code === name || choice.provider === name);
  return found ? found.provider : name;
}

/** Zamienia nazwę modelu (alias klienta albo nazwę dostawcy) na krótki kod dla interfejsu; nieznana nazwa daje alias klienta. */
function modelCode(provider: string, env: EnvSource): string {
  const name = clientAlias(provider);
  return modelCatalog(env).find((choice) => choice.provider === name)?.code ?? name;
}

export { MODELS, modelCatalog, modelCode, resolveModel };
export type { ModelChoice };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
