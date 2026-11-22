// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: ttl-policy (sektor cache Danaco Code).
// Odpowiedzialność: moduł wyznacza czas życia znacznika bufora, krótki albo długi, według
//   uporządkowanego łańcucha decyzji uwzględniającego wymuszenie środowiskowe, nadpisania ze
//   zmiennych i plików ustawień, czas życia z definicji agenta, rodzaj konta oraz rodzinę modelu.
// Zależności: typy `CacheKeys` oraz `Ttl` z modułu konfiguracji sektora.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import type { CacheKeys, Ttl } from "./keys.ts";

/**
 * Przyczyna wyboru czasu życia wskazująca etap łańcucha decyzji, który rozstrzygnął wynik:
 * wymuszenie środowiskowe, nadpisanie ze zmiennej, nadpisanie z pliku ustawień, czas życia
 * z definicji agenta, włączenie długiego czasu życia, wartość domyślna, bufor krótki dla modelu
 * działającego na żywo, rodzaj konta subskrypcyjnego albo wyłączenie buforowania dla modelu.
 */
type TtlReason =
  | "force_5m_env"
  | "env"
  | "setting"
  | "agent_frontmatter"
  | "enable_1h_env"
  | "default"
  | "live_5m_cache"
  | "subscriber"
  | "caching_disabled";

/**
 * Kontekst decyzji o czasie życia. Pola opisują źródło zapytania, rodzaj konta i stan przekroczenia
 * limitu, nadpisania czasu życia z definicji agenta oraz z plików ustawień, a także znaczniki modelu
 * działającego na żywo i wyłączenia buforowania dla modelu.
 */
interface TtlContext {
  querySource: string;
  subscriber: boolean;
  usingOverage: boolean;
  agentFrontmatterTtl?: Ttl;
  settingTtlMain?: Ttl;
  settingTtlSubagent?: Ttl;
  live5mModel?: boolean;
  cachingDisabledForModel?: boolean;
}

/**
 * Wynik decyzji o czasie życia. Pole `ttl` zawiera wybrany czas życia, a `reason` przyczynę wyboru.
 */
interface TtlDecision {
  ttl: Ttl;
  reason: TtlReason;
}

/**
 * Rozpoznaje, czy buforowanie jest wyłączone dla danego modelu. Nazwa modelu jest porównywana
 * z listą wyłączonych rodzin bez rozróżniania wielkości liter.
 *
 * @param model Nazwa modelu.
 * @param keys Konfiguracja sektora zawierająca listę wyłączonych rodzin modeli.
 * @returns Wartość prawda, gdy nazwa modelu zawiera którąkolwiek z wyłączonych rodzin.
 */
function cachingDisabledForModel(model: string, keys: CacheKeys): boolean {
  const lower = model.toLowerCase();
  return keys.disabledModelFamilies.some((family) => family !== "" && lower.includes(family.toLowerCase()));
}

/**
 * Sprawdza, czy źródło pasuje do któregoś ze wzorców. Wzorzec zakończony gwiazdką dopasowuje
 * prefiks, a pozostałe wzorce wymagają równości dokładnej.
 *
 * @param source Identyfikator źródła zapytania.
 * @param patterns Lista wzorców dopasowania.
 * @returns Wartość prawda, gdy źródło pasuje do któregoś ze wzorców.
 */
function matchesSource(source: string, patterns: readonly string[]): boolean {
  return patterns.some((pattern) => (pattern.endsWith("*") ? source.startsWith(pattern.slice(0, -1)) : source === pattern));
}

/**
 * Rozpoznaje, czy źródło należy do wątku głównego kwalifikującego się do długiego czasu życia.
 * Źródło ponownego rozgrzania bufora jest traktowane jak źródło trybu usługi.
 *
 * @param source Identyfikator źródła zapytania.
 * @param keys Konfiguracja sektora zawierająca wzorce źródeł długiego czasu życia.
 * @returns Wartość prawda, gdy źródło należy do wątku głównego.
 */
function isMainThreadSource(source: string, keys: CacheKeys): boolean {
  return matchesSource(source === "resume_cache_warm" ? "sdk" : source, keys.oneHourSources);
}

/**
 * Rozstrzyga czas życia znacznika według uporządkowanego łańcucha decyzji. Kolejne etapy obejmują
 * wyłączenie buforowania dla modelu, wymuszenie krótkiego czasu życia, nadpisania ze zmiennych
 * i plików ustawień, czas życia z definicji agenta, włączenie długiego czasu życia oraz warunki
 * dotyczące rodzaju konta i źródła zapytania.
 *
 * @param keys Konfiguracja sektora buforowania.
 * @param context Kontekst decyzji o czasie życia.
 * @returns Wybrany czas życia wraz z przyczyną wyboru.
 */
function resolveTtl(keys: CacheKeys, context: TtlContext): TtlDecision {
  if (context.cachingDisabledForModel === true) return { ttl: keys.ttlShort, reason: "caching_disabled" };
  if (keys.ttlForce5m) return { ttl: "5m", reason: "force_5m_env" };
  const source = context.querySource === "resume_cache_warm" ? "sdk" : context.querySource;
  const main = isMainThreadSource(source, keys);
  const fromEnv = main ? keys.ttlMain : keys.ttlSubagent;
  if (fromEnv !== undefined) return { ttl: fromEnv, reason: "env" };
  const fromSetting = main ? context.settingTtlMain : context.settingTtlSubagent;
  if (fromSetting !== undefined) return { ttl: fromSetting, reason: "setting" };
  if (context.agentFrontmatterTtl !== undefined && !(context.agentFrontmatterTtl === "1h" && context.usingOverage))
    return { ttl: context.agentFrontmatterTtl, reason: "agent_frontmatter" };
  if (keys.enable1h) return { ttl: "1h", reason: "enable_1h_env" };
  if (!context.subscriber || context.usingOverage) return { ttl: "5m", reason: "default" };
  if (!main) return { ttl: "5m", reason: "default" };
  if (context.live5mModel === true) return { ttl: "5m", reason: "live_5m_cache" };
  return { ttl: "1h", reason: "subscriber" };
}

/**
 * Wyznacza czas życia znacznika wiadomości. Domyślnie przyjmuje czas życia konfiguracji systemowej,
 * który konfiguracja może skrócić do krótkiego czasu życia; brak włączonych znaczników oznacza
 * brak czasu życia.
 *
 * @param keys Konfiguracja sektora buforowania.
 * @param systemTtl Czas życia znacznika konfiguracji systemowej.
 * @param markersEnabled Wartość prawda, gdy znaczniki wiadomości są włączone.
 * @returns Czas życia znacznika wiadomości albo wartość niezdefiniowana, gdy znaczniki są wyłączone.
 */
function resolveMessagesTtl(keys: CacheKeys, systemTtl: Ttl, markersEnabled: boolean): Ttl | undefined {
  if (!markersEnabled) return undefined;
  return keys.ttlMessages ?? systemTtl;
}

export { cachingDisabledForModel, isMainThreadSource, matchesSource, resolveMessagesTtl, resolveTtl };
export type { TtlContext, TtlDecision, TtlReason };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------

// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe produktu Danaco Code udostępniane na warunkach licencji własnościowej;
// redystrybucja oraz modyfikacja bez pisemnej zgody podmiotu uprawnionego są zabronione.
// Wsparcie: support@danaco-group.pl.
// Koniec pliku.
