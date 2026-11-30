// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: limits (grupa programów katalogu Danaco Code).
// Odpowiedzialność: moduł wyznacza limity zasobów pojedynczego uruchomienia programu po
//   zastosowaniu limitów narzuconych przez Operatora oraz buduje fragmenty polecenia powłoki
//   egzekwujące te limity. Obejmuje ograniczenia pamięci wirtualnej, czasu procesora oraz
//   obniżenie priorytetu wykonania.
// Zależności: typ ustawień grupy programów oraz funkcja cytowania argumentów powłoki.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import type { ProgramsSettings } from "./settings.ts";
import { quote } from "./text.ts";

/**
 * Limity zasobów pojedynczego uruchomienia obowiązujące po zastosowaniu limitów Operatora.
 * Pole `memMb` określa limit pamięci wirtualnej w megabajtach, pole `cpuS` limit czasu procesora
 * w sekundach, a pole `nice` wartość obniżenia priorytetu; wartość zero oznacza brak danego
 * ograniczenia.
 */
interface RunLimits {
  memMb: number;
  cpuS: number;
  nice: number;
  /** Nazwy parametrów, których wartość obniżono do limitu narzuconego przez Operatora. */
  clamped: string[];
}

interface LimitInput {
  max_mem_mb?: number;
  max_cpu_s?: number;
  nice?: number;
}

function capped(requested: number, limit: number, name: string, clamped: string[]): number {
  if (limit === 0) return requested;
  if (requested === 0) return limit;
  if (requested > limit) clamped.push(name);
  return Math.min(requested, limit);
}

/**
 * Wyznacza obowiązujące limity zasobów uruchomienia na podstawie wartości żądanych oraz limitów
 * Operatora. Wartość zero lub brak parametru oznacza przyjęcie limitu Operatora, a wartość
 * przekraczająca limit Operatora jest obniżana do tego limitu i odnotowywana.
 *
 * @param input Żądane limity pamięci, czasu procesora oraz obniżenia priorytetu.
 * @param settings Ustawienia grupy programów zawierające limity Operatora.
 * @returns Zestaw obowiązujących limitów wraz z wykazem parametrów obniżonych do limitu Operatora.
 */
function runLimits(input: LimitInput, settings: ProgramsSettings): RunLimits {
  const clamped: string[] = [];
  return {
    memMb: capped(input.max_mem_mb ?? 0, settings.maxMemMb, "max_mem_mb", clamped),
    cpuS: capped(input.max_cpu_s ?? 0, settings.maxCpuS, "max_cpu_s", clamped),
    nice: Math.min(19, Math.max(input.nice ?? 0, settings.nice)),
    clamped,
  };
}

/**
 * Buduje fragment skryptu powłoki ustawiający limity zasobów przed właściwym poleceniem. Fragment
 * ustawia ograniczenia pamięci wirtualnej oraz czasu procesora, gdy są określone, i kończy się
 * operatorem połączenia poleceń.
 *
 * @param limits Obowiązujące limity zasobów uruchomienia.
 * @returns Fragment skryptu zakończony operatorem połączenia poleceń albo pusty napis, gdy
 *   żadne ograniczenie nie obowiązuje.
 */
function limitPrelude(limits: RunLimits): string {
  const parts: string[] = [];
  if (limits.memMb > 0) parts.push("ulimit -v " + String(limits.memMb * 1024));
  if (limits.cpuS > 0) parts.push("ulimit -t " + String(limits.cpuS));
  return parts.map((part) => part + " && ").join("");
}

/**
 * Buduje wywołanie polecenia w osobnej powłoce, poprzedzone obniżeniem priorytetu wykonania,
 * gdy wartość obniżenia jest dodatnia. Polecenie jest cytowane jako pojedynczy argument powłoki.
 *
 * @param limits Obowiązujące limity zasobów uruchomienia, w tym wartość obniżenia priorytetu.
 * @param command Treść polecenia powłoki do wykonania.
 * @returns Fragment polecenia uruchamiający powłokę z poleceniem i opcjonalnym obniżeniem
 *   priorytetu.
 */
function commandWords(limits: RunLimits, command: string): string {
  return (limits.nice > 0 ? "nice -n " + String(limits.nice) + " " : "") + "bash -c " + quote(command);
}

export { runLimits, limitPrelude, commandWords };
export type { RunLimits, LimitInput };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
