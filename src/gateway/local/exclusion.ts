// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// -----------------------------------------------------------------------------
// Moduł: gateway/local/exclusion (sektor bramy Danaco Code).
// Odpowiedzialność: moduł wyznacza blokadę konta — jej rodzaj, zakres oraz termin — na podstawie
//   kodu odpowiedzi, nagłówków limitu i opisu błędu dostawcy po odrzuceniu żądania. Kod należący do
//   zbioru kodów wymiany poświadczenia (domyślnie 401 oraz 403) blokuje całe konto bezterminowo, a
//   blokadę tę zdejmuje wyłącznie wymiana poświadczenia; z tego powodu na konta współdzielone nie
//   należy kierować żądań próbnych.
// Zależności: brak zależności zewnętrznych.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

/** Wspólny przedrostek nagłówków limitu zwracanych przez dostawcę. */
const RATELIMIT_PREFIX = "anthropic-ratelimit-unified-";
/** Okna limitu całego konta; odrzucenie w innym oknie dotyczy tylko modelu żądania. */
const ACCOUNT_WINDOWS: readonly string[] = ["5h", "7d"];
/** Przyczyny odrzucenia z nagłówka `representative-claim` odpowiadające oknom konta. */
const CLAIM_WINDOWS: Readonly<Record<string, string>> = { five_hour: "5h", seven_day: "7d" };
/** Wartość oznaczająca blokadę bezterminową, czyli brak terminu zdjęcia blokady konta. */
const INFINITY = Number.POSITIVE_INFINITY;

/** Zwraca okno konta dla przyczyny odrzucenia; nazwa spoza tabeli, także nazwa z prototypu obiektu, daje `undefined`. */
function claimWindow(claim: string): string | undefined {
  return Object.hasOwn(CLAIM_WINDOWS, claim) ? CLAIM_WINDOWS[claim] : undefined;
}

/** Mapa nagłówków odpowiedzi o nazwach sprowadzonych do małych liter. */
type LowerHeaders = Readonly<Record<string, string | undefined>>;

/**
 * Rodzaj blokady konta: `limit` dla blokady terminowej wynikającej z limitu, `unknown` dla blokady
 * o okresie domyślnym przy braku terminu odnowienia, `replace` dla blokady bezterminowej wymagającej
 * wymiany poświadczenia oraz `denied` dla trwałej odmowy na poziomie organizacji.
 */
type ExclusionKind = "limit" | "unknown" | "replace" | "denied";

/** Okno limitu odczytane z nagłówków: zużycie, termin odnowienia i status. */
interface RateWindow {
  utilization?: number;
  reset?: number;
  status?: string;
}

/** Pusty tekst w polu modelu oznacza blokadę całego konta. */
interface Exclusion {
  until: number;
  kind: ExclusionKind;
  model: string;
  window: string | null;
  reason: string;
  since: number;
}

/**
 * Zestaw parametrów konfigurujących wyznaczanie blokady. Pole `replaceCodes` określa kody wymiany
 * poświadczenia, pola `unknownInitialSeconds` oraz `unknownMaxSeconds` okres blokady o typie
 * nieznanym i jego górne ograniczenie, pole `maxSeconds` górne ograniczenie blokady terminowej, a
 * pola `errorType` oraz `errorMessage` opis błędu dostawcy włączany do uzasadnienia blokady.
 */
interface ExclusionOptions {
  replaceCodes?: readonly number[];
  unknownInitialSeconds?: number;
  unknownMaxSeconds?: number;
  maxSeconds?: number;
  errorType?: string;
  errorMessage?: string;
}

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

/** Limit odrzucony przy dozwolonym rozliczeniu ponad limit oznacza pracę w trybie overage. */
function usingOverage(headers: LowerHeaders): boolean {
  const overage = (headers[RATELIMIT_PREFIX + "overage-status"] ?? "").trim().toLowerCase();
  return overallStatus(headers) === "rejected" && (overage === "allowed" || overage === "allowed_warning");
}

