// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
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

import type { SectorKeys } from "./keys.ts";
import { upstreamModel } from "./keys.ts";


/** Nazwa modelu na drucie przy połączeniu przez bramę: alias klienta bez zmian, mapowanie wykonuje brama. */
function wireModel(model: string): string {
  return model;
}

/**
 * Wyznacza nazwę modelu wysyłaną na drut. Przez bramę zostaje alias klienta, bo przedrostek dostawcy
 * ustala brama. Przy połączeniu wprost bramy nie ma, więc klient sam zamienia przedrostek klienta na
 * przedrostek dostawcy.
 *
 * @param model Nazwa modelu podana przez wywołującego.
 * @param keys Ustawienia z przedrostkami aliasu.
 * @param viaGateway Prawda, gdy żądanie idzie przez bramę.
 * @returns Nazwa modelu do wysłania na drut.
 */
function resolveWireModel(
  model: string,
  keys: Pick<SectorKeys, "modelAliasClientPrefix" | "modelAliasUpstreamPrefix">,
  viaGateway: boolean,
): string {
  return viaGateway ? wireModel(model) : upstreamModel(model, keys);
}

/** Zwraca nazwę modelu u dostawcy odpowiadającą nazwie modelu klienta, według kluczy sektora. */
function upstreamModelFor(model: string, keys: SectorKeys): string {
  return upstreamModel(model, keys);
}

/**
 * Parsuje niestandardowe nagłówki zapisane w wierszach `Nazwa: wartość` do odwzorowania nazw na
 * wartości.
 */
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

/** Rozdziela nagłówek autoryzacji od pozostałych nagłówków. */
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
 * Dopisuje znacznik funkcji eksperymentalnej do listy rozdzielonej przecinkami, bez
 * duplikowania.
 */
function withBetaFlag(existing: string | undefined, flag: string): string {
  const list = existing === undefined ? [] : existing.split(",").map((item) => item.trim());
  if (!list.includes(flag)) list.push(flag);
  return list.join(",");
}

/**
 * Scala znaczniki funkcji eksperymentalnych z parametrów i z kluczy z zachowaniem kolejności i
 * bez powtórzeń.
 */
function mergeBetas(fromParams: readonly string[] | undefined, fromKeys: readonly string[]): string[] {
  const result: string[] = [];
  for (const beta of [...(fromParams ?? []), ...fromKeys]) if (beta && !result.includes(beta)) result.push(beta);
  return result;
}

export { wireModel, resolveWireModel, upstreamModelFor, parseCustomHeaders, splitAuthorization, withBetaFlag, mergeBetas };

// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe produktu Danaco Code udostępniane na warunkach licencji własnościowej;
// redystrybucja oraz modyfikacja bez pisemnej zgody podmiotu uprawnionego są zabronione.
// Wsparcie: support@danaco-group.pl.
// Koniec pliku.
