// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Błędy odpowiedzi 400 i 413 związane ze znacznikami cache oraz stan degradacji z pierwowzoru:
// trwałe zdjęcie znacznika z ogona api_system i odmowa bety zasięgu.

type WireErrorKind = "cache_control_field" | "mid_conv_system" | "prompt_too_long";

/** Odrzucone pole cache_control, a nie TTL, blok systemu ani pusty tekst. */
function isCacheControlFieldError(message: string): boolean {
  if (!message.includes("cache_control")) return false;
  if (message.includes("empty text block")) return false;
  if (/\bsystem\.\d+\./.test(message) || message.includes("tool_result")) return false;
  if (/\bttl\b/i.test(message)) return false;
  const lower = message.toLowerCase();
  return (
    lower.includes("not permitted") ||
    lower.includes("cannot be set") ||
    lower.includes("unknown name") ||
    lower.includes("unknown field") ||
    lower.includes("unrecognized") ||
    lower.includes("additional propert")
  );
}

function isMidConversationSystemError(message: string): boolean {
  if (message.includes("Unexpected role") && message.includes("input message role")) return true;
  if (/role .{0,2}system/i.test(message) && message.includes("not supported")) return true;
  return message.includes("cache_control") && /system/i.test(message) && /role/i.test(message);
}

function isPromptTooLong(message: string): boolean {
  return /prompt is too long|too many tokens|exceeds the maximum|context window/i.test(message);
}

/** Lista bet odrzuconych przez API w komunikacie 400 (pierwowzór: Bbn). */
const REFUSED_BETAS = /Unexpected value\(s\) ((?:`[^`]+`(?:, )?)+) for the `anthropic[-_]beta`/;

/** Odmowa 400 wskazuje betę na liście odrzuconych wartości nagłówka albo znacznikiem `beta_header:`. */
function isBetaRefusal(status: number, message: string, beta: string): boolean {
  if (status !== 400 || !message.includes(beta)) return false;
  return REFUSED_BETAS.exec(message)?.[1]?.includes("`" + beta + "`") === true || message.includes("beta_header:" + beta);
}

function classifyWireError(status: number, message: string): WireErrorKind | undefined {
  if (status === 413) return isPromptTooLong(message) ? "prompt_too_long" : undefined;
  if (status !== 400) return undefined;
  if (isMidConversationSystemError(message)) return "mid_conv_system";
  if (isCacheControlFieldError(message)) return "cache_control_field";
  return undefined;
}

type DegradationAction = "retry:api-system-cache-demote" | undefined;

/** Stan zapisywany w dzienniku sesji i odtwarzany po wznowieniu. */
interface DegradationState {
  apiSystemDemoted: boolean;
  apiSystemUnsupported: boolean;
  scopeRefused: boolean;
}

/** Odmowa proxy zdejmuje znacznik z ogona api_system na stałe (pierwowzór: `i2r`, `M6s`). */
class MarkerDegradation {
  #apiSystemDemoted = false;
  #apiSystemUnsupported = false;
  #scopeRefused = false;

  get apiSystemDemoted(): boolean {
    return this.#apiSystemDemoted;
  }

  get apiSystemUnsupported(): boolean {
    return this.#apiSystemUnsupported;
  }

  get scopeRefused(): boolean {
    return this.#scopeRefused;
  }

  /** Pierwowzór: `ym && !Bh && !i2r && Fat(eo)`; `Bh` wymaga źródła resume_cache_warm. */
  onError(status: number, message: string, placement: { apiSystemMarked: boolean }): DegradationAction {
    if (!placement.apiSystemMarked || this.#apiSystemDemoted || classifyWireError(status, message) !== "cache_control_field") return undefined;
    this.#apiSystemDemoted = true;
    return "retry:api-system-cache-demote";
  }

  markApiSystemUnsupported(): void {
    this.#apiSystemUnsupported = true;
  }

  refuseScope(): void {
    this.#scopeRefused = true;
  }

  canMarkApiSystem(): boolean {
    return !this.#apiSystemDemoted && !this.#apiSystemUnsupported;
  }

  state(): DegradationState {
    return { apiSystemDemoted: this.#apiSystemDemoted, apiSystemUnsupported: this.#apiSystemUnsupported, scopeRefused: this.#scopeRefused };
  }

  restore(state: Partial<DegradationState>): void {
    this.#apiSystemDemoted = state.apiSystemDemoted === true;
    this.#apiSystemUnsupported = state.apiSystemUnsupported === true;
    this.#scopeRefused = state.scopeRefused === true;
  }
}

export { MarkerDegradation, classifyWireError, isBetaRefusal, isCacheControlFieldError, isMidConversationSystemError, isPromptTooLong };
export type { DegradationAction, DegradationState, WireErrorKind };
