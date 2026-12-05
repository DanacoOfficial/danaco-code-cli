// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/tools/bindings/index.ts
// Responsibility:   Moduł index.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

/**
 * Moduł: tools/bindings — kontrakt i złożenie połączeń narzędzi natywnych.
 *
 * Odpowiedzialność: moduł definiuje kontrakt połączeń narzędzi natywnych z modułami Code CLI oraz
 * składa połączenia w jeden zestaw interfejsów i opcji, zgłaszając błąd, gdy ten sam interfejs lub
 * ta sama opcja ma więcej niż jedno źródło.
 *
 * Zależności: moduł korzysta z konfiguracji i widoków Code CLI, z opcji narzędzi natywnych oraz z
 * modułów poszczególnych połączeń.
 *
 * Autor: Danaco Official — Danaco Agent.
 * Wersja: 1.1.0.
 * Licencja: oprogramowanie własnościowe Danaco; wszelkie prawa zastrzeżone.
 */

import type { EnvSource } from "@danaco-code-cli/config/index.ts";
import type { ViewModel } from "../../view/index.ts";
import type { NativeOptions } from "../native/index.ts";
import type { ToolContext } from "../tool.ts";
import { agentsBinding } from "./agents.ts";
import { catalogBinding } from "./catalog.ts";
import { loopBinding } from "./loop.ts";
import { operatorBinding } from "./operator.ts";
import { permissionsBinding } from "./permissions.ts";
import { targetBinding } from "./target.ts";
import { viewBinding } from "./view.ts";

/**
 * Kontekst przekazywany połączeniom: konfiguracja środowiska, katalog roboczy, identyfikator i katalog
 * sesji, funkcja uprawnień narzędzia oraz funkcja emisji widoków.
 */
interface BindingContext {
  env: EnvSource;
  cwd: string;
  session: { dir: string; id: string };
  permission: ToolContext["permission"];
  emit(view: ViewModel): void;
}

/**
 * Opcje narzędzi natywnych, które mogą być dostarczone przez połączenie; pola wyznaczane
 * przez host są pomijane.
 */
type BindingOptions = Partial<Omit<NativeOptions, "env" | "cwd" | "channel" | "services" | "origin">>;

/**
 * Połączenie narzędzi natywnych z modułem Code CLI: nazwa oraz opcjonalne funkcje dostarczające
 * interfejsy i opcje.
 */
interface NativeBinding {
  name: string;
  services?(context: BindingContext): Record<string, unknown>;
  options?(context: BindingContext): BindingOptions;
}

/**
 * Wynik złożenia połączeń: wspólny zbiór interfejsów oraz wspólny zbiór opcji.
 */
interface ComposedBindings {
  services: Record<string, unknown>;
  options: BindingOptions;
}

/**
 * Uporządkowany wykaz wszystkich połączeń narzędzi natywnych z modułami Code CLI.
 */
const BINDINGS: readonly NativeBinding[] = [loopBinding, catalogBinding, permissionsBinding, operatorBinding, agentsBinding, viewBinding, targetBinding];

function claim(providers: Map<string, string>, kind: string, key: string, binding: string): void {
  const previous = providers.get(kind + ":" + key);
  if (previous !== undefined) throw new Error("native binding conflict: " + kind + " '" + key + "' is provided by both " + previous + " and " + binding);
  providers.set(kind + ":" + key, binding);
}

/** Każdy interfejs i każda opcja ma jedno źródło; powtórzenie między połączeniami jest błędem złożenia. */
function composeBindings(context: BindingContext, bindings: readonly NativeBinding[] = BINDINGS): ComposedBindings {
  const providers = new Map<string, string>();
  const services: Record<string, unknown> = {};
  const options: Record<string, unknown> = {};
  for (const binding of bindings) {
    for (const [key, value] of Object.entries(binding.services?.(context) ?? {})) {
      claim(providers, "service", key, binding.name);
      services[key] = value;
    }
    for (const [key, value] of Object.entries(binding.options?.(context) ?? {})) {
      claim(providers, "option", key, binding.name);
      options[key] = value;
    }
  }
  return { services, options: options as BindingOptions };
}

export { BINDINGS, composeBindings };
export type { BindingContext, BindingOptions, ComposedBindings, NativeBinding };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
