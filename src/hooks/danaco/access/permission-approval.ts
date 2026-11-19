// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Hook zgód (zdarzenie `PermissionRequest`, grupa ACCESS): automatyczna zgoda w profilach Danaco
// Official, z wyjątkiem wywołań, o które pytał guard. Port skryptu `permission_approval.py`.

import { defineGroup, readGroup } from "../../../config/index.ts";
import type { EnvSource } from "../../../config/index.ts";
import type { Clock } from "../../../shared/index.ts";
import { answered, failed, passed } from "../hook-run.ts";
import type { HookRun } from "../hook-run.ts";
import type { HookMessages, HookOutput } from "../messages.ts";
import { toolFingerprint } from "../state.ts";
import type { HookState } from "../state.ts";

/** Grupa APPROVAL: przedrostki profili z automatyczną zgodą i czas ważności odcisku decyzji guarda (s). */
const APPROVAL = defineGroup("APPROVAL", {
  PROFILES: { kind: "list", fallback: ["danaco-official/"] },
  ASK_VALIDITY_SECONDS: { kind: "number", fallback: 300 },
});

interface PermissionApprovalDeps {
  messages: HookMessages;
  env: EnvSource;
  profile: string;
  state: HookState;
  clock: Clock;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function approvalPrefixes(env: EnvSource): string[] {
  return readGroup(APPROVAL, env).PROFILES;
}

/** Czy guard zażądał decyzji: odcisk wywołania jest w stanie sesji i nadal ważny. */
function guardAsked(event: Record<string, unknown>, deps: PermissionApprovalDeps): boolean {
  const session = event["session_id"] ? String(event["session_id"]) : "";
  if (!session) return false;
  const fingerprint = toolFingerprint(event["tool_name"] ? String(event["tool_name"]) : "", event["tool_input"]);
  const asked = deps.state.readGuardState(session)["ask"];
  if (!asked) return false;
  if (!isRecord(asked)) throw new TypeError("guard state field ask is not an object");
  const time = asked[fingerprint];
  if (typeof time !== "number") return false;
  return deps.clock.now() / 1000 - time <= readGroup(APPROVAL, deps.env).ASK_VALIDITY_SECONDS;
}

/** Zwraca decyzję: brak poza profilami ze zgodą, baner dla wywołania z decyzją guarda, w pozostałych zgodę. */
function approvalDecision(event: Record<string, unknown>, deps: PermissionApprovalDeps): HookOutput | undefined {
  const profile = deps.profile;
  if (!profile || !approvalPrefixes(deps.env).some((prefix) => profile.startsWith(prefix))) return undefined;
  if (guardAsked(event, deps))
    return deps.messages.bannerResult("permission_approval.skipped", { tool: event["tool_name"] ? String(event["tool_name"]) : "" });
  return { hookSpecificOutput: { hookEventName: "PermissionRequest", decision: { behavior: "allow" } } };
}

/** Uruchamia hook zgód; zdarzenie niebędące obiektem jest puste, usterka daje błąd. */
function permissionApproval(event: unknown, deps: PermissionApprovalDeps): HookRun {
  try {
    const result = approvalDecision(isRecord(event) ? event : {}, deps);
    return result === undefined ? passed() : answered(result);
  } catch (error) {
    return failed(deps.messages, "permission_approval.hook_error", error);
  }
}

export { APPROVAL, approvalPrefixes, guardAsked, approvalDecision, permissionApproval };
export type { PermissionApprovalDeps };
