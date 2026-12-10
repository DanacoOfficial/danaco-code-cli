// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/tools/agents/fork.ts
// Responsibility:   moduł buduje specyfikację subagenta dziedziczącego kontekst rozmowy agenta nadrzędnego oraz ogranicza zbiór zakazanych narzędzi i tryb uprawnień dziecka do poziomu nie wyższego niż u agenta nadrzędnego, tak aby fork nie podnosił uprawnień.
// Dependencies:     moduł korzysta z typu wyniku oraz funkcji opakowujących modułu współdzielonego, a także z typów specyfikacji agenta oraz rodzaju dziecka i trybu uprawnień.
// Author:           Danaco Official
// Version:          1.1.0
// License:          see the LICENSE file or https://www.danaco-group.pl

import { err, ok } from "@danaco-code-cli/shared/index.ts";
import type { Result } from "@danaco-code-cli/shared/index.ts";
import type { AgentSpec } from "../../agents/types.ts";
import type { AgentChildKind, DefinitionPermissionMode } from "../../agents/shared-types.ts";

/**
 * Kontekst forka przekazywany przy budowie specyfikacji: wiadomości rozmowy agenta nadrzędnego oraz
 * jego ograniczenia narzędzi i tryb uprawnień, z których wyprowadzane są ograniczenia dziecka.
 */
interface ForkContext {
  messages: readonly unknown[];
  parentDisallowedTools?: readonly string[];
  parentPermissionMode?: DefinitionPermissionMode;
}

/**
 * To porządek trybów uprawnień od najniższego do najwyższego, służący do ograniczania trybu dziecka.
 * Tryb `bubble` nie rozstrzyga niczego sam (decyzje przechodzą do sesji nadrzędnej), dlatego stoi poniżej `default`.
 */
const PERMISSION_RANK: readonly DefinitionPermissionMode[] = ["plan", "bubble", "default", "acceptEdits", "dontAsk", "bypassPermissions"];

/**
 * Ustala rodzaj dziecka na podstawie znacznika forka.
 *
 * @param isFork Wartość logiczna wskazująca, czy dziecko jest forkiem.
 * @returns Wartość "fork" dla forka albo "agent" w przeciwnym razie.
 */
function forkChildKind(isFork: boolean): AgentChildKind {
  return isFork ? "fork" : "agent";
}

/**
 * Łączy zbiory zakazanych narzędzi dziecka i agenta nadrzędnego, tak aby dziecko miało co najmniej
 * te same zakazy co agent nadrzędny.
 *
 * @param childDisallowed Zbiór narzędzi zakazanych dla dziecka albo wartość niezdefiniowana.
 * @param parentDisallowed Zbiór narzędzi zakazanych dla agenta nadrzędnego albo wartość niezdefiniowana.
 * @returns Lista narzędzi zakazanych będąca sumą obu zbiorów, bez powtórzeń.
 */
function clampDisallowedTools(childDisallowed: readonly string[] | undefined, parentDisallowed: readonly string[] | undefined): string[] {
  const out = new Set<string>(childDisallowed ?? []);
  for (const tool of parentDisallowed ?? []) out.add(tool);
  return [...out];
}

/**
 * Ogranicza tryb uprawnień dziecka do poziomu nie wyższego niż tryb agenta nadrzędnego. Przy braku
 * trybu agenta nadrzędnego tryby podwyższone dziecka są sprowadzane do trybu domyślnego.
 *
 * @param child Tryb uprawnień dziecka albo wartość niezdefiniowana.
 * @param parent Tryb uprawnień agenta nadrzędnego albo wartość niezdefiniowana.
 * @returns Tryb uprawnień nie wyższy niż tryb agenta nadrzędnego albo wartość niezdefiniowana, gdy obie wartości są niezdefiniowane.
 */
function clampPermissionMode(child: DefinitionPermissionMode | undefined, parent: DefinitionPermissionMode | undefined): DefinitionPermissionMode | undefined {
  if (parent === undefined) return child === "bypassPermissions" || child === "dontAsk" ? "default" : child;
  if (child === undefined) return parent;
  return PERMISSION_RANK.indexOf(child) > PERMISSION_RANK.indexOf(parent) ? parent : child;
}

/**
 * Buduje specyfikację subagenta w trybie fork na podstawie specyfikacji bazowej i kontekstu forka,
 * ustawiając tryb uruchomienia oraz izolację dziedziczącą i ograniczając zbiór zakazanych narzędzi do
 * sumy zakazów dziecka i agenta nadrzędnego.
 *
 * @param base Bazowa specyfikacja subagenta.
 * @param context Kontekst forka z ograniczeniami agenta nadrzędnego.
 * @param enabled Wartość logiczna wskazująca, czy tryb fork jest włączony.
 * @returns Wynik pomyślny ze specyfikacją forka albo wynik błędu z komunikatem, gdy tryb fork jest wyłączony.
 */
function buildForkSpec(base: AgentSpec, context: ForkContext, enabled: boolean): Result<AgentSpec, string> {
  if (!enabled) return err("Fork subagents are disabled (DANACO_CODE_CLI_AGENT_FORK_ENABLE=false).");
  const spec: AgentSpec = {
    ...base,
    launchMode: "fork",
    isolation: "inherit",
    disallowedTools: clampDisallowedTools(base.disallowedTools, context.parentDisallowedTools),
  };
  return ok(spec);
}

export { PERMISSION_RANK, buildForkSpec, clampDisallowedTools, clampPermissionMode, forkChildKind };
export type { ForkContext };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
