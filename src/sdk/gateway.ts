// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Adres bazowy potoku (własny albo brama lokalna), alias modelu (klient wysyła nazwę z
// przedrostkiem klienta, a brama tłumaczy ją dla dostawcy), nagłówki własne operatora ze zmiennej
// środowiska i dopisywanie flag beta bez duplikatów.

import type { SectorKeys } from "./keys.ts";
import { upstreamModel } from "./keys.ts";

/** Zwraca adres bazowy potoku: adres własny z ustawień albo adres bramy lokalnej. */
function baseUrlFor(keys: SectorKeys): string {
  return keys.apiUrl ?? keys.gatewayUrl;
}

/**
 * Nazwa modelu wysyłana na drut: bez zmian (alias przetłumaczy brama). Nazwa dostawcy do
 * rozliczeń powstaje przez zamianę przedrostka klienta na przedrostek dostawcy.
 */
function wireModel(model: string): string {
  return model;
}

function upstreamModelFor(model: string, keys: SectorKeys): string {
  return upstreamModel(model, keys);
}

/**
 * Parsuje nagłówki własne z jednej zmiennej: wiersze rozdzielone znakiem nowej linii, w każdym
 * pierwszy dwukropek dzieli nazwę i wartość (oba po przycięciu); wiersze bez dwukropka są
 * pomijane. Nazwy zachowują wielkość liter z wejścia.
 */
function parseCustomHeaders(raw: string | undefined): Record<string, string> {
  const result: Record<string, string> = {};
  if (!raw) return result;
  for (const line of raw.split("\n")) {
    const index = line.indexOf(":");
    if (index === -1) continue;
    result[line.slice(0, index).trim()] = line.slice(index + 1).trim();
  }
  return result;
}

/**
 * Dzieli nagłówki na wartość `authorization` (ostatnia wygrywa, bez względu na wielkość liter)
 * i pozostałe; wartość `undefined` oznacza brak nagłówka autoryzacji.
 */
function splitAuthorization(headers: Record<string, string>): { value: string | undefined; rest: Record<string, string> } {
  let value: string | undefined;
  const rest: Record<string, string> = {};
  for (const [name, headerValue] of Object.entries(headers)) {
    if (name.toLowerCase() === "authorization") value = headerValue;
    else rest[name] = headerValue;
  }
  return { value, rest };
}

/**
 * Dopisuje flagę do listy w nagłówku `anthropic-beta`: istniejąca wartość jest dzielona po
 * przecinku z przycięciem elementów; flaga trafia na koniec tylko, gdy jej brak; wynik łączony
 * przecinkiem bez spacji. Pusta istniejąca wartość daje pierwszy element pusty, jak w
 * oryginale.
 */
function withBetaFlag(existing: string | undefined, flag: string): string {
  const list = existing === undefined ? [] : existing.split(",").map((item) => item.trim());
  if (!list.includes(flag)) list.push(flag);
  return list.join(",");
}

/**
 * Łączy flagi z parametrów żądania i ustawień w jedną listę bez duplikatów, w kolejności
 * podania.
 */
function mergeBetas(fromParams: readonly string[] | undefined, fromKeys: readonly string[]): string[] {
  const result: string[] = [];
  for (const beta of [...(fromParams ?? []), ...fromKeys]) if (beta && !result.includes(beta)) result.push(beta);
  return result;
}

export { baseUrlFor, wireModel, upstreamModelFor, parseCustomHeaders, splitAuthorization, withBetaFlag, mergeBetas };
