// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł: client (sektor SDK Danaco Code).
// Odpowiedzialność: moduł składa klient API z transportu oraz zasobu wiadomości, ustala nagłówki
//   domyślne i wybiera tor uwierzytelnienia.
// Zależności: sektor współdzielony (zegar), typ rozwiązanego uwierzytelnienia, typ SectorKeys,
//   transport, kontrakt uwierzytelnienia oraz zasób wiadomości.

import { DanacoError, systemClock } from "../shared/index.ts";
import type { Clock } from "../shared/index.ts";
import type { ResolvedAuth } from "../auth/sources.ts";
import type { SectorKeys } from "./keys.ts";
import { Transport } from "./transport.ts";
import type { AuthSource } from "./transport.ts";
import type { AuthPath } from "./headers.ts";
import { pathKindForAuthKind } from "./auth-contract.ts";
import type { AuthPathKind } from "./auth-contract.ts";
import { Messages } from "./messages.ts";
import type { FetchFunction, Middleware } from "./middleware.ts";
import { DEFAULT_LOG_LEVEL, leveledLogger, noopLogger, resolveLogLevel } from "./log.ts";
import type { Logger } from "./log.ts";
import { baseUrlFor, parseCustomHeaders, splitAuthorization } from "./gateway.ts";
import { appHeaders } from "./app-headers.ts";
import type { AppHeaderContext } from "./app-headers.ts";

/** Uwierzytelnienie przez rejestr kont; źródło czyta aktywne konto przy każdej próbie. */
interface AccountsAuth {
  kind: "accounts";
  source: AuthSource;
  url: string;
}

/** Uwierzytelnienie klienta: pojedyncza ścieżka logowania albo rejestr kont. */
type ClientAuth = ResolvedAuth | AccountsAuth;

/** Nazwy źródeł tokenu pochodzącego z magazynu z odświeżaniem; tylko dla nich działa reguła odświeżenia po 401. */
const CACHED_TOKEN_SOURCES: ReadonlySet<string> = new Set(["credentials-store"]);

/** Zamienia uwierzytelnienie na źródło transportu; regułę odświeżenia po 401 włącza tylko token z magazynu. */
function authSourceFor(auth: ClientAuth): AuthSource {
  if (auth.kind === "accounts") return auth.source;
  if (auth.kind === "apiKeyHelper") {
    const helper = auth.helper;
    return {
      usesTokenCache: false,
      path: async () => {
        const apiKey = await helper.getKey();
        if (!apiKey) throw new DanacoError("AUTH_API_KEY_HELPER_FAILED", "apiKeyHelper did not return a usable API key");
        return { kind: "apiKey", apiKey };
      },
      invalidate: () => helper.invalidate(),
    };
  }
  if (auth.kind === "apiKey") {
    const path: AuthPath = { kind: "apiKey", apiKey: auth.apiKey };
    return { usesTokenCache: false, path: async () => path, invalidate() {} };
  }
  return {
    usesTokenCache: CACHED_TOKEN_SOURCES.has(auth.provider.source),
    path: async () => ({ kind: "token", token: await auth.provider.getToken() }),
    invalidate: () => auth.provider.invalidate(),
  };
}

/** Migawka tożsamości klienta: rodzaj ścieżki, źródło i odcisk tokenu (nigdy sam token). */
interface AuthIdentity {
  kind: ClientAuth["kind"];
  source: string;
  fingerprint: string;
  url: string;
}

/** Odcisk sekretu do porównań: długość i prosty skrót wielomianowy znaków, bez treści sekretu. */
function fingerprint(secret: string): string {
  let hash = 0;
  for (let index = 0; index < secret.length; index += 1) hash = (hash * 31 + secret.charCodeAt(index)) >>> 0;
  return `${secret.length}:${hash.toString(16)}`;
}

/**
 * Wyznacza tożsamość uwierzytelniania klienta na podstawie rodzaju poświadczenia, bez ujawniania
 * jego wartości.
 */
async function authIdentity(auth: ClientAuth): Promise<AuthIdentity> {
  if (auth.kind === "accounts") return { kind: "accounts", source: "account-registry", fingerprint: "", url: auth.url };
  if (auth.kind === "apiKeyHelper") return { kind: "apiKeyHelper", source: "api-key-helper", fingerprint: "", url: auth.url };
  if (auth.kind === "apiKey") return { kind: "apiKey", source: "api-key", fingerprint: fingerprint(auth.apiKey), url: auth.url };
  return { kind: "token", source: auth.provider.source, fingerprint: fingerprint(await auth.provider.getToken()), url: auth.url };
}

