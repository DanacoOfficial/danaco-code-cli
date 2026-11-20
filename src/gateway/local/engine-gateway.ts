// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// -----------------------------------------------------------------------------
// Moduł: gateway/local/engine-gateway (sektor bramy Danaco Code).
// Odpowiedzialność: moduł składa funkcje sektora bramy w jedną spójną całość udostępnianą dla Code
//   CLI, dzięki czemu produkt działa bez osobnego procesu bramy. Złożenie obejmuje rejestr kont,
//   pulę, limity, pomiar zużycia, dzienniki oraz funkcję fetch kierowaną do dostawcy i stosowaną
//   przez klienta interfejsu API.
// Zależności: procedury systemowe i konfiguracji, typy sektora uwierzytelniania i SDK oraz moduły
//   składowe sektora bramy odpowiedzialne za pomiar limitów, konfigurację kont, rejestr, odczyt
//   konfiguracji, licznik zużycia, limity żądań, dzienniki, pulę oraz funkcję fetch z wyborem konta.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { defineGroup, readGroup } from "../../config/index.ts";
import type { EnvSource } from "../../config/index.ts";
import type { ResolvedAuth } from "../../auth/sources.ts";
import type { SectorKeys } from "../../sdk/keys.ts";
import type { FetchFunction } from "../../sdk/middleware.ts";
import { AccountLimitsState } from "./account-limits.ts";
import { accountsDirectory, createAccountRegistry } from "./account-setup.ts";
import type { AccountRegistry } from "./accounts.ts";
import { readGatewayKeys } from "./keys.ts";
import type { GatewayKeys } from "./keys.ts";
import { UsageLedger } from "./ledger.ts";
import { ClientLimits } from "./limits.ts";
import { LimitsLog, RequestLog } from "./log.ts";
import { AccountPool } from "./pool.ts";
import type { RequestRole } from "./pool.ts";
import { createRotatingFetch } from "./rotation.ts";

/**
 * Pusty adres serwera proxy oznacza połączenie bezpośrednie; środowisko uruchomieniowe i tak
 * respektuje zmienne HTTPS_PROXY i NO_PROXY, więc zmienna jest potrzebna tylko wtedy, gdy ruch
 * Code CLI ma iść przez inny serwer proxy niż reszta procesów.
 */
const EGRESS = defineGroup("API_GATEWAY", {
  EGRESS_PROXY_URL: { kind: "optional" },
  ROTATION_ENABLED: { kind: "boolean", fallback: true },
});

/**
 * Złożenie funkcji sektora bramy udostępniane warstwie wywołującej. Obejmuje konfigurację, rejestr
 * kont, pulę, pomiar limitów, limity żądań klienta, licznik zużycia, dzienniki żądań i limitów,
 * funkcję fetch kierowaną do dostawcy oraz katalog stanu, a także metodę odczytu zużycia okien konta
 * i metodę zamknięcia zwalniającą zasoby.
 */
interface EngineGateway {
  keys: GatewayKeys;
  registry: AccountRegistry;
  pool: AccountPool;
  limits: AccountLimitsState;
  clientLimits: ClientLimits;
  ledger: UsageLedger;
  requestLog: RequestLog;
  limitsLog: LimitsLog;
  fetch: FetchFunction;
  directory: string;
  usageWindow(account: string): { "5h": number | null; "7d": number | null };
  close(): void;
}

/**
 * Zestaw parametrów tworzenia złożenia funkcji bramy. Pole `env` dostarcza źródło zmiennych
 * środowiskowych, pole `keys` konfigurację sektora, pole `auth` opcjonalne rozstrzygnięte
 * poświadczenie ze środowiska, pole `group` nazwę grupy sesji, pole `role` rolę żądania, pole
 * `session` identyfikator sesji, pole `home` katalog domowy, a pole `fetch` opcjonalną funkcję
 * sieciową zastępującą funkcję domyślną.
 */
interface EngineGatewayOptions {
  env: EnvSource;
  keys: SectorKeys;
  auth: ResolvedAuth | null;
  group: string;
  role?: RequestRole;
  session?: string;
  home?: string;
  fetch?: FetchFunction;
}

/**
 * Miejsce w limicie żądań równoległych jest zwalniane dopiero po odczycie albo porzuceniu treści
 * odpowiedzi, bo strumień odpowiedzi zajmuje połączenie z dostawcą tak samo jak oczekiwanie na
 * nią.
 */
function holdUntilDone(response: Response, release: () => void): Response {
  let released = false;
  const once = (): void => {
    if (released) return;
    released = true;
    release();
  };
  if (!response.body) {
    once();
    return response;
  }
  const reader = response.body.getReader();
  const body = new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        const { done, value } = await reader.read();
        if (done) {
          once();
          controller.close();
        } else controller.enqueue(value);
      } catch (error) {
        once();
        controller.error(error);
      }
    },
    async cancel(reason) {
      once();
      await reader.cancel(reason);
    },
  });
  return new Response(body, { status: response.status, statusText: response.statusText, headers: response.headers });
}

