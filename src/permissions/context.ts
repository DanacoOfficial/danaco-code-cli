// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Kontekst bramki uprawnień składany z grupy zmiennych PERMISSION i nadpisań wywołującego, z
// wartościami domyślnymi dla sektorów (np. narzędzi).

import { readGroup } from "../config/index.ts";
import type { EnvSource } from "../config/index.ts";
import { disabledClassifier } from "./classifier.ts";
import type { GateContext } from "./gate.ts";
import { PERMISSION } from "./keys.ts";
import { toPermissionMode } from "./modes.ts";

/** Domyślne narzędzia edycji automatycznie przyjmowane w trybie acceptEdits. */
const DEFAULT_EDIT_TOOLS: ReadonlySet<string> = new Set(["Write", "Edit", "MultiEdit", "NotebookEdit"]);

function gateContextFromConfig(env: EnvSource, overrides: Partial<GateContext> = {}): GateContext {
  const values = readGroup(PERMISSION, env);
  return {
    mode: overrides.mode ?? toPermissionMode(values.MODE_DEFAULT),
    isBypassAvailable: overrides.isBypassAvailable ?? values.BYPASS_AVAILABLE,
    forRemoteExecution: overrides.forRemoteExecution ?? false,
    rules: overrides.rules ?? [],
    alwaysAllow: overrides.alwaysAllow ?? values.ALWAYS_ALLOW,
    editTools: overrides.editTools ?? DEFAULT_EDIT_TOOLS,
    classifier: overrides.classifier ?? disabledClassifier,
  };
}

export { DEFAULT_EDIT_TOOLS, gateContextFromConfig };
