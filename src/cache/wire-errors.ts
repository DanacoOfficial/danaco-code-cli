// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Błędy odpowiedzi 400 i 413 związane ze znacznikami cache oraz maszyna degradacji z pierwowzoru:
// jedno ponowienie bez znacznika końca promptu i trwałe zdjęcie znacznika z ogona api_system.

type WireErrorKind = "cache_control_field" | "mid_conv_system" | "prompt_too_long";

/**
 * Komunikat dotyczy odrzuconego pola cache_control, a nie TTL, bloku systemu ani pustego tekstu.
 */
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

function classifyWireError(status: number, message: string): WireErrorKind | undefined {
  if (status === 413) return isPromptTooLong(message) ? "prompt_too_long" : undefined;
  if (status !== 400) return undefined;
  if (isMidConversationSystemError(message)) return "mid_conv_system";
  if (isCacheControlFieldError(message)) return "cache_control_field";
  return undefined;
}

type EndMarkState = "idle" | "retrying" | "spent";

type DegradationAction = "retry:prompt-end-mark" | "retry:api-system-cache-demote" | undefined;

/** Zapis stanu maszyny w dzienniku sesji; wznowienie odtwarza z niego stan. */
interface DegradationState {
  endMark: EndMarkState;
  apiSystemDemoted: boolean;
  apiSystemUnsupported: boolean;
}

/** Drugi taki błąd wyczerpuje maszynę, a odmowa proxy zdejmuje znacznik z ogona na stałe. */
class MarkerDegradation {
  #endMark: EndMarkState = "idle";
  #apiSystemDemoted = false;
  #apiSystemUnsupported = false;

  get endMarkState(): EndMarkState {
    return this.#endMark;
  }

  get apiSystemDemoted(): boolean {
    return this.#apiSystemDemoted;
  }

  get apiSystemUnsupported(): boolean {
    return this.#apiSystemUnsupported;
  }

  onError(status: number, message: string, placement: { systemMarkedBeforeLast: boolean; apiSystemTailMarked: boolean; hasSecondMarker: boolean }): DegradationAction {
    const names = status === 400 && message.includes("cache_control");
    if (this.#endMark === "retrying") {
      if (names) this.#endMark = "spent";
      return undefined;
    }
    if (this.#endMark === "idle" && placement.systemMarkedBeforeLast && names) {
      this.#endMark = "retrying";
      return "retry:prompt-end-mark";
    }
    if (placement.apiSystemTailMarked && !placement.hasSecondMarker && !this.#apiSystemDemoted && names) {
      this.#apiSystemDemoted = true;
      return "retry:api-system-cache-demote";
    }
    return undefined;
  }

  onRetrySucceeded(): void {
    if (this.#endMark === "retrying") this.#endMark = "spent";
  }

  markApiSystemUnsupported(): void {
    this.#apiSystemUnsupported = true;
  }

  canMarkApiSystem(): boolean {
    return !this.#apiSystemDemoted && !this.#apiSystemUnsupported;
  }

  state(): DegradationState {
    return { endMark: this.#endMark, apiSystemDemoted: this.#apiSystemDemoted, apiSystemUnsupported: this.#apiSystemUnsupported };
  }

  /** Ponowienie przerwane końcem procesu liczy się jak wyczerpane. */
  restore(state: DegradationState): void {
    this.#endMark = state.endMark === "idle" ? "idle" : "spent";
    this.#apiSystemDemoted = state.apiSystemDemoted;
    this.#apiSystemUnsupported = state.apiSystemUnsupported;
  }
}

export { MarkerDegradation, classifyWireError, isCacheControlFieldError, isMidConversationSystemError, isPromptTooLong };
export type { DegradationAction, DegradationState, EndMarkState, WireErrorKind };