/** Tor z rodzaju poświadczenia; dla rejestru kont z aktywnego konta. */
async function authPathKind(auth: ClientAuth): Promise<AuthPathKind | undefined> {
  if (auth.kind !== "accounts") return pathKindForAuthKind(auth.kind);
  try {
    return pathKindForAuthKind((await auth.source.path()).kind);
  } catch {
    return undefined;
  }
}

/**
 * Zwraca prawdę, gdy klient wymaga odtworzenia: zmienił się rodzaj, źródło, adres albo odcisk
 * tokenu.
 */
function needsRecreate(previous: AuthIdentity | undefined, next: AuthIdentity): boolean {
  if (!previous) return true;
  return previous.kind !== next.kind || previous.source !== next.source || previous.url !== next.url || previous.fingerprint !== next.fingerprint;
}

/** Zależności klienta; wszystkie poza ustawieniami i uwierzytelnieniem są opcjonalne. */
interface ClientOptions {
  keys: SectorKeys;
  auth: ClientAuth;
  fetch?: FetchFunction;
  clock?: Clock;
  logger?: Logger;
  middleware?: readonly Middleware[];
  defaultHeaders?: Record<string, string | null>;
  parentSession?: string;
  app?: AppHeaderContext;
  /** Prawda (domyślnie), gdy żądania idą przez bramę; fałsz wskazuje połączenie wprost bez bramy. */
  viaGateway?: boolean;
}

/** Klient potoku: transport, zasób wiadomości, dziennik i migawka tożsamości. */
interface Client {
  transport: Transport;
  messages: Messages;
  logger: Logger;
  identity: AuthIdentity;
  pathKind: AuthPathKind | undefined;
  baseUrl: string;
}

/** Nagłówki domyślne: x-danaco-*, własne operatora (bez autoryzacji), na końcu jawne. */
function defaultHeadersFor(
  keys: SectorKeys,
  explicit: Record<string, string | null> | undefined,
  app: AppHeaderContext = {},
): Record<string, string | null> {
  const { rest } = splitAuthorization(parseCustomHeaders(keys.customHeaders));
  return { ...appHeaders(app), ...rest, ...explicit };
}

/** Składa klienta: dziennik, transport, zasób wiadomości, migawkę tożsamości i tor uwierzytelnienia. */
async function createClient(options: ClientOptions): Promise<Client> {
  const rawLogger = options.logger ?? noopLogger;
  const level = resolveLogLevel(options.keys.logLevel, "DANACO_SDK_LOG_LEVEL", rawLogger) ?? DEFAULT_LOG_LEVEL;
  const logger = options.logger ? leveledLogger(options.logger, level) : noopLogger;
  const baseUrl = options.auth.url || baseUrlFor(options.keys);
  const transport = new Transport({
    keys: options.keys,
    auth: authSourceFor(options.auth),
    baseUrl,
    ...(options.viaGateway !== undefined && { viaGateway: options.viaGateway }),
    ...(options.fetch && { fetch: options.fetch }),
    clock: options.clock ?? systemClock,
    logger,
    ...(options.middleware && { middleware: options.middleware }),
    defaultHeaders: defaultHeadersFor(options.keys, options.defaultHeaders, options.app),
  });
  const pathKind = await authPathKind(options.auth);
  const messages = new Messages(transport, options.keys, logger, { pathKind, identityGateEnabled: options.keys.identityGateEnabled });
  return { transport, messages, logger, identity: await authIdentity(options.auth), pathKind, baseUrl };
}

export type { AccountsAuth, AuthIdentity, ClientAuth, ClientOptions, Client };
export { authSourceFor, authIdentity, authPathKind, needsRecreate, fingerprint, defaultHeadersFor, createClient, CACHED_TOKEN_SOURCES };

// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe produktu Danaco Code udostępniane na warunkach licencji własnościowej;
// redystrybucja oraz modyfikacja bez pisemnej zgody podmiotu uprawnionego są zabronione.
// Wsparcie: support@danaco-group.pl.
// Koniec pliku.
