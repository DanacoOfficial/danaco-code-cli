// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/tools/bindings/permissions.ts
// Responsibility:   Moduł permissions.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

/**
 * Moduł: tools/bindings/permissions — połączenie obszaru „permissions”.
 *
 * Odpowiedzialność: moduł łączy narzędzia natywne z sektorem uprawnień: kontrola uprawnień, podgląd
 * decyzji, ochrona sekretów i zakres zapisu.
 *
 * Zależności: moduł korzysta z modułów sektora uprawnień (zgody, kontekst bramy)
 * oraz z typu połączenia z modułu `index`.
 *
 * Autor: Danaco Official — Danaco Agent.
 * Wersja: 1.1.0.
 * Licencja: oprogramowanie własnościowe Danaco; wszelkie prawa zastrzeżone.
 */

import { ConsentLedger, inWorkScope } from "../../permissions/consent.ts";
import type { ConsentEntry, WorkScope } from "../../permissions/consent.ts";
import { defaultGateHost, gateContextFromConfig } from "../../permissions/context.ts";
import type { GateContext } from "../../permissions/gate.ts";
import { classifyForTarget, remoteClassificationFromConfig } from "../../permissions/remote.ts";
import type { RemoteClassification } from "../../permissions/remote.ts";
import { selectionOf } from "./target.ts";
import { markdown, viewModel } from "../../view/index.ts";
import { AuditLog, SessionStore, isUnder, readSettings, systemClock } from "../native/core/index.ts";
import type { PermissionDecision, PermissionRequest } from "../native/core/index.ts";
import { nativeRefusal, previewFromGate } from "../permission-adapter.ts";
import type { BindingContext, BindingOptions, NativeBinding } from "./index.ts";

const VIEW_SOURCE = "permissions";
const AUDIT_EVENT = "permission";
const TARGET_LIMIT = 200;
const FAILED_REASON = "the permission gate failed";
const AGENT_SCOPE_VARIABLE = "DANACO_WRITE_SCOPE";
const AGENT_SCOPE_REASON = "the write lies outside the write scope of the agent";
const PATHS_FIELD = "paths";

type AuditWriter = (event: Record<string, unknown>) => void;

/** Typ dotyczy: stan uprawnień sesji narzędzi: prośby czekające na Operatora i kontekst bramki z ostatniej prośby zadania. */
interface PermissionSession {
  ledger: ConsentLedger;
  gate: GateContext | undefined;
}

const sessions = new Map<string, PermissionSession>();

/** Funkcja dotyczy: prośby zadań w tle sesji czekające na decyzję Operatora. */
function pendingConsents(sessionDir: string): ConsentEntry[] {
  return sessions.get(sessionDir)?.ledger.pending() ?? [];
}

function sessionEnv(context: BindingContext): Record<string, string> {
  const text = Object.entries(context.env).filter((entry): entry is [string, string] => typeof entry[1] === "string");
  return { ...Object.fromEntries(text), DANACO_SESSION: context.session.dir };
}

/** Zakres zapisu agenta w tle: lista JSON albo ścieżki rozdzielone dwukropkiem; katalog sesji jest zawsze dozwolony. */
function agentWriteScope(context: BindingContext): string[] {
  const raw = (context.env[AGENT_SCOPE_VARIABLE] ?? "").trim();
  if (raw === "") return [];
  let listed: unknown = raw.split(":");
  try {
    if (raw.startsWith("[")) listed = JSON.parse(raw);
  } catch {
    listed = [];
  }
  const roots = Array.isArray(listed) ? listed.filter((item): item is string => typeof item === "string" && item.trim() !== "") : [];
  return roots.length === 0 ? [] : [...roots, context.session.dir];
}

function outsideAgentScope(request: PermissionRequest, scope: readonly string[]): boolean {
  const paths = Object.hasOwn(request.input, PATHS_FIELD) ? request.input[PATHS_FIELD] : undefined;
  if (scope.length === 0 || request.sideEffects !== "write" || !Array.isArray(paths)) return false;
  return paths.some((path) => typeof path !== "string" || !scope.some((root) => isUnder(path, root)));
}

