// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Adres bazowy, nazwa modelu, nagłówki własne operatora i flagi beta.

import type { SectorKeys } from "./keys.ts";
import { upstreamModel } from "./keys.ts";

function baseUrlFor(keys: SectorKeys): string {
  return keys.apiUrl ?? keys.gatewayUrl;
}

/** Nazwa na drucie bez zmian; alias tłumaczy brama. */
function wireModel(model: string): string {
  return model;
}

/** Zamienia przedrostek klienta na przedrostek dostawcy (do rozliczeń). */
function upstreamModelFor(model: string, keys: SectorKeys): string {
  return upstreamModel(model, keys);
}

/** Wiersze bez dwukropka lub z pustą nazwą są pomijane. */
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

/** Pusta wartość istniejąca daje pierwszy element pusty, jak w oryginale. */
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
