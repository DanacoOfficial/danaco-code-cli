// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł flag ponownego uruchomienia zadania. Odpowiada za ustawianie i dopisywanie flag, z którymi
// demon uruchomi workera ponownie, bez powielania flag już zapisanych.

// --- Zapis flagi z wartością ---
/** Wzorzec wartości, której nie wolno podać osobnym argumentem: myślnik na początku albo adres. */
const NOT_STANDALONE = /^-|^[A-Za-z][A-Za-z0-9+.-]+:\/\//;

/** Zwraca, czy wartość może stać jako osobny argument po fladze. */
function standsAlone(value: string): boolean {
  return !NOT_STANDALONE.test(value) && !value.includes("\x00");
}

/**
 * Zwraca argumenty flagi z wartością. Pusta wartość daje listę pustą; wartość bezpieczna idzie
 * osobnym argumentem, pozostałe w postaci `flaga=wartość`.
 */
function flagArgs(flag: string, value: string | null | undefined): string[] {
  if (!value) return [];
  return standsAlone(value) ? [flag, value] : [flag + "=" + value];
}

// --- Usuwanie i ustawianie flagi ---
/**
 * Usuwa z listy każde wystąpienie podanych flag. Postać `flaga=wartość` usuwa w całości, a po
 * fladze bez znaku równości usuwa także następny argument jako jej wartość.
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

/** Zwraca, czy dwie listy flag mają te same pozycje w tej samej kolejności. */
function sameFlags(left: readonly string[], right: readonly string[]): boolean {
  return left.length === right.length && left.every((flag, index) => flag === right[index]);
}

/**
 * Ustawia flagę: usuwa jej dotychczasowe wystąpienia oraz wystąpienia aliasów i dopisuje nową
 * wartość; wartość `null` tylko usuwa. Zwraca `undefined`, gdy lista się nie zmieniła.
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
 * Dopisuje flagę z wartością na koniec listy. Zwraca `undefined`, gdy ten sam ciąg argumentów
 * już występuje w liście albo gdy nie ma czego dopisać.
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
