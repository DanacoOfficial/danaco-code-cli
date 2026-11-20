// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// -----------------------------------------------------------------------------
// Moduł: gateway/local/account-limits (sektor bramy Danaco Code).
// Odpowiedzialność: moduł mierzy zużycie limitów poszczególnych kont na podstawie nagłówków
//   odpowiedzi dostawcy i utrzymuje ich bieżący stan. Wynik pomiaru służy do równoważenia wyboru
//   konta oraz do prezentacji zużycia okien limitów na ekranie kont.
// Zależności: stałe, typy i procedury rozpoznawania nagłówków limitu z modułu wykluczania kont.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { ACCOUNT_WINDOWS, RATELIMIT_PREFIX, modelScopedRejection, ratelimitWindows, usageConfirmed, usingOverage } from "./exclusion.ts";
import type { LowerHeaders } from "./exclusion.ts";

/**
 * Stan konta wyprowadzony z odpowiedzi dostawcy: `ok` dla konta dostępnego, `limited` dla konta z
 * aktywnym limitem, `replace` dla konta wymagającego wymiany poświadczenia, `denied` dla trwałej
 * odmowy na poziomie organizacji oraz `error` dla stanu przejściowego, który nie jest utrwalany.
 */
type AccountState = "ok" | "limited" | "replace" | "denied" | "error";

/** Pojedyncze okno limitu: zużycie, termin odnowienia w sekundach epoki oraz status okna. */
interface WindowEntry {
  utilization?: number;
  reset?: number;
  status?: string;
}

/**
 * Limit dotyczący pojedynczego modelu: kod odpowiedzi, termin odnowienia w sekundach epoki albo jego
 * brak oraz chwila odczytu limitu.
 */
interface ModelLimit {
  http: number;
  reset: number | null;
  checked_at: number;
}

/**
 * Wpis ma te same nazwy pól co plik `timeout-accounts.json` bramy; terminy są w sekundach epoki.
 */
interface AccountEntry {
  http?: number;
  checked_at: number;
  state?: AccountState;
  error?: string;
  detail?: string;
  util_5h?: number | null;
  util_7d?: number | null;
  reset_5h?: number | null;
  reset_7d?: number | null;
  claim?: string | null;
  windows?: Record<string, WindowEntry>;
  reset?: number | null;
  source?: string;
  model_limits?: Record<string, ModelLimit>;
  overage?: boolean;
}

function fraction(headers: LowerHeaders, name: string): number | null {
  const value = Number.parseFloat(headers[RATELIMIT_PREFIX + name] ?? "");
  return Number.isFinite(value) ? Math.round(value * 10000) / 10000 : null;
}

function epoch(headers: LowerHeaders, name: string): number | null {
  const value = Number.parseFloat(headers[RATELIMIT_PREFIX + name] ?? "");
  return Number.isFinite(value) ? Math.trunc(value) : null;
}

/**
 * Inny `permission_error` niż odmowa organizacji dotyczy jednego modelu i dlatego nie zmienia
 * stanu konta. Kody 400 i 5xx dają stan `error`, który nie jest zapisywany.
 */
