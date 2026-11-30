// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: remote (sektor uprawnień Danaco Code).
// Odpowiedzialność: moduł klasyfikuje działania narzędzi, których wykonanie podąża za celem sesji, gdy cel
//   jest zdalny. Działanie na hoście osiąganym przez SSH jest traktowane jako działanie sieciowe z hostem
//   celu, dzięki czemu reguły domen i klasyfikator bezpieczeństwa oceniają je jak każde połączenie z
//   zewnętrznym hostem. Moduł rozpoznaje także programy powłoki łączące się z hostem zdalnym.
// Zależności: grupa zmiennych konfiguracji PERMISSION (permissions/keys), odczyt grupy z modułu config oraz
//   typ rodzaju skutku ubocznego z typów uprawnień.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { readGroup } from "../config/index.ts";
import type { EnvSource } from "../config/index.ts";
import { PERMISSION } from "./keys.ts";
import type { SideEffectKind } from "./types.ts";

/**
 * Cel wykonania sesji w postaci istotnej dla uprawnień.
 *
 * Pole `kind` zawiera rodzaj celu. Pole `host` zawiera adres hosta celu w postaci `konto@host:port`; dla celu
 * lokalnego jest puste. Pole `cwd` zawiera katalog roboczy na celu.
 */
interface TargetFacts {
  kind: "local" | "ssh";
  host: string;
  cwd: string;
}

/** Ustawienia klasyfikacji wykonania zdalnego odczytane z konfiguracji grupy PERMISSION. */
interface RemoteClassification {
  tools: ReadonlySet<string>;
  asNetwork: boolean;
  networkCommands: ReadonlySet<string>;
  targetContext: boolean;
}

/**
 * Wynik klasyfikacji działania względem celu sesji.
 *
 * Pole `sideEffects` zawiera rodzaj skutku, według którego działanie ocenia kontrola uprawnień. Pole `host`
 * zawiera host celu, gdy działanie sklasyfikowano jako sieciowe. Pole `underlying` zachowuje pierwotny rodzaj
 * skutku, gdy został zmieniony, aby klasyfikator widział, że na hoście zdalnym działanie zapisuje albo wykonuje.
 */
interface TargetClassification {
  sideEffects: SideEffectKind;
  host: string | undefined;
  underlying: SideEffectKind | undefined;
}

/**
 * Odczytuje ustawienia klasyfikacji wykonania zdalnego z konfiguracji uprawnień.
 *
 * @param env Źródło zmiennych środowiskowych.
 * @returns Ustawienia klasyfikacji wykonania zdalnego.
 */
function remoteClassificationFromConfig(env: EnvSource): RemoteClassification {
  const values = readGroup(PERMISSION, env);
  return {
    tools: new Set(values.REMOTE_TOOLS),
    asNetwork: values.REMOTE_AS_NETWORK,
    networkCommands: new Set(values.NETWORK_COMMANDS),
    targetContext: values.CLASSIFIER_TARGET_CONTEXT,
  };
}

/**
 * Klasyfikuje działanie narzędzia względem celu sesji. Narzędzie z listy wykonywanej na celu, uruchomione
 * przy celu zdalnym, jest działaniem sieciowym z hostem celu; pozostałe działania i każdy cel lokalny
 * zachowują dotychczasowy rodzaj skutku.
 *
 * @param settings Ustawienia klasyfikacji wykonania zdalnego.
 * @param action Nazwa narzędzia i jego rodzaj skutku ubocznego.
 * @param target Cel wykonania sesji albo wartość `undefined`, gdy cel nie jest znany.
 * @returns Rodzaj skutku, według którego oceniać działanie, host celu i pierwotny rodzaj skutku.
 */
function classifyForTarget(settings: RemoteClassification, action: { tool: string; sideEffects: SideEffectKind }, target: TargetFacts | undefined): TargetClassification {
  const unchanged: TargetClassification = { sideEffects: action.sideEffects, host: undefined, underlying: undefined };
  if (target === undefined || target.kind === "local" || !settings.asNetwork || !settings.tools.has(action.tool)) return unchanged;
  return { sideEffects: "network", host: target.host, underlying: action.sideEffects === "network" ? undefined : action.sideEffects };
}

/**
 * Rozpoznaje program powłoki łączący się z hostem zdalnym (na przykład `ssh` albo `scp`).
 *
 * @param settings Ustawienia klasyfikacji wykonania zdalnego.
 * @param program Nazwa programu bez ścieżki.
 * @returns Wartość prawdziwą, gdy program należy do listy programów sieciowych.
 */
function isNetworkCommand(settings: RemoteClassification, program: string): boolean {
  return settings.networkCommands.has(program);
}

export { classifyForTarget, isNetworkCommand, remoteClassificationFromConfig };
export type { RemoteClassification, TargetClassification, TargetFacts };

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
