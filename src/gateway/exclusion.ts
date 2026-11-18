// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł wykluczania kont modelu. Wyznacza, czy odpowiedź dostawcy oznacza odrzucenie z powodu
// konta, oraz jaką blokadę (rodzaj, zakres, termin) należy nałożyć. Odczytuje okna limitów z
// nagłówków anthropic-ratelimit-unified-*.
//
// USTALENIE OPERACYJNE: kod odpowiedzi z listy REPLACE_STATUS_CODES (domyślnie 401 i 403) daje
// blokadę „replace” całego konta bez terminu końca, o ile ciało błędu nie jest permission_error.
// Taką blokadę zdejmuje wyłącznie wymiana poświadczenia, a konto wspólne wypada wtedy z puli
// wszystkich sesji. Dlatego nie wolno wysyłać na wspólne konta prób, które mogą zakończyć się
// odpowiedzią 401 lub 403 (np. próbnych żądań na modele opus i sonnet).

// --- Stałe ---
/** Przedrostek nagłówków limitów dostawcy. */
const RATELIMIT_PREFIX = "anthropic-ratelimit-unified-";
/** Okna limitu całego konta; odrzucenie w innym oknie dotyczy tylko modelu żądania. */
const ACCOUNT_WINDOWS: readonly string[] = ["5h", "7d"];
/** Przyczyny odrzucenia z nagłówka `representative-claim` odpowiadające oknom konta. */
const CLAIM_WINDOWS: Readonly<Record<string, string>> = { five_hour: "5h", seven_day: "7d" };
/** Brak terminu końca blokady. */
const INFINITY = Number.POSITIVE_INFINITY;

// --- Typy ---
/** Nagłówki odpowiedzi z nazwami małymi literami. */
type LowerHeaders = Readonly<Record<string, string | undefined>>;

/** Rodzaj blokady konta. */
type ExclusionKind = "limit" | "unknown" | "replace" | "denied";

/** Okno limitu odczytane z nagłówków: zużycie, termin odnowienia i status. */
interface RateWindow {
  utilization?: number;
  reset?: number;
  status?: string;
}

/**
 * Blokada konta: termin końca, rodzaj, model (pusty tekst oznacza całe konto), okno limitu,
 * przyczyna i czas założenia.
 */
interface Exclusion {
  until: number;
  kind: ExclusionKind;
  model: string;
  window: string | null;
  reason: string;
  since: number;
}

/** Parametry wyznaczania blokady. */
interface ExclusionOptions {
  replaceCodes?: readonly number[];
  unknownInitialSeconds?: number;
  unknownMaxSeconds?: number;
  maxSeconds?: number;
  errorType?: string;
  errorMessage?: string;
}

// --- Odczyt liczb i terminów ---
/** Zamienia tekst na liczbę zmiennoprzecinkową według reguł języka źródłowego albo `undefined`. */
function toFloat(value: string | undefined): number | undefined {
  if (value === undefined) return undefined;
  const text = value.trim();
  if (/^[+-]?(\d+(\.\d*)?|\.\d+)([eE][+-]?\d+)?$/.test(text)) return Number(text);
  const lowered = text.toLowerCase();
  if (/^[+-]?(inf|infinity)$/.test(lowered)) return lowered.startsWith("-") ? -Infinity : Infinity;
  if (/^[+-]?nan$/.test(lowered)) return Number.NaN;
  return undefined;
}

/** Zwraca termin (sekundy epoki) z nagłówka `retry-after` w sekundach albo jako data HTTP. */
function retryAfterUntil(headers: LowerHeaders, now: number): number | undefined {
  const raw = (headers["retry-after"] ?? "").trim();
  if (!raw) return undefined;
  const seconds = toFloat(raw);
  if (seconds !== undefined) return now + (seconds > 0 ? seconds : 0);
  const parsed = Date.parse(raw);
  return Number.isNaN(parsed) ? undefined : parsed / 1000;
}

/** Zwraca status ogólny limitu (`status` bez okna) małymi literami. */
function overallStatus(headers: LowerHeaders): string {
  return (headers[RATELIMIT_PREFIX + "status"] ?? "").trim().toLowerCase();
}

// --- Okna limitów ---
/**
 * Zwraca okna limitu z nagłówków `…-<okno>-utilization`, `-reset` i `-status`; pomija okna
 * `overage*`, bo ich status dotyczy rozliczenia ponad limit.
 */