function evaluateResponse(
  status: number,
  headers: LowerHeaders,
  now: number,
  replaceCodes: readonly number[] = [401, 403],
  error: readonly [string, string] = ["", ""],
): AccountEntry {
  const entry: AccountEntry = { http: status, checked_at: Math.trunc(now) };
  if (error[0] || error[1]) entry.error = `${error[0]}: ${error[1]}`.replace(/^[: ]+|[: ]+$/g, "");
  if (replaceCodes.includes(status)) {
    const organization = error[0] === "permission_error" && error[1].toLowerCase().includes("organization");
    entry.state = organization ? "denied" : error[0] === "permission_error" ? "error" : "replace";
    return entry;
  }
  const windows: Record<string, WindowEntry> = {};
  for (const [name, window] of ratelimitWindows(headers)) {
    const copy: WindowEntry = {};
    if (window.utilization !== undefined) copy.utilization = Math.round(window.utilization * 10000) / 10000;
    if (window.reset !== undefined) copy.reset = Math.trunc(window.reset);
    if (window.status !== undefined) copy.status = window.status;
    windows[name] = copy;
  }
  Object.assign(entry, {
    util_5h: fraction(headers, "5h-utilization"),
    util_7d: fraction(headers, "7d-utilization"),
    reset_5h: epoch(headers, "5h-reset"),
    reset_7d: epoch(headers, "7d-reset"),
    claim: headers[RATELIMIT_PREFIX + "representative-claim"] ?? null,
    windows,
    ...(usingOverage(headers) && { overage: true }),
  });
  const rejected = Object.values(windows).filter((window) => window.status === "rejected");
  const overall = (headers[RATELIMIT_PREFIX + "status"] ?? "").toLowerCase() === "rejected";
  if (status === 429 || rejected.length > 0 || overall) {
    entry.state = "limited";
    const resets = rejected.map((window) => window.reset).filter((reset): reset is number => Boolean(reset));
    let renewal = resets.length > 0 ? Math.max(...resets) : epoch(headers, "reset");
    const retry = headers["retry-after"] ?? "";
    if (renewal === null && /^\d+$/.test(retry)) renewal = Math.trunc(now) + Number(retry);
    entry.reset = renewal;
  } else if (status === 200) {
    entry.state = "ok";
    entry.reset = epoch(headers, "reset");
  } else {
    entry.state = "error";
    entry.detail = `http_${status}`;
  }
  return entry;
}

/**
 * Okno, którego termin odnowienia minął, ma zużycie 0. Okna dotyczące tylko części modeli nie
 * wpływają na wybór konta dla pozostałych modeli, dlatego liczą się wyłącznie okna 5h i 7d.
 */
function utilization(entry: AccountEntry, now: number): number | undefined {
  const windows: Record<string, WindowEntry> = {};
  for (const [name, window] of Object.entries(entry.windows ?? {})) if (ACCOUNT_WINDOWS.includes(name)) windows[name] = window;
  for (const name of ACCOUNT_WINDOWS) {
    const value = name === "5h" ? entry.util_5h : entry.util_7d;
    const reset = name === "5h" ? entry.reset_5h : entry.reset_7d;
    if (value !== undefined && value !== null && !(name in windows)) windows[name] = reset === null || reset === undefined ? { utilization: value } : { utilization: value, reset };
  }
  const values: number[] = [];
  for (const window of Object.values(windows)) {
    if (window.utilization === undefined) continue;
    values.push(window.reset !== undefined && window.reset <= now ? 0 : window.utilization);
  }
  return values.length > 0 ? Math.max(...values) : undefined;
}

/**
 * Stan jest prowadzony wyłącznie z odpowiedzi na żądania użytkownika. Zapytania kontrolne nie są
 * wysyłane: na kontach wspólnych odpowiedź 401 albo 403 wyklucza konto dla wszystkich sesji,
 * więc Code CLI nie wysyła żądań, o które użytkownik nie prosił.
 */
class AccountLimitsState {
  readonly #replaceCodes: readonly number[];
  readonly #clock: () => number;
  readonly #accounts = new Map<string, AccountEntry>();

  /**
   * Tworzy rejestr stanu limitów kont. Zbiór kodów wymiany poświadczenia oraz źródło czasu mają
   * wartości domyślne i mogą zostać podstawione, co jest wykorzystywane w testach.
   *
   * @param replaceCodes Kody odpowiedzi uznawane za wymagające wymiany poświadczenia.
   * @param clock Źródło czasu zwracające bieżącą chwilę w sekundach od epoki uniksowej.
   */
  constructor(replaceCodes: readonly number[] = [401, 403], clock: () => number = () => Date.now() / 1000) {
    this.#replaceCodes = replaceCodes;
    this.#clock = clock;
  }

