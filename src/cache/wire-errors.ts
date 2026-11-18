// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł błędów drutu związanych z cache. Odpowiada za klasyfikację odpowiedzi 400 i 413
// dotyczących znaczników (pole cache_control odrzucone, system w środku rozmowy, zbyt długi
// prompt) oraz za maszynę degradacji pierwowzoru: jedno ponowienie bez znacznika końca
// promptu i trwałe zdjęcie znacznika z ogona api_system po odmowie proxy.

// --- Klasyfikacja komunikatów błędów ---
/** Rodzaj błędu drutu rozpoznany z kodu statusu i komunikatu. */
type WireErrorKind = "cache_control_field" | "mid_conv_system" | "prompt_too_long";

/**
 * Komunikat mówi o odrzuconym polu cache_control, a nie o TTL, bloku systemu, wyniku narzędzia ani
 * pustym tekście.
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

/** Komunikat mówi o roli system w środku rozmowy albo o nieobsługiwanej roli system. */
function isMidConversationSystemError(message: string): boolean {
  if (message.includes("Unexpected role") && message.includes("input message role")) return true;
  if (/role .{0,2}system/i.test(message) && message.includes("not supported")) return true;
  return message.includes("cache_control") && /system/i.test(message) && /role/i.test(message);
}

/** Komunikat 413 mówi o zbyt długim prompcie. */
function isPromptTooLong(message: string): boolean {
  return /prompt is too long|too many tokens|exceeds the maximum|context window/i.test(message);
}

/**
 * Klasyfikuje błąd drutu; 413 → zbyt długi prompt, 400 → system w środku rozmowy albo pole
 * cache_control.
 */
function classifyWireError(status: number, message: string): WireErrorKind | undefined {
  if (status === 413) return isPromptTooLong(message) ? "prompt_too_long" : undefined;
  if (status !== 400) return undefined;
  if (isMidConversationSystemError(message)) return "mid_conv_system";
  if (isCacheControlFieldError(message)) return "cache_control_field";
  return undefined;
}

// --- Maszyna degradacji znaczników ---
/** Stan ponowienia bez znacznika końca promptu: bezczynny, w trakcie ponowienia, wyczerpany. */
type EndMarkState = "idle" | "retrying" | "spent";

/** Decyzja po błędzie: ponowić bez znacznika końca, zdegradować znacznik api_system albo nic. */
type DegradationAction = "retry:prompt-end-mark" | "retry:api-system-cache-demote" | undefined;

/**
 * Maszyna degradacji dla jednej rozmowy. Po 400 wymieniającym cache_control, gdy znacznik stał
 * na wiadomości systemu przed ostatnim znacznikiem, pozwala na jedno ponowienie bez tego
 * znacznika; drugi taki błąd wyczerpuje maszynę. Odmowa znacznika na ogonie api_system
 * przez proxy zdejmuje go trwale dla rozmowy.
 */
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

  /** Decyduje o reakcji na błąd 400 z podanymi okolicznościami rozmieszczenia znaczników. */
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

  /** Po udanym ponowieniu bez znacznika końca maszyna zostaje wyczerpana; znacznik nie wraca. */
  onRetrySucceeded(): void {
    if (this.#endMark === "retrying") this.#endMark = "spent";
  }

  /** Zapisuje ustalenie, że dostawca nie wspiera znacznika api_system (brak dowodu cache). */
  markApiSystemUnsupported(): void {
    this.#apiSystemUnsupported = true;
  }

  /** Czy znacznik na ogonie api_system jest nadal dozwolony w tej rozmowie. */
  canMarkApiSystem(): boolean {
    return !this.#apiSystemDemoted && !this.#apiSystemUnsupported;
  }
}

export { MarkerDegradation, classifyWireError, isCacheControlFieldError, isMidConversationSystemError, isPromptTooLong };
export type { DegradationAction, EndMarkState, WireErrorKind };
