// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Flagi ponownego uruchomienia procesu roboczego; brak zmiany listy daje `undefined`.

const NOT_STANDALONE = /^-|^[A-Za-z][A-Za-z0-9+.-]+:\/\//;

function standsAlone(value: string): boolean {
  return !NOT_STANDALONE.test(value) && !value.includes("\x00");
}

function flagArgs(flag: string, value: string | null | undefined): string[] {
  if (!value) return [];
  return standsAlone(value) ? [flag, value] : [flag + "=" + value];
}

/** Po fladze bez znaku równości usuwany jest także następny argument, ponieważ jest jej wartością. */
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
