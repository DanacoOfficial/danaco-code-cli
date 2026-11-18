// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł grup zmiennych. Odpowiada za układ drzewa ustalony przez operatora: zmienna główna
// grupy ma pełną nazwę DANACO_CODE_CLI_<GRUPA>, zmienne pod nią nazwy DANACO_<GRUPA>_<NAZWA>.

import { envBoolean, envList, envNumber, envOptional, envString } from "./env.ts";
import type { EnvSource } from "./env.ts";

// --- Opis jednej zmiennej grupy i typy wartości wyprowadzane z opisu ---
/**
 * Opis jednej zmiennej podrzędnej: rodzaj wartości i wartość domyślna. Rodzaj `optional` nie ma
 * wartości domyślnej.
 */
type Member =
  | { kind: "string"; fallback: string }
  | { kind: "number"; fallback: number }
  | { kind: "boolean"; fallback: boolean }
  | { kind: "list"; fallback: string[] }
  | { kind: "optional" };

/** Zmienne podrzędne grupy, kluczowane końcówką nazwy (np. `PORT`). */
type Members = Record<string, Member>;

/** Typ wartości wynikający z rodzaju zmiennej. */
type ValueOf<M extends Member> = M extends { kind: "string" }
  ? string
  : M extends { kind: "number" }
    ? number
    : M extends { kind: "boolean" }
      ? boolean
      : M extends { kind: "list" }
        ? string[]
        : string | undefined;

/** Typ obiektu z odczytanymi wartościami całej grupy. */
type Values<M extends Members> = { [K in keyof M]: ValueOf<M[K]> };

// --- Grupa: nazwa, zmienna główna i zmienne podrzędne ---
/**
 * Grupa zmiennych: `group` to nazwa grupy (np. `API_GATEWAY`), `head` pełna nazwa zmiennej
 * głównej, `members` zmienne podrzędne.
 */
interface Group<M extends Members> {
  group: string;
  head: string;
  members: M;
}

// --- Budowa nazw zmiennej głównej i zmiennych podrzędnych ---
/** Przedrostek pełnej nazwy zmiennej głównej grupy. */
const HEAD_PREFIX = "DANACO_CODE_CLI_";
/** Przedrostek skróconych nazw zmiennych podrzędnych. */
const MEMBER_PREFIX = "DANACO_";

/** Zwraca pełną nazwę zmiennej głównej, np. `DANACO_CODE_CLI_API_GATEWAY`. */
function headName(group: string): string {
  return HEAD_PREFIX + group;
}

/** Zwraca skróconą nazwę zmiennej podrzędnej, np. `DANACO_API_GATEWAY_PORT`. */
function memberName(group: string, key: string): string {
  return MEMBER_PREFIX + group + "_" + key;
}

// --- Definicja grupy przez sektor ---
/**
 * Definiuje grupę. Każdy sektor deklaruje nią własne zmienne, dzięki czemu nazwy powstają w jeden
 * sposób w całym silniku.
 */
function defineGroup<M extends Members>(group: string, members: M): Group<M> {
  const defined: Group<M> = { group, head: headName(group), members };
  catalog.push(defined);
  return defined;
}

// Wykaz zbiera grupy zdefiniowane w załadowanych modułach. Ta sama grupa bywa definiowana w kilku
// sektorach, dlatego inspekcja musi wykryć zmienną opisaną w nich sprzecznie.
const catalog: Group<Members>[] = [];

/** Zwraca kopię wykazu grup zdefiniowanych dotąd w procesie. */
function definedGroups(): Group<Members>[] {
  return [...catalog];
}

/** Zmienna opisana w różnych definicjach grupy innym rodzajem albo inną wartością domyślną. */
interface MemberConflict {
  name: string;
  definitions: Member[];
}

/**
 * Wyszukuje zmienne, których definicje w różnych miejscach różnią się rodzajem albo wartością
 * domyślną. Taka sprzeczność sprawia, że wynik odczytu zależy od tego, który sektor czyta zmienną.
 */
function findMemberConflicts(groups: Group<Members>[] = catalog): MemberConflict[] {
  const seen = new Map<string, Member[]>();
  for (const group of groups) {
    for (const [key, member] of Object.entries(group.members)) {
      const name = memberName(group.group, key);
      const list = seen.get(name) ?? [];
      list.push(member);
      seen.set(name, list);
    }
  }
  const conflicts: MemberConflict[] = [];
  for (const [name, definitions] of seen) {
    const shapes = new Set(definitions.map((member) => JSON.stringify(member)));
    if (shapes.size > 1) conflicts.push({ name, definitions });
  }
  return conflicts;
}

// --- Odczyt wartości grupy ze środowiska z wartościami domyślnymi ---
/** Czyta jedną zmienną zgodnie z jej rodzajem. */
function readMember(env: EnvSource, name: string, member: Member): unknown {
  switch (member.kind) {
    case "string":
      return envString(env, name, member.fallback);
    case "number":
      return envNumber(env, name, member.fallback);
    case "boolean":
      return envBoolean(env, name, member.fallback);
    case "list":
      return envList(env, name, member.fallback);
    case "optional":
      return envOptional(env, name);
  }
}

/**
 * Czyta wszystkie zmienne grupy z podanego środowiska i zwraca obiekt wartości o typach
 * wynikających z definicji.
 */
function readGroup<M extends Members>(group: Group<M>, env: EnvSource = process.env): Values<M> {
  const values: Record<string, unknown> = {};
  for (const [key, member] of Object.entries(group.members))
    values[key] = readMember(env, memberName(group.group, key), member);
  return values as Values<M>;
}

// --- Wykaz wszystkich nazw grupy, do inspektora konfiguracji ---
/** Zwraca nazwę zmiennej głównej i nazwy wszystkich zmiennych podrzędnych grupy. */
function groupNames<M extends Members>(group: Group<M>): string[] {
  return [group.head, ...Object.keys(group.members).map((key) => memberName(group.group, key))];
}

// --- Zmienna główna grupy ---
/** Czyta wartość zmiennej głównej grupy; brak zmiennej albo pusta wartość daje `undefined`. */
function readHead<M extends Members>(group: Group<M>, env: EnvSource = process.env): string | undefined {
  return envOptional(env, group.head);
}

/**
 * Sprawdza, czy grupa jest włączona. Zmienna główna działa jak wyłącznik całej grupy: słowa
 * `0`, `false`, `no`, `off` wyłączają, `1`, `true`, `yes`, `on` włączają, a brak zmiennej albo
 * inna wartość daje wartość domyślną.
 */
function isGroupEnabled<M extends Members>(
  group: Group<M>,
  env: EnvSource = process.env,
  fallback = true,
): boolean {
  return envBoolean(env, group.head, fallback);
}

export {
  defineGroup,
  definedGroups,
  findMemberConflicts,
  readGroup,
  groupNames,
  headName,
  memberName,
  readHead,
  isGroupEnabled,
};
export type { Group, Member, MemberConflict, Members, Values };