function ratelimitWindows(headers: LowerHeaders): Map<string, RateWindow> {
  const windows = new Map<string, RateWindow>();
  for (const [name, value] of Object.entries(headers)) {
    if (!name.startsWith(RATELIMIT_PREFIX)) continue;
    const rest = name.slice(RATELIMIT_PREFIX.length);
    const cut = rest.lastIndexOf("-");
    const window = cut < 0 ? "" : rest.slice(0, cut);
    const field = cut < 0 ? rest : rest.slice(cut + 1);
    if (!window || window.startsWith("overage")) continue;
    if (field !== "utilization" && field !== "reset" && field !== "status") continue;
    const entry = windows.get(window) ?? {};
    windows.set(window, entry);
    if (field === "status") entry.status = (value ?? "").trim().toLowerCase();
    else {
      const number = toFloat(value);
      if (number !== undefined) entry[field] = number;
    }
  }
  return windows;
}

/** Zwraca true, gdy odpowiedź zawiera dane o zużyciu konta albo status `rejected`. */
function usageConfirmed(headers: LowerHeaders): boolean {
  if (overallStatus(headers) === "rejected") return true;
  for (const entry of ratelimitWindows(headers).values())
    if (entry.utilization !== undefined || entry.status === "rejected") return true;
  return false;
}

/**
 * Zwraca okna ze statusem `rejected` i terminami odnowienia; bez okien w nagłówkach zwraca
 * okno z `representative-claim`, gdy status ogólny to `rejected`.
 */
function rejectedWindows(headers: LowerHeaders): Map<string, number | undefined> {
  const rejected = new Map<string, number | undefined>();
  for (const [window, entry] of ratelimitWindows(headers)) if (entry.status === "rejected") rejected.set(window, entry.reset);
  if (rejected.size > 0 || overallStatus(headers) !== "rejected") return rejected;
  const claim = (headers[RATELIMIT_PREFIX + "representative-claim"] ?? "").trim();
  if (claim) rejected.set(CLAIM_WINDOWS[claim] ?? claim, toFloat(headers[RATELIMIT_PREFIX + "reset"]));
  return rejected;
}

/** Zwraca przyczynę odrzucenia z `representative-claim` albo pusty tekst. */
function rejectionClaim(headers: LowerHeaders): string {
  if (overallStatus(headers) !== "rejected") return "";
  return (headers[RATELIMIT_PREFIX + "representative-claim"] ?? "").trim();
}

/** Zwraca true, gdy odrzucenie dotyczy modelu żądania, a nie limitu całego konta. */
function modelScopedRejection(headers: LowerHeaders): boolean {
  const rejected = rejectedWindows(headers);
  for (const window of rejected.keys()) if (ACCOUNT_WINDOWS.includes(window)) return false;
  const claim = rejectionClaim(headers);
  if (claim) return !(claim in CLAIM_WINDOWS);
  return rejected.size > 0;
}

// --- Wyznaczanie blokady ---
/** Zwraca okres blokady „unknown”: początkowy, podwajany przy kolejnych odrzuceniach, do limitu. */
function unknownSeconds(count: number, initial: number, max: number): number {
  return Math.min(initial * 2 ** Math.max(0, count), max);
}

/** Zwraca opis blokady w postaci ` typ: komunikat` albo pusty tekst. */
function errorDetail(errorType: string, errorMessage: string): string {
  if (!errorType && !errorMessage) return "";
  return ` ${errorType}: ${errorMessage}`.replace(/[: ]+$/, "");
}

/**
 * Wyznacza blokadę konta z kodu odpowiedzi, nagłówków limitu i treści błędu dostawcy. Kody z
 * `replaceCodes`: `permission_error` o organizacji daje „denied” (całe konto), inny
 * `permission_error` blokuje model żądania na okres domyślny, reszta daje „replace”. Pozostałe
 * odpowiedzi: termin odnowienia z dostawcy; okno 5h/7d blokuje całe konto, inne okno albo brak
 * danych o zużyciu blokuje tylko model.
 */
