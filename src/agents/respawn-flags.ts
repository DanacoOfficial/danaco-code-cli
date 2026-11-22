// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// Danaco Code — moduł agents/respawn-flags.
//
// Odpowiedzialność: moduł przekształca listę flag wiersza poleceń procesu roboczego przy jego
// ponownym uruchomieniu, dodając, usuwając lub zastępując flagi; brak zmiany listy sygnalizowany
// jest wartością undefined.
//
// Zależności: brak zależności zewnętrznych.
//
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Holding Group Sp. z o.o.

const NOT_STANDALONE = /^-|^[A-Za-z][A-Za-z0-9+.-]+:\/\//;

/**
 * Ustala, czy wartość flagi może wystąpić jako osobny argument, to jest nie zaczyna się od myślnika
 * ani przedrostka schematu adresu i nie zawiera znaku zerowego.
 *
 * @param value Wartość flagi podlegająca sprawdzeniu.
 * @returns Wartość prawdziwa, gdy wartość może stać jako osobny argument; w przeciwnym razie fałszywa.
 */
function standsAlone(value: string): boolean {
  return !NOT_STANDALONE.test(value) && !value.includes("\x00");
}

/**
 * Buduje argumenty wiersza poleceń dla flagi i jej wartości, wybierając postać z osobnym argumentem
 * albo postać łączoną znakiem równości.
 *
 * @param flag Nazwa flagi wraz z przedrostkiem.
 * @param value Wartość flagi; wartość pusta, null lub undefined daje pustą listę argumentów.
 * @returns Lista argumentów reprezentujących flagę z wartością; pusta, gdy wartość nie jest podana.
 */
function flagArgs(flag: string, value: string | null | undefined): string[] {
  if (!value) return [];
  return standsAlone(value) ? [flag, value] : [flag + "=" + value];
}

/**
 * Usuwa z listy flag wskazane nazwy wraz z ich wartościami. Po fladze zapisanej bez znaku równości
 * usuwany jest także następny argument, ponieważ stanowi jej wartość.
 *
 * @param flags Wejściowa lista flag.
 * @param names Nazwy flag do usunięcia.
 * @returns Nowa lista flag pozbawiona wskazanych flag i ich wartości.
 */
function withoutFlags(flags: readonly string[], names: readonly string[]): string[] {
  const kept: string[] = [];
  for (let index = 0; index < flags.length; index++) {
    const current = flags[index] as string;
    if (names.some((name) => current === name || current.startsWith(name + "="))) {
      if (current.indexOf("=") === -1 && flags[index + 1] !== undefined) index++;
      continue;
    }
    kept.push(current);
  }
  return kept;
}

/**
 * Porównuje dwie listy flag pod względem długości oraz kolejności elementów.
 *
 * @param left Pierwsza lista flag.
 * @param right Druga lista flag.
 * @returns Wartość prawdziwa, gdy listy są identyczne co do długości i kolejności; inaczej fałszywa.
 */
function sameFlags(left: readonly string[], right: readonly string[]): boolean {
  return left.length === right.length && left.every((flag, index) => flag === right[index]);
}

/**
 * Ustawia lub usuwa flagę ponownego uruchomienia, zastępując jej dotychczasowe wystąpienia i aliasy.
 *
 * @param flags Wejściowa lista flag.
 * @param flag Nazwa flagi do ustawienia.
 * @param aliases Alternatywne nazwy flagi usuwane wraz z główną nazwą.
 * @param value Nowa wartość flagi; wartość null usuwa flagę.
 * @returns Nowa lista flag albo wartość undefined, gdy wynik jest identyczny z listą wejściową.
 */
function setRespawnFlag(
  flags: readonly string[],
  flag: string,
  aliases: readonly string[],
  value: string | null,
): string[] | undefined {
  const cleared = withoutFlags(flags, [flag, ...aliases]);
  const next = value === null ? cleared : [...cleared, ...flagArgs(flag, value)];
  return sameFlags(next, flags) ? undefined : next;
}

/**
 * Dodaje flagę ponownego uruchomienia, o ile jej argumenty nie występują już kolejno w liście.
 *
 * @param flags Wejściowa lista flag.
 * @param flag Nazwa dodawanej flagi.
 * @param value Wartość dodawanej flagi; wartość pusta lub niezdefiniowana daje pustą listę argumentów.
 * @returns Nowa lista flag z dołączoną flagą albo wartość undefined, gdy flaga już występuje.
 */
function appendRespawnFlag(
  flags: readonly string[],
  flag: string,
  value: string | null | undefined,
): string[] | undefined {
  const added = flagArgs(flag, value);
  for (let start = 0; start <= flags.length - added.length; start++) {
    if (added.every((item, offset) => flags[start + offset] === item)) return undefined;
  }
  return [...flags, ...added];
}

export { standsAlone, flagArgs, withoutFlags, setRespawnFlag, appendRespawnFlag };

// Copyright (c) 2026 Danaco Holding Group Sp. z o.o. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe; wykorzystanie i redystrybucja wyłącznie na podstawie odrębnej licencji.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
