// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: wire-errors (sektor cache Danaco Code).
// Odpowiedzialność: moduł rozpoznaje błędy odpowiedzi o statusie 400 oraz 413 związane ze
//   znacznikami bufora i utrzymuje stan degradacji znaczników: trwałe zdjęcie znacznika z ogona
//   konfiguracji systemowej oraz odmowę bety zasięgu. Stan jest utrwalany w dzienniku sesji
//   i odtwarzany po wznowieniu.
// Zależności: moduł nie korzysta z zależności zewnętrznych ani wewnętrznych.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

/**
 * Rodzaj rozpoznanego błędu odpowiedzi: odrzucenie pola kontroli bufora, niedozwolona wiadomość
 * roli systemowej w środku rozmowy albo przekroczenie dopuszczalnej długości promptu.
 */
type WireErrorKind = "cache_control_field" | "mid_conv_system" | "prompt_too_long";

/**
 * Rozpoznaje błąd odrzucenia pola kontroli bufora, z wykluczeniem błędów dotyczących czasu życia,
 * bloku systemowego, wyniku narzędzia oraz pustego bloku tekstu.
 *
 * @param message Treść komunikatu błędu odpowiedzi.
 * @returns Wartość prawda, gdy komunikat wskazuje odrzucenie pola kontroli bufora.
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

/**
 * Rozpoznaje błąd niedozwolonej wiadomości roli systemowej umieszczonej w środku rozmowy.
 *
 * @param message Treść komunikatu błędu odpowiedzi.
 * @returns Wartość prawda, gdy komunikat wskazuje niedozwoloną wiadomość roli systemowej.
 */
function isMidConversationSystemError(message: string): boolean {
  if (message.includes("Unexpected role") && message.includes("input message role")) return true;
  if (/role .{0,2}system/i.test(message) && message.includes("not supported")) return true;
  return message.includes("cache_control") && /system/i.test(message) && /role/i.test(message);
}

/**
 * Rozpoznaje błąd przekroczenia dopuszczalnej długości promptu.
 *
 * @param message Treść komunikatu błędu odpowiedzi.
 * @returns Wartość prawda, gdy komunikat wskazuje przekroczenie okna kontekstu.
 */
function isPromptTooLong(message: string): boolean {
  return /prompt is too long|too many tokens|exceeds the maximum|context window/i.test(message);
}