function exclusionFor(
  status: number,
  headers: LowerHeaders,
  now: number,
  model: string | null | undefined,
  unknownCount: number,
  options: ExclusionOptions = {},
): Exclusion {
  const replaceCodes = options.replaceCodes ?? [401, 403];
  const initial = options.unknownInitialSeconds ?? 60;
  const unknownMax = options.unknownMaxSeconds ?? 3600;
  const maxSeconds = options.maxSeconds ?? 35 * 86400;
  const errorType = options.errorType ?? "";
  const errorMessage = options.errorMessage ?? "";
  const detail = errorDetail(errorType, errorMessage);
  const modelName = model && model !== "-" ? model : "";
  if (replaceCodes.includes(status)) {
    if (errorType === "permission_error" && errorMessage.toLowerCase().includes("organization"))
      return { until: INFINITY, kind: "denied", model: "", window: null, reason: `http_${status}${detail}`, since: 0 };
    if (errorType === "permission_error" && modelName)
      return {
        until: now + unknownSeconds(unknownCount, initial, unknownMax),
        kind: "unknown",
        model: modelName,
        window: null,
        reason: `http_${status}${detail}`,
        since: 0,
      };
    return { until: INFINITY, kind: "replace", model: "", window: null, reason: `http_${status}${detail}`, since: 0 };
  }
  const retry = retryAfterUntil(headers, now);
  const rejected = new Map([...rejectedWindows(headers)].filter(([, reset]) => reset));
  const accountRejected = new Map([...rejected].filter(([window]) => ACCOUNT_WINDOWS.includes(window)));
  const chosen = accountRejected.size > 0 ? accountRejected : rejected;
  const unified = toFloat(headers[RATELIMIT_PREFIX + "reset"]);
  const claim = (headers[RATELIMIT_PREFIX + "representative-claim"] ?? "").trim();
  let window: string | null = null;
  const candidates: number[] = [];
  if (chosen.size > 0) {
    let best: [string, number] | undefined;
    for (const [name, reset] of chosen) if (reset !== undefined && (!best || reset > best[1])) best = [name, reset];
    if (best) {
      window = best[0];
      candidates.push(best[1]);
    }
  } else if (unified !== undefined && unified !== 0) {
    candidates.push(unified);
    window = CLAIM_WINDOWS[claim] ?? (claim || null);
  }
  if (retry !== undefined) {
    candidates.push(retry);
    window = window ?? "retry-after";
  }
  const until = candidates.length > 0 ? Math.max(...candidates) : undefined;
  const accountWide = usageConfirmed(headers) && !modelScopedRejection(headers);
  const scope = accountWide ? "" : modelName;
  const claimText = rejectionClaim(headers) ? ` claim=${rejectionClaim(headers)}` : "";
  if (until === undefined || until <= now)
    return {
      until: now + unknownSeconds(unknownCount, initial, unknownMax),
      kind: "unknown",
      model: scope,
      window: null,
      reason: `http_${status}${claimText}${detail}; response without reset time, default exclusion period`,
      since: 0,
    };
  return {
    until: Math.min(until, now + maxSeconds),
    kind: "limit",
    model: scope,
    window,
    reason: `http_${status}${claimText}${detail}`,
    since: 0,
  };
}

/**
 * Zwraca true, gdy dostawca odrzucił żądanie z powodu konta: kod z listy kodów blokujących albo
 * status limitu `rejected` przy kodzie od 400. Kod 400 i błędy serwera nie wykluczają konta.
 */
function providerRejection(status: number, headers: LowerHeaders, codes: readonly number[] = [401, 403, 429]): boolean {
  if (codes.includes(status)) return true;
  if (status < 400) return false;
  return Object.entries(headers).some(
    ([name, value]) => name.startsWith(RATELIMIT_PREFIX) && name.endsWith("status") && (value ?? "").trim().toLowerCase() === "rejected",
  );
}

/** Zwraca opis odrzucenia z nagłówków limitu dostawcy, bez treści odpowiedzi i bez tokenów. */
function rejectionReason(headers: LowerHeaders): string {
  const fields = [RATELIMIT_PREFIX + "status", RATELIMIT_PREFIX + "representative-claim"];
  const extra = Object.keys(headers)
    .filter((name) => name.startsWith(RATELIMIT_PREFIX) && !fields.includes(name) && (name.endsWith("-status") || name.endsWith("-reason")))
    .sort();
  const names = [...fields, ...extra, "retry-after"];
  const parts = names.filter((name) => headers[name]).map((name) => `${name.replace(RATELIMIT_PREFIX, "")}=${headers[name]}`);
  return parts.join(", ") || "response without rate-limit headers";
}

export {
  ACCOUNT_WINDOWS,
  CLAIM_WINDOWS,
  INFINITY,
  RATELIMIT_PREFIX,
  exclusionFor,
  modelScopedRejection,
  providerRejection,
  ratelimitWindows,
  rejectedWindows,
  rejectionClaim,
  rejectionReason,
  retryAfterUntil,
  usageConfirmed,
};
export type { Exclusion, ExclusionKind, ExclusionOptions, LowerHeaders, RateWindow };
