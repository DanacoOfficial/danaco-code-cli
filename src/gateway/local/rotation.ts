// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// -----------------------------------------------------------------------------
// Moduł: gateway/local/rotation (sektor bramy Danaco Code).
// Odpowiedzialność: moduł wybiera konto dla każdego żądania kierowanego do dostawcy oraz przechodzi
//   do kolejnego konta po odrzuceniu żądania z przyczyny leżącej po stronie konta, aż do upływu
//   dopuszczalnego czasu wyboru. Code CLI kieruje żądania bezpośrednio do dostawcy, bez osobnego
//   procesu bramy, dlatego moduł udostępnia funkcję fetch stosowaną przez klienta interfejsu API.
// Zależności: typy i procedury sektora SDK oraz pamięci podręcznej zużycia, a także moduły sektora
//   bramy odpowiedzialne za rejestr kont, pulę, wykluczanie, nagłówki, licznik, dziennik oraz odczyt
//   informacji o żądaniu.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import type { FetchFunction } from "../../sdk/middleware.ts";
import type { Usage } from "../../sdk/types.ts";
import { mergeUsageFrame } from "../../cache/usage.ts";
import type { AccountLimitsState } from "./account-limits.ts";
import type { AccountRegistry } from "./accounts.ts";
import { providerRejection, rejectionReason } from "./exclusion.ts";
import type { LowerHeaders } from "./exclusion.ts";
import { filterResponseHeaders, sanitizeRequestHeaders } from "./headers.ts";
import type { SanitizeOptions } from "./headers.ts";
import type { UsageLedger } from "./ledger.ts";
import type { LimitsLog, RequestLog } from "./log.ts";
import { isoTime, systemEvent } from "./log.ts";
import type { AccountPool, RequestRole } from "./pool.ts";
import { aliasResponseStream, providerError, requestModel, requestShape, rewriteModelInPlace } from "./request-info.ts";

/** Przedrostki aliasu modelu: przedrostek klienta i odpowiadający mu przedrostek dostawcy, zamieniany wyłącznie w żądaniu do dostawcy. */
interface ModelAlias {
  clientPrefix: string;
  upstreamPrefix: string;
}

/**
 * Zestaw parametrów konfigurujących funkcję fetch z wyborem konta. Obejmuje opcjonalny alias nazwy
 * modelu, reguły porządkowania nagłówków żądania i odpowiedzi, obowiązkowy rejestr kont, pulę oraz
 * grupę sesji, a także opcjonalne role żądania, identyfikator sesji, pomiar limitów, licznik zużycia,
 * dzienniki, zbiór kodów stanu uznawanych za odrzucenie konta, limity czasowe wyboru oraz punkty
 * rozszerzenia umożliwiające podstawienie funkcji sieciowej, źródła czasu, procedury oczekiwania i
 * odbiorcy zdarzeń. Pola opcjonalne przyjmują wartości domyślne w procedurze tworzącej funkcję.
 */
interface RotationOptions {
  modelAlias?: ModelAlias;
  requestHeaders?: SanitizeOptions;
  responseHeadersAllowed?: readonly string[];
  registry: AccountRegistry;
  pool: AccountPool;
  group: string;
  role?: RequestRole;
  session?: string;
  limits?: AccountLimitsState;
  ledger?: UsageLedger;
  requestLog?: RequestLog;
  limitsLog?: LimitsLog;
  excludingStatusCodes?: readonly number[];
  rotationMaxSeconds?: number;
  unknownResetMaxSeconds?: number;
  fetch?: FetchFunction;
  clock?: () => number;
  sleep?: (ms: number) => Promise<void>;
  events?: (line: string) => void;
}

const USAGE_SCAN_LIMIT = 1 << 20;
const ERROR_READ_LIMIT = 4096;

function lowered(headers: Headers): Record<string, string> {
  const result: Record<string, string> = {};
  headers.forEach((value, name) => {
    result[name.toLowerCase()] = value;
  });
  return result;
}

/** Odpowiedź ma kształt błędu dostawcy, żeby klient API potraktował ją jak odpowiedź odmowną. */
function errorResponse(status: number, type: string, message: string, retryAfterSeconds?: number): Response {
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (retryAfterSeconds !== undefined) headers["retry-after"] = String(retryAfterSeconds);
  return new Response(JSON.stringify({ type: "error", error: { type, message } }), { status, headers });
}