  /**
   * Odrzucenie bez danych o zużyciu albo tylko w oknie innym niż 5h i 7d dotyczy modelu żądania i
   * trafia do `model_limits`; stan konta zostaje wtedy bez blokady.
   */
  recordResponse(
    account: string | undefined,
    status: number,
    headers: LowerHeaders,
    source: string,
    model?: string | null,
    error: readonly [string, string] = ["", ""],
  ): AccountEntry | undefined {
    if (!account) return undefined;
    const now = this.#clock();
    let entry = evaluateResponse(status, headers, now, this.#replaceCodes, error);
    if (entry.state === "error") return undefined;
    entry.source = source;
    const noUsage = !usageConfirmed(headers);
    const modelOnly = Boolean(model && model !== "-") && entry.state === "limited" && (noUsage || modelScopedRejection(headers));
    const old = this.#accounts.get(account);
    const limits: Record<string, ModelLimit> = {};
    for (const [name, limit] of Object.entries(old?.model_limits ?? {})) if (name !== model && (limit.reset ?? 0) > now) limits[name] = limit;
    if (modelOnly && model) {
      limits[model] = { http: status, reset: entry.reset ?? null, checked_at: entry.checked_at };
      if (noUsage) entry = old ? { ...old, model_limits: limits } : { checked_at: 0, source, model_limits: limits };
      else {
        entry.state = "ok";
        entry.model_limits = limits;
        delete entry.reset;
      }
    } else if (Object.keys(limits).length > 0) entry.model_limits = limits;
    this.#accounts.set(account, entry);
    return entry;
  }

  /** Stan overage z ostatniej zapisanej odpowiedzi konta. */
  usingOverage(account: string): boolean {
    return this.#accounts.get(account)?.overage === true;
  }

  /**
   * Usuwa zapisany stan limitów wskazanego konta.
   *
   * @param account Nazwa konta, którego stan jest usuwany.
   * @remarks Procedura modyfikuje stan wewnętrzny rejestru.
   */
  forget(account: string): void {
    this.#accounts.delete(account);
  }

  /**
   * Zwraca bieżące zużycie każdego konta wyznaczone na podstawie jego okien limitów, z uwzględnieniem
   * terminów odnowienia obowiązujących w chwili wywołania.
   *
   * @returns Mapa kont na wartość zużycia albo `undefined`, gdy zużycia nie można ustalić.
   */
  utilizations(): Record<string, number | undefined> {
    const now = this.#clock();
    const result: Record<string, number | undefined> = {};
    for (const [account, entry] of this.#accounts) result[account] = utilization(entry, now);
    return result;
  }

  /** Zużycie okien w postaci pola `usage_window` ekranu kont; okno po odnowieniu ma wartość 0. */
  usageWindow(account: string): { "5h": number | null; "7d": number | null } {
    const entry = this.#accounts.get(account);
    const now = this.#clock();
    const value = (util: number | null | undefined, reset: number | null | undefined): number | null =>
      util === undefined || util === null ? null : reset !== undefined && reset !== null && reset <= now ? 0 : util;
    return { "5h": value(entry?.util_5h, entry?.reset_5h), "7d": value(entry?.util_7d, entry?.reset_7d) };
  }

  /**
   * Zwraca niezależną kopię bieżącego stanu wszystkich kont, aby warstwa wywołująca mogła odczytać
   * stan bez ryzyka modyfikacji danych wewnętrznych rejestru.
   *
   * @returns Mapa kont na głębokie kopie ich wpisów stanu.
   */
  snapshot(): Record<string, AccountEntry> {
    return Object.fromEntries([...this.#accounts].map(([account, entry]) => [account, structuredClone(entry)]));
  }
}

export { AccountLimitsState, evaluateResponse, utilization };
export type { AccountEntry, AccountState, ModelLimit, WindowEntry };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
