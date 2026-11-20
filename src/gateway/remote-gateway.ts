// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// -----------------------------------------------------------------------------
// Moduł: gateway/remote-gateway (sektor bramy Danaco Code).
// Odpowiedzialność: moduł udostępnia tryb zdalny bramy dla Code CLI. W trybie zdalnym żądania
//   klienta interfejsu API są kierowane do bramy wskazanej zmienną DANACO_API_GATEWAY_URL i są
//   uwierzytelniane wyłącznie poświadczeniem użytkownika Danaco, bez tworzenia lokalnej puli kont,
//   rotacji kont, licznika zużycia i dzienników żądań. Moduł rozstrzyga także, który z trybów
//   (zdalny albo lokalny) obowiązuje dla danej konfiguracji, i buduje odpowiednie złożenie bramy.
// Zależności: sektor konfiguracji (grupa API_GATEWAY), sektor uwierzytelniania (typ poświadczenia),
//   typy sektora SDK oraz moduły rejestru kont i złożenia lokalnej bramy sektora bramy.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { homedir } from "node:os";
import { API_GATEWAY, readGroup } from "../config/index.ts";
import type { EnvSource } from "../config/index.ts";
import type { ResolvedAuth } from "../auth/sources.ts";
import type { SectorKeys } from "../sdk/keys.ts";
import type { FetchFunction } from "../sdk/middleware.ts";
import { DanacoError } from "../shared/index.ts";
import type { AccountLimitsState } from "./account-limits.ts";
import { ENVIRONMENT_ACCOUNT, accountsDirectory, credentialFromAuth } from "./account-setup.ts";
import { AccountRegistry, MemoryStateStore } from "./accounts.ts";
import { EGRESS, createEngineGateway } from "./engine-gateway.ts";
import { readGatewayKeys } from "./keys.ts";
import type { UsageLedger } from "./ledger.ts";
import type { ClientLimits } from "./limits.ts";
import type { LimitsLog, RequestLog } from "./log.ts";
import type { AccountPool } from "./pool.ts";
import type { EngineGateway, EngineGatewayOptions } from "./engine-gateway.ts";

/**
 * Tryb pracy bramy: `remote` oznacza kierowanie żądań do zdalnej bramy z uwierzytelnieniem
 * użytkownika Danaco, a `local` oznacza wbudowaną bramę z rejestrem kont, pulą i rotacją.
 */
type GatewayMode = "remote" | "local";

/**
 * Złożenie bramy w trybie zdalnym. Pole `mode` ma stałą wartość `remote`, pole `url` zawiera adres
 * zdalnej bramy, pole `registry` rejestr kont z jednym kontem tymczasowym utworzonym z
 * poświadczenia użytkownika, a pole `limits` informuje, że lokalny pomiar limitów nie działa, więc
 * korzystanie z przekroczenia limitu nie jest nigdy stwierdzane lokalnie, a pole `directory` wskazuje
 * katalog kont użytkownika, w którym tryb zdalny niczego nie tworzy. Pole `fetch` jest funkcją
 * sieciową klienta interfejsu API, a metoda `close` zwalnia zasoby i w trybie zdalnym nie ma
 * żadnego skutku.
 */
interface RemoteGateway {
  readonly mode: "remote";
  readonly url: string;
  readonly directory: string;
  readonly registry: AccountRegistry;
  readonly limits: { usingOverage(account: string): boolean };
  readonly fetch: FetchFunction;
  close(): void;
}

/**
 * Złożenie bramy dostępne dla Code CLI w jednym z dwóch trybów pracy.
 */
type GatewayHandle = EngineGateway | RemoteGateway;

/**
 * Rozstrzyga tryb pracy bramy. Tryb zdalny obowiązuje wyłącznie wtedy, gdy skonfigurowano adres
 * zdalnej bramy zmienną DANACO_API_GATEWAY_URL oraz rozstrzygnięto poświadczenie użytkownika
 * Danaco; w pozostałych przypadkach obowiązuje tryb lokalny.
 *
 * @param env Źródło zmiennych środowiskowych.
 * @param auth Rozstrzygnięte poświadczenie użytkownika albo wartość null, gdy go nie ustalono.
 * @returns Tryb pracy bramy.
 */
function gatewayMode(env: EnvSource, auth: ResolvedAuth | null): GatewayMode {
  const configured = readGroup(API_GATEWAY, env).URL;
  return configured !== undefined && configured.trim() !== "" && auth !== null ? "remote" : "local";
}

/**
 * Buduje złożenie bramy w trybie zdalnym. Rejestr kont jest utrzymywany wyłącznie w pamięci i
 * zawiera jedno konto tymczasowe z poświadczenia użytkownika, a funkcja sieciowa przekazuje
 * żądania bezpośrednio do zdalnej bramy, z uwzględnieniem opcjonalnego serwera proxy ruchu
 * wychodzącego.
 *
 * @param options Parametry złożenia: środowisko, klucze sektora, poświadczenie użytkownika oraz
 *   opcjonalna funkcja sieciowa zastępująca domyślną.
 * @returns Złożenie bramy w trybie zdalnym.
 */