/**
 * Zużycie odczytuje się z pola `usage` odpowiedzi JSON albo ze zdarzeń `message_start` i
 * `message_delta` strumienia; klatki scala `mergeUsageFrame` (maksimum liczników wejścia i cache).
 * Odczyt kończy się po 1 MiB, bo zużycie jest na początku i na końcu strumienia.
 */
class UsageScanner {
  readonly #streaming: boolean;
  readonly #decoder = new TextDecoder();
  #buffer = "";
  #scanned = 0;
  #usage: Record<string, unknown> | undefined;

  /**
   * Tworzy skaner zużycia dostosowany do rodzaju odpowiedzi. Obecność typu zawartości
   * `text/event-stream` włącza tryb strumieniowy, w którym zużycie odczytywane jest ze zdarzeń
   * kolejnych wierszy; w przeciwnym razie zużycie odczytywane jest z pełnej treści odpowiedzi JSON.
   *
   * @param contentType Wartość nagłówka typu zawartości odpowiedzi.
   */
  constructor(contentType: string) {
    this.#streaming = contentType.includes("text/event-stream");
  }

  /**
   * Przetwarza kolejny fragment treści odpowiedzi, dołączając go do bufora i aktualizując odczyt
   * zużycia. W trybie strumieniowym procedura rozpoznaje zdarzenia w kompletnych wierszach, a odczyt
   * zostaje wstrzymany po przekroczeniu progu przeskanowanych bajtów, ponieważ dane o zużyciu
   * występują na początku oraz na końcu strumienia.
   *
   * @param chunk Fragment treści odpowiedzi w postaci tablicy bajtów.
   */
  push(chunk: Uint8Array): void {
    if (this.#scanned > USAGE_SCAN_LIMIT) return;
    this.#scanned += chunk.byteLength;
    this.#buffer += this.#decoder.decode(chunk, { stream: true });
    if (!this.#streaming) return;
    const lines = this.#buffer.split("\n");
    this.#buffer = lines.pop() ?? "";
    for (const line of lines) if (line.startsWith("data:")) this.#event(line.slice(5).trim());
  }

  #event(text: string): void {
    let data: { type?: string; message?: { usage?: Record<string, unknown> }; usage?: Record<string, unknown> };
    try {
      data = JSON.parse(text) as typeof data;
    } catch {
      return;
    }
    if (data.type === "message_start" && data.message?.usage) this.#usage = { ...data.message.usage };
    if (data.type === "message_delta" && data.usage) this.#usage = { ...mergeUsageFrame((this.#usage ?? {}) as unknown as Usage, data.usage as Partial<Usage>) };
  }

  /**
   * Zwraca odczytane dane o zużyciu. W trybie strumieniowym zwracany jest stan złożony ze zdarzeń,
   * a w trybie nieszumieniowym dane są odczytywane z pola `usage` buforowanej treści odpowiedzi.
   *
   * @returns Mapa liczników zużycia albo wartość `undefined`, gdy danych nie udało się odczytać.
   */
  result(): Record<string, unknown> | undefined {
    if (this.#streaming) return this.#usage;
    try {
      const data = JSON.parse(this.#buffer) as { usage?: Record<string, unknown> };
      return data.usage;
    } catch {
      return undefined;
    }
  }
}

/**
 * Zwraca funkcję fetch dla klienta API, która dla każdej próby wybiera konto, podstawia jego
 * poświadczenie i po odrzuceniu z powodu konta przechodzi do następnego, aż do limitu czasu
 * wyboru. Pierwszeństwo ma aktywne konto grupy sesji; pula wybiera inne konto tylko wtedy, gdy
 * aktywne jest zablokowane albo już użyte w tym żądaniu.
 */
function createRotatingFetch(options: RotationOptions): FetchFunction {
  const send = options.fetch ?? ((url: string, init: RequestInit) => fetch(url, init));
  const clock = options.clock ?? (() => Date.now() / 1000);
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const role = options.role ?? "main";
  const codes = options.excludingStatusCodes ?? [401, 403, 429];
  const rotationMax = options.rotationMaxSeconds ?? 120;
  const unknownMax = options.unknownResetMaxSeconds ?? 3600;
  const events = options.events ?? ((line: string) => systemEvent(line));
  const { registry, pool } = options;

  const pick = (model: string, tried: ReadonlySet<string>): string | undefined => {
    const utilizations = options.limits?.utilizations() ?? {};
    return registry.select(options.group, {
      model,
      role,
      rotate: true,
      tried,
      utilizations,
      ...(options.session !== undefined && { session: options.session }),
    });
  };

  const unavailable = async (model: string, remaining: number): Promise<Response | "retry"> => {
    const accounts = pool.accounts();
    if (accounts.length === 0) return errorResponse(503, "api_error", "No model account is configured. Retry later.");
    const nearest = pool.nextReturn(model, accounts);
    const now = clock();
    const available = pool.order(role, options.session, model, options.limits?.utilizations() ?? {}).length > 0;
    if (available && remaining > 0) return "retry";
    if (nearest !== undefined && nearest - now >= 0 && nearest - now < remaining) {
      await sleep(Math.max(0.05, nearest - now + 0.05) * 1000);
      return "retry";
    }
    if (available) {
      const seconds = nearest !== undefined ? Math.max(1, Math.ceil(nearest - now)) : 1;
      events(`account selection stopped: time_limit=${rotationMax} s, model=${model}`);
      return errorResponse(429, "rate_limit_error", "Selecting a model account took too long. Retry after the time given in the Retry-After header.", seconds);
    }
    if (nearest === undefined) {
      events(`all accounts wait for a new login: model=${model}`);
      return errorResponse(503, "overloaded_error", "No model account is usable. Retry after the time given in the Retry-After header.", Math.trunc(unknownMax));
    }
    options.limitsLog?.write({ event: "all_excluded", model, until: nearest, reason: `All model accounts reached a limit; nearest renewal: ${isoTime(nearest)}.` });
    events(`all accounts at limit: renewal=${isoTime(nearest)}, model=${model}`);
    return errorResponse(429, "rate_limit_error", `All model accounts reached a limit. Retry after ${isoTime(nearest)}.`, Math.max(1, Math.ceil(nearest - now)));
  };

  const track = (response: Response, account: string, model: string, started: number, url: string, method: string): Response => {
    let released = false;
    const release = (): void => {
      if (released) return;
      released = true;
      pool.release(account);
      const usage = scanner.result();
      options.ledger?.record(account, usage, model);
      options.requestLog?.write({
        role,
        session: options.session ?? null,
        account,
        model,
        method,
        path: new URL(url).pathname,
        status: response.status,
        duration_ms: Math.round((clock() - started) * 1000),
        input_tokens: (usage?.["input_tokens"] as number | undefined) ?? null,
        output_tokens: (usage?.["output_tokens"] as number | undefined) ?? null,
        cache_read_input_tokens: (usage?.["cache_read_input_tokens"] as number | undefined) ?? null,
        cache_creation_input_tokens: (usage?.["cache_creation_input_tokens"] as number | undefined) ?? null,
      });
    };
    const scanner = new UsageScanner(response.headers.get("content-type") ?? "");
    if (!response.body) {
      release();
      return response;
    }
    const body = response.body.pipeThrough(
      new TransformStream<Uint8Array, Uint8Array>({
        transform(chunk, controller) {
          scanner.push(chunk);
          controller.enqueue(chunk);
        },
        flush() {
          release();
        },
      }),
    );
    const reader = body.getReader();
    const wrapped = new ReadableStream<Uint8Array>({
      async pull(controller) {
        const { done, value } = await reader.read();
        if (done) controller.close();
        else controller.enqueue(value);
      },
      async cancel(reason) {
        release();
        await reader.cancel(reason);
      },
    });
    return new Response(wrapped, { status: response.status, statusText: response.statusText, headers: response.headers });
  };

  const alias = options.modelAlias?.clientPrefix && options.modelAlias.upstreamPrefix ? options.modelAlias : undefined;

  /** Nagłówki dla klienta i odwrócony alias w treści; treść z kodowaniem pozostaje bez zmian. */
  const present = (response: Response): Response => {
    const encoding = (response.headers.get("content-encoding") ?? "identity").toLowerCase();
    const rewrite = alias !== undefined && response.body !== null && encoding === "identity";
    if (!rewrite && !options.responseHeadersAllowed) return response;
    const headers = options.responseHeadersAllowed ? filterResponseHeaders(response.headers, options.responseHeadersAllowed) : new Headers(response.headers);
    if (rewrite) headers.delete("content-length");
    const body =
      rewrite && alias && response.body
        ? aliasResponseStream(response.body, alias.upstreamPrefix, alias.clientPrefix, (response.headers.get("content-type") ?? "").includes("text/event-stream"))
        : response.body;
    return new Response(body, { status: response.status, statusText: response.statusText, headers });
  };

  return async (url: string, init: RequestInit): Promise<Response> => {
    const bodyBytes = typeof init.body === "string" ? new TextEncoder().encode(init.body) : init.body instanceof Uint8Array ? init.body : undefined;
    const bodyText = bodyBytes ? new TextDecoder().decode(bodyBytes) : "";
    const model = requestModel(bodyText);
    const outgoing = alias && bodyBytes ? rewriteModelInPlace(bodyBytes, alias.clientPrefix, alias.upstreamPrefix) : undefined;
    const tried = new Set<string>();
    const refreshed = new Set<string>();
    const started = clock();
    const method = (init.method ?? "GET").toUpperCase();
    pool.touchMain(options.session);
    for (;;) {
      if (init.signal?.aborted) throw init.signal.reason ?? new DOMException("The operation was aborted.", "AbortError");
      const remaining = rotationMax - (clock() - started);
      const account = remaining > 0 ? pick(model, tried) : undefined;
      if (account === undefined) {
        const outcome = await unavailable(model, remaining);
        if (outcome !== "retry") return outcome;
        tried.clear();
        continue;
      }
      tried.add(account);
      const credential = registry.credential(account);
      if (!credential) continue;
      const headers = options.requestHeaders ? sanitizeRequestHeaders(new Headers(init.headers), options.requestHeaders) : new Headers(init.headers);
      if (alias) headers.set("accept-encoding", "identity");
      headers.delete("authorization");
      headers.delete("x-api-key");
      if (credential.kind === "apiKey") headers.set("x-api-key", credential.apiKey);
      else if (credential.kind === "apiKeyHelper") {
        const apiKey = await credential.helper.getKey();
        if (!apiKey) continue;
        headers.set("x-api-key", apiKey);
      } else headers.set("authorization", `Bearer ${await credential.provider.getToken()}`);
      pool.acquire(account);
      let response: Response;
      try {
        response = await send(url, { ...init, headers, ...(outgoing !== undefined && { body: outgoing }) });
      } catch (error) {
        pool.release(account);
        throw error;
      }
      const lower: LowerHeaders = lowered(response.headers);
      if (!providerRejection(response.status, lower, codes)) {
        options.limits?.recordResponse(account, response.status, lower, "traffic", model);
        pool.accepted(account, role, options.session);
        return present(track(response, account, model, started, url, method));
      }
      pool.release(account);
      const errorText = (await response.text().catch(() => "")).slice(0, ERROR_READ_LIMIT);
      const error = providerError(errorText);
      if (response.status === 401 && credential.kind === "token" && credential.provider.source === "credentials-store" && !refreshed.has(account)) {
        refreshed.add(account);
        credential.provider.invalidate();
        tried.delete(account);
        continue;
      }
      options.limits?.recordResponse(account, response.status, lower, "traffic", model, error);
      const exclusion = pool.reject(account, response.status, lower, model, error);
      options.limitsLog?.write({
        event: exclusion.kind === "replace" || exclusion.kind === "denied" ? exclusion.kind : "excluded",
        account,
        model: exclusion.model || null,
        window: exclusion.window,
        until: Number.isFinite(exclusion.until) ? exclusion.until : null,
        reason: exclusion.reason,
      });
      const until = Number.isFinite(exclusion.until) ? `, exclusion_until=${isoTime(exclusion.until)}` : "";
      events(
        `request rejected: ${account}, status=${response.status}, role=${role}, model=${model}, exclusion=${exclusion.kind}${until}, ` +
          `bytes=${bodyBytes?.byteLength ?? 0}, ${requestShape(bodyText)}, reason=${rejectionReason(lower)}`,
      );
    }
  };
}

export { UsageScanner, createRotatingFetch };
export type { ModelAlias, RotationOptions };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
