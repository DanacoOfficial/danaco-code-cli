// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł: auth-contract (sektor SDK Danaco Code).
// Odpowiedzialność: moduł definiuje kontrakt torów uwierzytelnienia — subskrypcyjnego z nagłówkiem
//   Bearer oraz platformowego z nagłówkiem x-api-key — wraz z rodzajami poświadczeń, obsługiwanymi
//   wersjami API oraz regułami pól zakazanych.
// Zależności: typ TextBlockParam z modułu typów.

import type { TextBlockParam } from "./types.ts";

/** Tor `gateway` obejmuje wyłącznie poświadczenie użytkownika Danaco wobec bramy; nie nakłada reguł dostawcy. */
type AuthPathKind = "subscription" | "platform" | "gateway";

/**
 * Rodzaj poświadczenia użytego w żądaniu: token, nośnik, OAuth, klucz interfejsu, pomocnik
 * klucza albo użytkownik Danaco.
 */
type CredentialKind = "token" | "bearer" | "oauth" | "apiKey" | "apiKeyHelper" | "x-api-key" | "danacoUser";

/** Wersja interfejsu stosowana w ścieżce zgodności. */
const LEGACY_API_VERSION = "2023-06-01";

/** Wersja interfejsu stosowana w ścieżce ścisłej. */
const STRICT_API_VERSION = "2026-10-21";

/** Pola parametrów żądania niedozwolone w ścieżce ścisłej. */
const STRICT_FORBIDDEN_FIELDS: readonly string[] = ["temperature", "top_p", "top_k"];

/** Zapasowa lista znaczników funkcji eksperymentalnych dla ścieżki subskrypcyjnej. */
const SUBSCRIPTION_BETA_FALLBACK: readonly string[] = ["oauth-2025-04-20"];

// Literały tożsamości sankcjonowane w treści żądania; porównywane bajtowo, bez normalizacji.
/**
 * Literał tożsamości wymaganej w treści żądania dla trybu wiersza poleceń; porównywany bajtowo.
 */
const IDENTITY_CLI = "You are Claude Code, Anthropic's official CLI for Claude.";
/** Literał tożsamości wymaganej w treści żądania dla trybu agenta SDK; porównywany bajtowo. */
const IDENTITY_AGENT_SDK = "You are a Claude agent, built on Anthropic's Claude Agent SDK.";
/**
 * Literał tożsamości wymaganej w treści żądania dla trybu wiersza poleceń uruchomionego w SDK;
 * porównywany bajtowo.
 */
const IDENTITY_CLI_IN_SDK = "You are Claude Code, Anthropic's official CLI for Claude, running within the Claude Agent SDK.";

/** Lista wszystkich literałów tożsamości dopuszczonych w treści żądania. */
const IDENTITY_LITERALS: readonly string[] = [IDENTITY_CLI, IDENTITY_AGENT_SDK, IDENTITY_CLI_IN_SDK];

/** Zbiór literałów tożsamości służący do szybkiego sprawdzania zgodności. */
const IDENTITY_SET: ReadonlySet<string> = new Set(IDENTITY_LITERALS);

/** Parametr systemowy żądania: tekst, lista bloków tekstowych albo brak wartości. */
type SystemParam = string | TextBlockParam[] | undefined;

/**
 * Kontrakt żądania wyznaczony dla ścieżki uwierzytelniania: wersja interfejsu, wymagane
 * znaczniki i wymóg tożsamości.
 */
interface WireContract {
  apiVersion: string;
  requiredBetas: string[];
  identityRequired: boolean;
}

/**
 * Dane wejściowe wyznaczania kontraktu żądania: rodzaj ścieżki, wersja interfejsu i
 * skonfigurowane znaczniki.
 */
interface WireContractInput {
  pathKind: AuthPathKind;
  apiVersion: string;
  configuredBetas: readonly string[];
  subscriptionBetas: readonly string[];
}

/** Token i Bearer dają tor subskrypcyjny; klucze API tor platformowy; poświadczenie użytkownika Danaco tor bramy. */
function pathKindForAuthKind(kind: CredentialKind): AuthPathKind {
  if (kind === "danacoUser") return "gateway";
  return kind === "token" || kind === "bearer" || kind === "oauth" ? "subscription" : "platform";
}

/** Wymusza flagi toru subskrypcyjnego wyłącznie pod wersją zgodności `LEGACY_API_VERSION`; wartość `configuredBetas` pozostaje informacyjna. */
function resolveWireContract(input: WireContractInput): WireContract {
  const identityRequired = input.pathKind === "subscription";
  if (!identityRequired || input.apiVersion !== LEGACY_API_VERSION) {
    return { apiVersion: input.apiVersion, requiredBetas: [], identityRequired };
  }
  const source = input.subscriptionBetas.length > 0 ? input.subscriptionBetas : SUBSCRIPTION_BETA_FALLBACK;
  const requiredBetas = [...new Set([...source, ...SUBSCRIPTION_BETA_FALLBACK].filter((beta) => beta.length > 0))];
  return { apiVersion: input.apiVersion, requiredBetas, identityRequired };
}

/** Prawda, gdy pierwszy blok tekstowy `system` jest bajtowo jednym z literałów (Set.has). */
function hasSanctionedIdentity(system: SystemParam): boolean {
  if (system === undefined) return false;
  if (typeof system === "string") return IDENTITY_SET.has(system);
  const first = system[0];
  return first !== undefined && first.type === "text" && IDENTITY_SET.has(first.text);
}

/** Zwraca `system` jako bloki z literałem na pozycji 0; bez duplikatu i bez mutacji wejścia. */
function ensureSanctionedIdentity(system: SystemParam, literal: string): TextBlockParam[] {
  if (typeof system === "string") {
    if (IDENTITY_SET.has(system)) return [{ type: "text", text: system }];
    return system.length === 0 ? [{ type: "text", text: literal }] : [{ type: "text", text: literal }, { type: "text", text: system }];
  }
  if (system === undefined || system.length === 0) return [{ type: "text", text: literal }];
  return hasSanctionedIdentity(system) ? [...system] : [{ type: "text", text: literal }, ...system];
}

/** Nazwa pierwszego pola zakazanego pod wersją ścisłą albo `undefined`. */
function forbiddenFieldFor(apiVersion: string, params: Record<string, unknown>): string | undefined {
  if (apiVersion !== STRICT_API_VERSION) return undefined;
  for (const field of STRICT_FORBIDDEN_FIELDS) if (params[field] !== undefined) return field;
  const thinking = params.thinking as { budget_tokens?: unknown } | null | undefined;
  if (thinking && typeof thinking === "object" && thinking.budget_tokens !== undefined) return "thinking.budget_tokens";
  return undefined;
}

export type { AuthPathKind, CredentialKind, SystemParam, WireContract, WireContractInput };
export {
  pathKindForAuthKind,
  resolveWireContract,
  hasSanctionedIdentity,
  ensureSanctionedIdentity,
  forbiddenFieldFor,
  LEGACY_API_VERSION,
  STRICT_API_VERSION,
  STRICT_FORBIDDEN_FIELDS,
  SUBSCRIPTION_BETA_FALLBACK,
  IDENTITY_CLI,
  IDENTITY_AGENT_SDK,
  IDENTITY_CLI_IN_SDK,
  IDENTITY_LITERALS,
  IDENTITY_SET,
};

// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe produktu Danaco Code udostępniane na warunkach licencji własnościowej;
// redystrybucja oraz modyfikacja bez pisemnej zgody podmiotu uprawnionego są zabronione.
// Wsparcie: support@danaco-group.pl.
// Koniec pliku.