function consentText(entry: ConsentEntry): string {
  const subject = entry.tool + " [" + entry.sideEffects + "]" + (entry.target === "" ? "" : ": " + entry.target.slice(0, TARGET_LIMIT));
  if (entry.state === "awaiting") return entry.id + " czeka na zgodę Operatora — " + subject;
  return entry.id + (entry.state === "allowed" ? " zgoda — " : " odmowa — ") + subject;
}

/** Decyzje trafiają do dziennika audytu narzędzi natywnych; Code CLI nie prowadzi drugiego dziennika decyzji. */
function auditWriter(context: BindingContext): AuditWriter {
  const env = sessionEnv(context);
  const log = new AuditLog(new SessionStore(env), systemClock, readSettings(env));
  return (event) => log.append({ event: AUDIT_EVENT, ...event });
}

/**
 * Klasyfikuje prośbę względem celu sesji: działanie narzędzia z listy REMOTE_TOOLS na celu zdalnym staje się działaniem
 * sieciowym z hostem celu, a pierwotny rodzaj skutku zostaje w polu `remote`. Odmowy niezależne od celu (cel Operatora, zakres
 * zapisu) oceniane są na prośbie pierwotnej, więc klasyfikacja ich nie omija.
 */
function classifiedForTarget(context: BindingContext, settings: RemoteClassification, request: PermissionRequest): PermissionRequest {
  const info = selectionOf(context.session.dir)?.info();
  if (info === undefined || info.kind === "local") return request;
  const classified = classifyForTarget(settings, request, { kind: info.kind, host: info.host, cwd: info.cwd });
  if (classified.sideEffects !== "network" || classified.host === undefined) return request;
  return { ...request, sideEffects: "network", remote: { kind: info.kind, host: classified.host, cwd: info.cwd, underlying: classified.underlying ?? request.sideEffects } };
}

/** Prośba narzędzia działającego już jako zadanie w tle: pętla agenta nie czeka na odpowiedź Operatora. */
function workPermission(context: BindingContext, session: PermissionSession, audit: AuditWriter) {
  const scope = agentWriteScope(context);
  const remote = remoteClassificationFromConfig(context.env);
  return async (original: PermissionRequest): Promise<PermissionDecision> => {
    const request = classifiedForTarget(context, remote, original);
    const record = (decision: PermissionDecision): PermissionDecision => {
      audit({ tool: request.tool, effects: request.sideEffects, decision: decision.behavior, reason: decision.reason ?? "", target: (request.target ?? "").slice(0, TARGET_LIMIT) });
      return decision;
    };
    const refusal = outsideAgentScope(original, scope) ? AGENT_SCOPE_REASON : nativeRefusal(original);
    if (refusal !== undefined) return record({ behavior: "deny", reason: refusal });
    const work: WorkScope = { ledger: session.ledger, entry: session.ledger.open(request) };
    let decision: PermissionDecision;
    try {
      decision = await inWorkScope(work, () => context.permission(request));
    } catch (failure) {
      decision = { behavior: "deny", reason: failure instanceof Error ? failure.message : FAILED_REASON };
    }
    if (work.gate !== undefined) session.gate = work.gate as GateContext;
    session.ledger.settle(work.entry, decision.behavior, decision.reason);
    return record(decision);
  };
}

/** Podgląd korzysta z kontekstu bramki sesji, a przed pierwszą prośbą zadania z kontekstu zbudowanego z konfiguracji. */
function previewPermission(context: BindingContext, session: PermissionSession) {
  let configured: GateContext | undefined;
  return (request: PermissionRequest): Promise<PermissionDecision> => {
    configured ??= gateContextFromConfig(context.env, undefined, defaultGateHost(context.env, context.cwd));
    return previewFromGate(session.gate ?? configured)(request);
  };
}

function options(context: BindingContext): BindingOptions {
  const session: PermissionSession = { ledger: new ConsentLedger(), gate: undefined };
  sessions.set(context.session.dir, session);
  session.ledger.subscribe((entry) => context.emit(viewModel(markdown(consentText(entry)), { source: VIEW_SOURCE })));
  return {
    permission: workPermission(context, session, auditWriter(context)),
    permissionPreview: previewPermission(context, session),
  };
}

/**
 * Połączenie obszaru „permissions”, które dostarcza narzędziom natywnym opcje kontroli uprawnień.
 */
const permissionsBinding: NativeBinding = { name: "permissions", options };

export { pendingConsents, permissionsBinding };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