/**
 * Licznik zużycia jest zapisywany co pięć sekund i przy zamknięciu, aby przerwanie procesu
 * traciło najwyżej kilka sekund rozliczeń. Bez rotacji żądanie idzie zawsze
 * na aktywne konto grupy, a blokady kont są tylko notowane.
 */
async function createEngineGateway(options: EngineGatewayOptions): Promise<EngineGateway> {
  const keys = readGatewayKeys(options.env);
  const extra = readGroup(EGRESS, options.env);
  const directory = accountsDirectory(options.env, options.home ?? homedir());
  const logs = join(directory, "logs");
  mkdirSync(logs, { recursive: true, mode: 0o700 });
  let registry: AccountRegistry | undefined;
  const pool = new AccountPool(
    { accounts: () => registry?.usableNames() ?? [] },
    {
      balanceInflightWeight: keys.balanceInflightWeight,
      mainSessionReserveThreshold: keys.mainSessionReserveThreshold,
      mainSessionReserveMaxShare: keys.mainSessionReserveMaxShare,
      mainSessionIdleSeconds: keys.mainSessionIdleSeconds,
      replaceStatusCodes: keys.replaceStatusCodes,
      unknownResetInitialSeconds: keys.unknownResetInitialSeconds,
      unknownResetMaxSeconds: keys.unknownResetMaxSeconds,
      exclusionMaxSeconds: keys.exclusionMaxSeconds,
    },
  );
  registry = await createAccountRegistry({ env: options.env, keys: options.keys, auth: options.auth, pool, ...(options.home !== undefined && { home: options.home }) });
  const limits = new AccountLimitsState(keys.replaceStatusCodes);
  const ledger = new UsageLedger(directory);
  ledger.load();
  const requestLog = new RequestLog(join(logs, "requests.log"));
  const limitsLog = new LimitsLog(join(logs, "limits.log"));
  const clientLimits = new ClientLimits({
    perMinute: keys.clientRequestsPerMinute,
    concurrent: keys.clientConcurrentRequests,
    queueMax: keys.clientQueueMax,
    queueTimeoutSeconds: keys.clientQueueTimeoutSeconds,
    gatewayConcurrent: keys.gatewayConcurrentRequests,
  });
  const base = options.fetch ?? ((url: string, init: RequestInit) => fetch(url, init));
  const proxied: FetchFunction = extra.EGRESS_PROXY_URL
    ? (url, init) => base(url, { ...init, proxy: extra.EGRESS_PROXY_URL } as RequestInit)
    : base;
  const rotating = createRotatingFetch({
    registry,
    pool,
    group: options.group,
    role: options.role ?? "main",
    limits,
    ledger,
    requestLog,
    limitsLog,
    excludingStatusCodes: extra.ROTATION_ENABLED ? keys.excludingStatusCodes : [],
    rotationMaxSeconds: keys.rotationMaxSeconds,
    unknownResetMaxSeconds: keys.unknownResetMaxSeconds,
    requestHeaders: {
      stripPrefixes: keys.stripRequestHeaderPrefixes,
      removed: keys.requestHeadersRemoved,
      userAgent: keys.requestUserAgent,
    },
    responseHeadersAllowed: keys.responseHeadersAllowed,
    ...(keys.modelAliasEnabled && {
      modelAlias: { clientPrefix: keys.modelAliasClientPrefix, upstreamPrefix: keys.modelAliasUpstreamPrefix },
    }),
    fetch: proxied,
    ...(options.session !== undefined && { session: options.session }),
  });
  const limited: FetchFunction = async (url, init) => {
    const admission = await clientLimits.enter(options.group);
    if (!admission.admitted)
      return new Response(JSON.stringify({ type: "error", error: { type: "rate_limit_error", message: admission.reason } }), {
        status: 429,
        headers: { "content-type": "application/json", "retry-after": String(admission.retryAfterSeconds) },
      });
    let response: Response;
    try {
      response = await rotating(url, init);
    } catch (error) {
      clientLimits.leave(options.group);
      throw error;
    }
    return holdUntilDone(response, () => clientLimits.leave(options.group));
  };
  const timer = setInterval(() => ledger.save(), 5000);
  timer.unref?.();
  return {
    keys,
    registry,
    pool,
    limits,
    clientLimits,
    ledger,
    requestLog,
    limitsLog,
    fetch: limited,
    directory,
    usageWindow: (account) => limits.usageWindow(account),
    close() {
      clearInterval(timer);
      ledger.save(true);
    },
  };
}

export { EGRESS, createEngineGateway };
export type { EngineGateway, EngineGatewayOptions };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
