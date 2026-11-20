// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł: gateway (sektor SDK Danaco Code).
// Odpowiedzialność: moduł wyznacza adres bazowy połączenia z bramą API, nazwę modelu w protokole
//   oraz nazwę modelu dostawcy, a także scala nagłówki własne operatora i flagi beta pochodzące
//   z konfiguracji i z parametrów wywołania.
// Zależności: typ SectorKeys oraz procedura upstreamModel z modułu keys, a także typ błędu
//   DanacoError z sektora współdzielonego.

import { DanacoError } from "../shared/index.ts";
import type { SectorKeys } from "./keys.ts";
import { upstreamModel } from "./keys.ts";

/** Brak adresu bramy i adresu API kończy się czytelnym błędem, nie cichym undefined. */
function baseUrlFor(keys: SectorKeys): string {
  const base = keys.apiUrl ?? keys.gatewayUrl;
  if (!base) throw new DanacoError("GATEWAY_URL_NOT_CONFIGURED", "No gateway base URL: set DANACO_API_GATEWAY_URL or DANACO_AUTH_API_URL.");
  return base;
}

function wireModel(model: string): string {
  return model;
}

function upstreamModelFor(model: string, keys: SectorKeys): string {
  return upstreamModel(model, keys);
}

function parseCustomHeaders(raw: string | undefined): Record<string, string> {
  const result: Record<string, string> = {};
  if (!raw) return result;
  for (const line of raw.split("\n")) {
    const index = line.indexOf(":");
    if (index === -1) continue;
    const name = line.slice(0, index).trim();
    if (name) result[name] = line.slice(index + 1).trim();
  }
  return result;
}

function splitAuthorization(headers: Record<string, string>): { value: string | undefined; rest: Record<string, string> } {
  let value: string | undefined;
  const rest: Record<string, string> = {};
  for (const [name, headerValue] of Object.entries(headers)) {
    if (name.toLowerCase() === "authorization") value = headerValue;
    else rest[name] = headerValue;
  }
  return { value, rest };
}

function withBetaFlag(existing: string | undefined, flag: string): string {
  const list = existing === undefined ? [] : existing.split(",").map((item) => item.trim());
  if (!list.includes(flag)) list.push(flag);
  return list.join(",");
}

function mergeBetas(fromParams: readonly string[] | undefined, fromKeys: readonly string[]): string[] {
  const result: string[] = [];
  for (const beta of [...(fromParams ?? []), ...fromKeys]) if (beta && !result.includes(beta)) result.push(beta);
  return result;
}

export { baseUrlFor, wireModel, upstreamModelFor, parseCustomHeaders, splitAuthorization, withBetaFlag, mergeBetas };

// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe produktu Danaco Code udostępniane na warunkach licencji własnościowej;
// redystrybucja oraz modyfikacja bez pisemnej zgody podmiotu uprawnionego są zabronione.
// Wsparcie: support@danaco-group.pl.
// Koniec pliku.
