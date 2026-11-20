// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
/**
 * Moduł: native/vm/cloud/channel — adapter kanału chmurowego do typów celu chmury sektora warstwy wykonania.
 *
 * Odpowiedzialność: moduł odwzorowuje pulę maszyn wirtualnych i jej profil na deskryptor celu chmury sektora
 * warstwy wykonania i z powrotem oraz udostępnia kanał chmurowy z jednym protokołem wymiany: gniazdo uniksowe,
 * transport lokalny i transport szyfrowany różnią się wyłącznie sposobem nawiązania połączenia, a każde żądanie
 * przechodzi tę samą wymianę ramek. Deskryptor jest tym samym typem, którego używa transport chmurowy warstwy
 * wykonania (transport/cloud), a ramki odpowiedzi łącza mają słownik zgodny z protokołem opisanym w
 * transport/cloud-protocol (`wyjscie`, `postep`, `koniec`). Adapter pozostaje po stronie maszyn wirtualnych i nie
 * zmienia warstwy wykonania.
 *
 * Zależności: moduł korzysta z deskryptora celu chmury warstwy wykonania, z nazw pul maszyn wirtualnych oraz z typów
 * łącza pojedynczego wywołania i odpowiedzi protokołu.
 *
 * Autor: Danaco Official — Danaco Agent.
 * Wersja: 1.1.0.
 * Licencja: oprogramowanie własnościowe Danaco; wszelkie prawa zastrzeżone.
 */

import type { CloudTargetDescriptor } from "../../../../config/targets.ts";
import { POOLS } from "../names.ts";
import type { Pool } from "../names.ts";
import type { Reply } from "./connection.ts";
import type { CloudLink, SendOptions } from "./link.ts";

/**
 * Kanał chmurowy pojedynczego wywołania. Pole `descriptor` opisuje cel w typach warstwy wykonania, a metoda `send`
 * wykonuje jedno żądanie protokołu puli chmurowej niezależnie od rodzaju transportu adresu.
 */
interface CloudChannel {
  readonly descriptor: CloudTargetDescriptor;
  send(header: Record<string, unknown>, options: SendOptions): Promise<Reply>;
}

/** Nazwa środowiska chmury warstwy wykonania odpowiadająca puli design-studio. */
const STUDIO_ENVIRONMENT = "studio";
/** Nazwa puli maszyn wirtualnych, której środowiskiem chmury warstwy wykonania jest studio. */
const STUDIO_POOL: Pool = "design-studio";

/**
 * Wyznacza nazwę środowiska chmury warstwy wykonania dla puli maszyn wirtualnych.
 *
 * @param environment Identyfikator puli.
 * @returns Nazwa środowiska chmury: `studio` dla puli design-studio, a dla pozostałych nazwa puli.
 */
function environmentName(environment: Pool): string {
  return environment === STUDIO_POOL ? STUDIO_ENVIRONMENT : environment;
}

/**
 * Wyznacza pulę maszyn wirtualnych dla nazwy środowiska chmury warstwy wykonania.
 *
 * @param name Nazwa środowiska chmury.
 * @returns Identyfikator puli albo wartość `undefined`, gdy nazwa nie odpowiada żadnej puli.
 */
function poolOfEnvironment(name: string): Pool | undefined {
  const wanted = name === STUDIO_ENVIRONMENT ? STUDIO_POOL : name;
  return POOLS.find((pool) => pool === wanted);
}

/**
 * Odwzorowuje pulę maszyn wirtualnych i jej profil na deskryptor celu chmury warstwy wykonania. Brak profilu
 * oznacza profil domyślny, a konkretne środowisko przydziela brama.
 *
 * @param environment Identyfikator puli.
 * @param profile Publiczna nazwa profilu puli albo ciąg pusty.
 * @returns Deskryptor celu chmury.
 */
function descriptorOf(environment: Pool, profile: string): CloudTargetDescriptor {
  return { kind: "cloud", environment: environmentName(environment), environmentId: undefined, profile: profile === "" ? undefined : profile };
}

/**
 * Tworzy kanał chmurowy dla łącza wywołania. Kanał niesie deskryptor celu warstwy wykonania, a żądania przekazuje
 * do łącza, które wykonuje jedną wymianę protokołu dla każdego rodzaju transportu adresu.
 *
 * @param link Łącze pojedynczego wywołania.
 * @param profile Publiczna nazwa profilu puli albo ciąg pusty.
 * @returns Kanał chmurowy.
 */
function channelOf(link: CloudLink, profile: string): CloudChannel {
  return { descriptor: descriptorOf(link.settings.environment, profile), send: (header, options) => link.send(header, options) };
}

export { environmentName, poolOfEnvironment, descriptorOf, channelOf };
export type { CloudChannel };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
