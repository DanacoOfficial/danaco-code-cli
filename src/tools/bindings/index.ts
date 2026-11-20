// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Kontrakt i złożenie połączeń narzędzi natywnych z modułami Code CLI.

import type { EnvSource } from "../../config/index.ts";
import type { ViewModel } from "../../view/index.ts";
import type { NativeOptions } from "../native/index.ts";
import type { ToolContext } from "../tool.ts";
import { agentsBinding } from "./agents.ts";
import { catalogBinding } from "./catalog.ts";
import { loopBinding } from "./loop.ts";
import { operatorBinding } from "./operator.ts";
import { permissionsBinding } from "./permissions.ts";
import { viewBinding } from "./view.ts";

interface BindingContext {
  env: EnvSource;
  cwd: string;
  session: { dir: string; id: string };
  permission: ToolContext["permission"];
  emit(view: ViewModel): void;
}

type BindingOptions = Partial<Omit<NativeOptions, "env" | "cwd" | "channel" | "services" | "origin">>;

interface NativeBinding {
  name: string;
  services?(context: BindingContext): Record<string, unknown>;
  options?(context: BindingContext): BindingOptions;
}

interface ComposedBindings {
  services: Record<string, unknown>;
  options: BindingOptions;
}

const BINDINGS: readonly NativeBinding[] = [loopBinding, catalogBinding, permissionsBinding, operatorBinding, agentsBinding, viewBinding];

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