/** Wyrażenie regularne wyodrębniające listę bet odrzuconych w komunikacie błędu o statusie 400. */
const REFUSED_BETAS = /Unexpected value\(s\) ((?:`[^`]+`(?:, )?)+) for the `anthropic[-_]beta`/;

/**
 * Rozpoznaje odmowę bety: komunikat o statusie 400 wymienia daną betę na liście odrzuconych wartości
 * nagłówka albo oznacza ją przedrostkiem nagłówka bety.
 *
 * @param status Kod statusu odpowiedzi.
 * @param message Treść komunikatu błędu odpowiedzi.
 * @param beta Identyfikator bety podlegającej sprawdzeniu.
 * @returns Wartość prawda, gdy komunikat wskazuje odmowę danej bety.
 */
function isBetaRefusal(status: number, message: string, beta: string): boolean {
  if (status !== 400 || !message.includes(beta)) return false;
  return REFUSED_BETAS.exec(message)?.[1]?.includes("`" + beta + "`") === true || message.includes("beta_header:" + beta);
}

/**
 * Klasyfikuje błąd odpowiedzi na podstawie statusu oraz treści komunikatu.
 *
 * @param status Kod statusu odpowiedzi.
 * @param message Treść komunikatu błędu odpowiedzi.
 * @returns Rozpoznany rodzaj błędu albo wartość niezdefiniowana, gdy błąd nie należy do żadnej
 *   z rozpoznawanych kategorii.
 */
function classifyWireError(status: number, message: string): WireErrorKind | undefined {
  if (status === 413) return isPromptTooLong(message) ? "prompt_too_long" : undefined;
  if (status !== 400) return undefined;
  if (isMidConversationSystemError(message)) return "mid_conv_system";
  if (isCacheControlFieldError(message)) return "cache_control_field";
  return undefined;
}

/** Działanie naprawcze wynikające z degradacji: ponowienie żądania z degradacją ogona konfiguracji systemowej albo brak działania. */
type DegradationAction = "retry:api-system-cache-demote" | undefined;

/**
 * Stan degradacji znaczników zapisywany w dzienniku sesji i odtwarzany po wznowieniu. Pola wskazują
 * kolejno trwałe zdjęcie znacznika z ogona konfiguracji systemowej, brak wsparcia znacznika ogona
 * konfiguracji systemowej oraz odmowę bety zasięgu.
 */
interface DegradationState {
  apiSystemDemoted: boolean;
  apiSystemUnsupported: boolean;
  scopeRefused: boolean;
}

/**
 * Stan degradacji znaczników bufora. Odrzucenie pola kontroli bufora przez pośredniczący serwer
 * trwale zdejmuje znacznik z ogona konfiguracji systemowej, a odmowa bety zasięgu wyłącza pole
 * zasięgu; stan jest utrwalany oraz odtwarzany między wznowieniami sesji.
 */
class MarkerDegradation {
  #apiSystemDemoted = false;
  #apiSystemUnsupported = false;
  #scopeRefused = false;

  /** Informuje, czy znacznik został trwale zdjęty z ogona konfiguracji systemowej. */
  get apiSystemDemoted(): boolean {
    return this.#apiSystemDemoted;
  }

  /** Informuje, czy znacznik ogona konfiguracji systemowej został uznany za niewspierany. */
  get apiSystemUnsupported(): boolean {
    return this.#apiSystemUnsupported;
  }

  /** Informuje, czy beta zasięgu została odrzucona. */
  get scopeRefused(): boolean {
    return this.#scopeRefused;
  }

  /**
   * Aktualizuje stan degradacji na podstawie błędu odpowiedzi i zwraca ewentualne działanie
   * naprawcze. Degradacja ogona konfiguracji systemowej następuje jednokrotnie, wyłącznie gdy ogon
   * jest oznaczony i jeszcze nie zdegradowany, a błąd dotyczy pola kontroli bufora.
   *
   * @param status Kod statusu odpowiedzi.
   * @param message Treść komunikatu błędu odpowiedzi.
   * @param placement Informacja o rozmieszczeniu znaczników, w tym oznaczeniu ogona konfiguracji
   *   systemowej.
   * @returns Działanie naprawcze albo wartość niezdefiniowana, gdy degradacja nie ma zastosowania.
   */
  onError(status: number, message: string, placement: { apiSystemMarked: boolean }): DegradationAction {
    if (!placement.apiSystemMarked || this.#apiSystemDemoted || classifyWireError(status, message) !== "cache_control_field") return undefined;
    this.#apiSystemDemoted = true;
    return "retry:api-system-cache-demote";
  }

  /** Oznacza znacznik ogona konfiguracji systemowej jako niewspierany przez dostawcę. */
  markApiSystemUnsupported(): void {
    this.#apiSystemUnsupported = true;
  }

  /** Odnotowuje odmowę bety zasięgu. */
  refuseScope(): void {
    this.#scopeRefused = true;
  }

  /**
   * Informuje, czy znacznik ogona konfiguracji systemowej może zostać nałożony.
   *
   * @returns Wartość prawda, gdy ogon nie został zdegradowany ani uznany za niewspierany.
   */
  canMarkApiSystem(): boolean {
    return !this.#apiSystemDemoted && !this.#apiSystemUnsupported;
  }

  /**
   * Zwraca bieżący stan degradacji w postaci przeznaczonej do utrwalenia w dzienniku sesji.
   *
   * @returns Migawka stanu degradacji znaczników.
   */
  state(): DegradationState {
    return { apiSystemDemoted: this.#apiSystemDemoted, apiSystemUnsupported: this.#apiSystemUnsupported, scopeRefused: this.#scopeRefused };
  }

  /**
   * Odtwarza stan degradacji z migawki odczytanej z dziennika sesji.
   *
   * @param state Cząstkowa migawka stanu degradacji.
   */
  restore(state: Partial<DegradationState>): void {
    this.#apiSystemDemoted = state.apiSystemDemoted === true;
    this.#apiSystemUnsupported = state.apiSystemUnsupported === true;
    this.#scopeRefused = state.scopeRefused === true;
  }
}

export { MarkerDegradation, classifyWireError, isBetaRefusal, isCacheControlFieldError, isMidConversationSystemError, isPromptTooLong };
export type { DegradationAction, DegradationState, WireErrorKind };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------

// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe produktu Danaco Code udostępniane na warunkach licencji własnościowej;
// redystrybucja oraz modyfikacja bez pisemnej zgody podmiotu uprawnionego są zabronione.
// Wsparcie: support@danaco-group.pl.
// Koniec pliku.