async function createRemoteGateway(options: EngineGatewayOptions & { auth: ResolvedAuth }): Promise<RemoteGateway> {
  const registry = new AccountRegistry({
    store: new MemoryStateStore(),
    createCredential: () => undefined,
  });
  await registry.load();
  registry.attachTransient({ name: ENVIRONMENT_ACCOUNT, kind: options.auth.kind === "token" ? "token" : "apiKey", label: "environment" }, credentialFromAuth(options.auth));
  const proxy = readGroup(EGRESS, options.env).EGRESS_PROXY_URL;
  const base: FetchFunction = options.fetch ?? ((url, init) => fetch(url, init));
  return {
    mode: "remote",
    url: options.keys.gatewayUrl,
    directory: accountsDirectory(options.env, options.home ?? homedir()),
    registry,
    limits: { usingOverage: () => false },
    fetch: proxy ? (url, init) => base(url, { ...init, proxy } as RequestInit) : base,
    close() {},
  };
}

/**
 * Buduje złożenie bramy właściwe dla konfiguracji: zdalne, gdy skonfigurowano adres zdalnej bramy
 * i poświadczenie użytkownika Danaco, w przeciwnym razie lokalne z wbudowaną pulą kont i rotacją.
 *
 * @param options Parametry złożenia bramy.
 * @returns Złożenie bramy w trybie zdalnym albo lokalnym.
 */
async function createGateway(options: EngineGatewayOptions): Promise<GatewayHandle> {
  if (options.auth !== null && gatewayMode(options.env, options.auth) === "remote") {
    return createRemoteGateway({ ...options, auth: options.auth });
  }
  return createEngineGateway(options);
}

/**
 * Sprawdza, czy złożenie bramy działa w trybie zdalnym.
 *
 * @param gateway Złożenie bramy.
 * @returns Prawda, gdy brama działa w trybie zdalnym.
 */
function isRemoteGateway(gateway: GatewayHandle): gateway is RemoteGateway {
  return "mode" in gateway && gateway.mode === "remote";
}

/**
 * Zgłasza błąd dostępu do komponentu lokalnej bramy w trybie zdalnym.
 *
 * @param component Nazwa komponentu lokalnej bramy, do którego sięgnięto.
 * @returns Nigdy nie zwraca wartości.
 * @throws DanacoError o kodzie GATEWAY_LOCAL_COMPONENT_UNAVAILABLE przy każdym wywołaniu.
 */
function localComponentUnavailable(component: string): never {
  throw new DanacoError(
    "GATEWAY_LOCAL_COMPONENT_UNAVAILABLE",
    `The local gateway component "${component}" is not available while DANACO_API_GATEWAY_URL selects the remote gateway.`,
  );
}

/**
 * Udostępnia złożenie bramy w kształcie lokalnej bramy sesji. Dla trybu lokalnego zwraca to samo
 * złożenie. Dla trybu zdalnego zwraca widok zachowujący rejestr kont, funkcję sieciową, konfigurację
 * i metodę zamknięcia, w którym komponenty lokalne (pula kont, pomiar limitów, licznik zużycia i
 * dzienniki) nie są tworzone, a sięgnięcie do któregokolwiek z nich zgłasza błąd.
 *
 * @param gateway Złożenie bramy w dowolnym z trybów.
 * @param env Źródło zmiennych środowiskowych, z którego odczytywana jest konfiguracja bramy.
 * @returns Złożenie bramy w kształcie `EngineGateway`.
 * @throws DanacoError o kodzie GATEWAY_LOCAL_COMPONENT_UNAVAILABLE przy odczycie komponentu lokalnego
 *   z widoku trybu zdalnego.
 */
function asEngineGateway(gateway: GatewayHandle, env: EnvSource): EngineGateway {
  if (!isRemoteGateway(gateway)) return gateway;
  return {
    keys: readGatewayKeys(env),
    registry: gateway.registry,
    fetch: gateway.fetch,
    directory: gateway.directory,
    get pool(): AccountPool {
      return localComponentUnavailable("pool");
    },
    get limits(): AccountLimitsState {
      return localComponentUnavailable("limits");
    },
    get clientLimits(): ClientLimits {
      return localComponentUnavailable("clientLimits");
    },
    get ledger(): UsageLedger {
      return localComponentUnavailable("ledger");
    },
    get requestLog(): RequestLog {
      return localComponentUnavailable("requestLog");
    },
    get limitsLog(): LimitsLog {
      return localComponentUnavailable("limitsLog");
    },
    usageWindow: () => localComponentUnavailable("usageWindow"),
    close: () => gateway.close(),
  };
}

export { createGateway, createRemoteGateway, gatewayMode, isRemoteGateway, asEngineGateway };
export type { GatewayHandle, GatewayMode, RemoteGateway };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