/**
 * Rozstrzyga, czy nagłówki potwierdzają zużycie limitu. Potwierdzeniem jest status ogólny
 * `rejected` albo obecność okna z określonym zużyciem lub statusem `rejected`.
 *
 * @param headers Nagłówki odpowiedzi o nazwach sprowadzonych do małych liter.
 * @returns Wartość logiczna informująca, czy zużycie limitu zostało potwierdzone.
 */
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
  if (claim) rejected.set(claimWindow(claim) ?? claim, toFloat(headers[RATELIMIT_PREFIX + "reset"]));
  return rejected;
}

/**
 * Zwraca treść pola `representative-claim` opisującego reprezentatywną przyczynę odrzucenia, jeżeli
 * status ogólny limitu wskazuje odrzucenie; w przeciwnym razie zwraca tekst pusty.
 *
 * @param headers Nagłówki odpowiedzi o nazwach sprowadzonych do małych liter.
 * @returns Treść przyczyny odrzucenia albo tekst pusty.
 */
function rejectionClaim(headers: LowerHeaders): string {
  if (overallStatus(headers) !== "rejected") return "";
  return (headers[RATELIMIT_PREFIX + "representative-claim"] ?? "").trim();
}

/**
 * Rozstrzyga, czy odrzucenie dotyczy wyłącznie modelu żądania, a nie całego konta. Odrzucenie w
 * oknie konta wyklucza zakres modelu; przy braku okien decyduje obecność i rozpoznawalność
 * reprezentatywnej przyczyny odrzucenia.
 *
 * @param headers Nagłówki odpowiedzi o nazwach sprowadzonych do małych liter.
 * @returns Wartość logiczna informująca, czy odrzucenie ma zakres modelu.
 */
function modelScopedRejection(headers: LowerHeaders): boolean {
  const rejected = rejectedWindows(headers);
  for (const window of rejected.keys()) if (ACCOUNT_WINDOWS.includes(window)) return false;
  const claim = rejectionClaim(headers);
  if (claim) return claimWindow(claim) === undefined;
  return rejected.size > 0;
}

/**
 * Zwraca okres blokady „unknown”: początkowy, podwajany przy kolejnych odrzuceniach, do limitu.
 */
function unknownSeconds(count: number, initial: number, max: number): number {
  return Math.min(initial * 2 ** Math.max(0, count), max);
}

function errorDetail(errorType: string, errorMessage: string): string {
  if (!errorType && !errorMessage) return "";
  return ` ${errorType}: ${errorMessage}`.replace(/[: ]+$/, "");
}

/**
 * Wyznacza blokadę konta z kodu odpowiedzi, nagłówków limitu i błędu dostawcy.
 * Dla kodów z `replaceCodes` błąd `permission_error` z organizacją blokuje konto stanem „denied”, błąd z modelem
 * blokuje model na okres domyślny, a pozostałe błędy dają stan „replace”. Dla pozostałych kodów termin odnowienia
 * pochodzi od dostawcy: okno 5h albo 7d blokuje konto, a okno węższe albo jego brak blokuje model.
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
    window = claimWindow(claim) ?? (claim || null);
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

/**
 * Składa czytelne uzasadnienie odrzucenia z istotnych nagłówków limitu, uwzględniając status ogólny,
 * reprezentatywną przyczynę, dodatkowe pola statusu i przyczyny poszczególnych okien oraz nagłówek
 * `retry-after`. Brak nagłówków limitu zwraca odpowiedni komunikat zastępczy.
 *
 * @param headers Nagłówki odpowiedzi o nazwach sprowadzonych do małych liter.
 * @returns Tekstowe uzasadnienie odrzucenia przeznaczone do wpisu dziennika.
 */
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
  usingOverage,
};
export type { Exclusion, ExclusionKind, ExclusionOptions, LowerHeaders, RateWindow };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
