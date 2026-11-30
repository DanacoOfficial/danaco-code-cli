// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł: config/models.
// Odpowiedzialność: Katalog kodów modeli. Interfejs i dziennik posługują się krótkimi kodami o1, s1, h1, f1, a pełna
//   nazwa dostawcy pojawia się wyłącznie w żądaniu do API. Mapowanie jest konfigurowalne, więc nowy
//   model można dodać bez zmiany kodu.
// Zależności: moduły group, env.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.

import { defineGroup, readGroup } from "./group.ts";
import type { EnvSource } from "./env.ts";

// Każda zmienna wiąże jeden kod widoczny dla użytkownika z nazwą modelu po stronie dostawcy.
/** Grupa zmiennych wskazujących identyfikatory modeli dla poszczególnych klas modeli. */
const MODELS = defineGroup("MODELS", {
  OPUS: { kind: "string", fallback: "claude-opus-4-8" },
  SONNET: { kind: "string", fallback: "claude-sonnet-4-5" },
  HAIKU: { kind: "string", fallback: "claude-haiku-4-5" },
  FABLE: { kind: "string", fallback: "claude-fable-5-2" },
});

/** Jeden model w katalogu: krótki kod, nazwa widoczna dla użytkownika i nazwa po stronie dostawcy. */
interface ModelChoice {
  code: string;
  label: string;
  provider: string;
}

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
    provider: providers[key as keyof typeof providers],
  }));
}

/**
 * Zamienia kod lub nazwę dostawcy na nazwę modelu dla żądania API. Nazwa nienależąca do katalogu
 * jest zwracana bez zmiany, bo operator może wskazać model spoza listy.
 */
function resolveModel(codeOrProvider: string, env: EnvSource): string {
  const found = modelCatalog(env).find((choice) => choice.code === codeOrProvider || choice.provider === codeOrProvider);
  return found ? found.provider : codeOrProvider;
}

/** Zamienia nazwę modelu dostawcy na krótki kod dla interfejsu; nieznana nazwa zostaje bez zmiany. */
function modelCode(provider: string, env: EnvSource): string {
  return modelCatalog(env).find((choice) => choice.provider === provider)?.code ?? provider;
}

export { MODELS, modelCatalog, modelCode, resolveModel };
export type { ModelChoice };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
