// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Flagi, z którymi demon ponownie uruchamia proces roboczy zadania. Zmiany flag nie powielają
// wpisów już zapisanych, a gdy lista się nie zmienia, funkcje zwracają `undefined`.

/** Wartość zaczynająca się od myślnika lub będąca adresem mogłaby zostać odczytana jako flaga. */
const NOT_STANDALONE = /^-|^[A-Za-z][A-Za-z0-9+.-]+:\/\//;

function standsAlone(value: string): boolean {
  return !NOT_STANDALONE.test(value) && !value.includes("\x00");
}

/** Wartości, które mogłyby zostać odczytane jako flagi, przekazujemy w postaci `flaga=wartość`. */
function flagArgs(flag: string, value: string | null | undefined): string[] {
  if (!value) return [];
  return standsAlone(value) ? [flag, value] : [flag + "=" + value];
}

/** Po fladze bez znaku równości usuwamy także następny argument, bo jest jej wartością. */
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

function sameFlags(left: readonly string[], right: readonly string[]): boolean {
  return left.length === right.length && left.every((flag, index) => flag === right[index]);
}

/** Wartość `null` tylko usuwa flagę. Aliasy flagi są usuwane razem z nią. */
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

/** Ten sam ciąg argumentów nie jest dopisywany po raz drugi. */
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
