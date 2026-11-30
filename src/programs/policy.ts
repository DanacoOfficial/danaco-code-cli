// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł: polityka ładowania serwerów programowych.
// Odpowiedzialność: moduł rozstrzyga, które odkryte serwery programowe należy załadować, łącząc listę
// serwerów dozwolonych i listę serwerów zabronionych ze stanem zatwierdzenia serwera projektu. Kolejność
// kontroli jest następująca: serwer zabroniony, serwer spoza niepustej listy dozwolonych, a następnie
// stan zatwierdzenia serwera projektu (wyłączony, odrzucony albo oczekujący); w pozostałych przypadkach
// serwer zostaje zakwalifikowany do załadowania.
// Zależności: moduł korzysta z typu EnvSource modułu config, z odczytu konfiguracji grupy PROGRAMS, z
// ustaleń zakresów i zatwierdzeń projektu oraz z typów odkrywania serwerów programowych.

import type { EnvSource } from "../config/index.ts";
import { readProgramsMcp } from "./mcp-keys.ts";
import { projectApproval, readScopeSettings } from "./scopes.ts";
import type { ApprovalSnapshot, ApprovalStore, ScopeSettings } from "./scopes.ts";
import type { DiscoveredServer, DiscoveryResult, ServerScope } from "./config-discovery.ts";

/**
 * Wynik rozstrzygnięcia pojedynczego serwera: zakwalifikowanie do załadowania, odmowa z powodu
 * polityki, oczekiwanie na zatwierdzenie projektu, odrzucenie przez projekt albo pominięcie serwera.
 */
type PolicyOutcome = "load" | "denied" | "pending_approval" | "rejected" | "skipped";

/** Opis rozstrzygnięcia pojedynczego serwera: nazwa, zakres, wynik rozstrzygnięcia oraz jego przyczyna. */
interface PolicyResult {
  name: string;
  scope: ServerScope;
  outcome: PolicyOutcome;
  reason: string;
}

/** Ustawienia polityki: lista nazw serwerów dozwolonych oraz lista nazw serwerów zabronionych. */
interface PolicySettings {
  allowed: string[];
  denied: string[];
}

/**
 * Kontekst rozstrzygania polityki: zbiory nazw serwerów dozwolonych, zabronionych i zarządzanych,
 * ustawienia zakresów oraz migawka stanu zatwierdzeń projektu.
 */
interface PolicyContext {
  allowed: ReadonlySet<string>;
  denied: ReadonlySet<string>;
  managed: ReadonlySet<string>;
  scopeSettings: ScopeSettings;
  approvals: ApprovalSnapshot;
}

/** Raport selekcji: lista serwerów zakwalifikowanych do załadowania oraz wyniki wszystkich rozstrzygnięć. */
interface SelectionReport {
  load: DiscoveredServer[];
  results: PolicyResult[];
}

/** Odczytuje listy polityki (dozwolone, zabronione) z grupy PROGRAMS. */
function readPolicySettings(env: EnvSource): PolicySettings {
  const values = readProgramsMcp(env);
  return { allowed: values.ALLOWED_SERVERS, denied: values.DENIED_SERVERS };
}

/** Składa kontekst polityki z ustawień środowiska i stanu zatwierdzeń projektu. */
function buildPolicyContext(
  env: EnvSource,
  store: ApprovalStore,
  projectDir: string,
  managed: Iterable<string> = [],
): PolicyContext {
  const policy = readPolicySettings(env);
  return {
    allowed: new Set(policy.allowed),
    denied: new Set(policy.denied),
    managed: new Set(managed),
    scopeSettings: readScopeSettings(env),
    approvals: store.snapshot(projectDir),
  };
}

/**
 * Odwzorowuje stan zatwierdzenia serwera projektu na wynik polityki wraz z przyczyną. Stan odrzucony,
 * wyłączony albo oczekujący daje odpowiednio wynik rejected, skipped albo pending_approval; stan
 * zatwierdzony daje wartość undefined, co oznacza brak przeszkody po stronie zatwierdzenia projektu.
 *
 * @param state Stan zatwierdzenia serwera projektu wyznaczony dla danego serwera.
 * @returns Wynik polityki z przyczyną albo wartość undefined, gdy zatwierdzenie nie blokuje serwera.
 */
function approvalOutcome(state: ReturnType<typeof projectApproval>): { outcome: PolicyOutcome; reason: string } | undefined {
  if (state === "rejected") return { outcome: "rejected", reason: "server was rejected for this project" };
  if (state === "disabled") return { outcome: "skipped", reason: "server is in disabledMcpjsonServers" };
  if (state === "pending") return { outcome: "pending_approval", reason: "project server awaits approval" };
  return undefined;
}

/** Rozstrzyga pojedynczy serwer względem polityki i zatwierdzenia projektu. */
function resolveServer(server: DiscoveredServer, ctx: PolicyContext): PolicyResult {
  const base = { name: server.name, scope: server.scope };
  if (ctx.denied.has(server.name)) return { ...base, outcome: "denied", reason: "server is on deniedMcpServers" };
  const managed = ctx.managed.has(server.name);
  if (ctx.allowed.size > 0 && !ctx.allowed.has(server.name) && !managed)
    return { ...base, outcome: "denied", reason: "server is not on allowedMcpServers" };
  if (server.scope === "project" && !managed) {
    const state = projectApproval(server.name, ctx.scopeSettings, ctx.approvals);
    const blocked = approvalOutcome(state);
    if (blocked !== undefined) return { ...base, ...blocked };
  }
  return { ...base, outcome: "load", reason: "server passed policy and approval" };
}

/** Rozstrzyga wszystkie odkryte serwery i wydziela listę do załadowania. */
function selectServers(discovery: DiscoveryResult, ctx: PolicyContext): SelectionReport {
  const load: DiscoveredServer[] = [];
  const results: PolicyResult[] = [];
  for (const server of discovery.servers.values()) {
    const result = resolveServer(server, ctx);
    results.push(result);
    if (result.outcome === "load") load.push(server);
  }
  return { load, results };
}

export { buildPolicyContext, readPolicySettings, resolveServer, selectServers };
export type { PolicyContext, PolicyOutcome, PolicyResult, PolicySettings, SelectionReport };

// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe produktu Danaco Code udostępniane na warunkach licencji własnościowej;
// redystrybucja oraz modyfikacja bez pisemnej zgody podmiotu uprawnionego są zabronione.
// Wsparcie: support@danaco-group.pl.
// Koniec pliku.
