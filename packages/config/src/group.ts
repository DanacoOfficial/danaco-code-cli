// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/config/src/group.ts
// Responsibility:   Grupy zmiennych w układzie ustalonym przez operatora: zmienna główna ma nazwę DANACO_CODE_CLI_<GRUPA>, a zmienne podrzędne DANACO_<GRUPA>_<NAZWA>.
// Dependencies:     moduły env.
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { envBoolean, envList, envNumber, envOptional, envString } from "./env.ts";
import { processEnvironment } from "./environment.ts";
import type { EnvSource } from "./environment.ts";
import { isVendorVariable } from "./vendor-variables.ts";

/** Rodzaj `optional` nie ma wartości domyślnej. */
type Member =
  | { kind: "string"; fallback: string }
  | { kind: "number"; fallback: number }
  | { kind: "boolean"; fallback: boolean }
  | { kind: "list"; fallback: string[] }
  | { kind: "optional" };

/**
 * Słownik składowych grupy zmiennych, w którym kluczem jest nazwa składowej, a wartością jej
 * opis.
 */
type Members = Record<string, Member>;

/** Typ wartości odczytanej dla pojedynczej składowej, wyznaczony na podstawie jej rodzaju. */
type ValueOf<M extends Member> = M extends { kind: "string" }
  ? string
  : M extends { kind: "number" }
    ? number
    : M extends { kind: "boolean" }
      ? boolean
      : M extends { kind: "list" }
        ? string[]
        : string | undefined;

/**
 * Typ obiektu wartości wszystkich składowych grupy, odwzorowujący każdy klucz na typ wartości
 * składowej.
 */
type Values<M extends Members> = { [K in keyof M]: ValueOf<M[K]> };

/** Opis grupy zmiennych: nazwa grupy, nazwa zmiennej głównej oraz zestaw składowych. */
interface Group<M extends Members> {
  group: string;
  head: string;
  members: M;
}

const HEAD_PREFIX = "DANACO_CODE_CLI_";
const MEMBER_PREFIX = "DANACO_CODE_CLI_";
/** Przedrostek, pod którym dostawca Code CLI zna zmienne grup; nazwy z jego wykazu zachowują tę postać. */
const VENDOR_MEMBER_PREFIX = "DANACO_";

/** Zwraca nazwę zmiennej głównej grupy w postaci `DANACO_CODE_CLI_<GRUPA>`. */
function headName(group: string): string {
  return HEAD_PREFIX + group;
}

/**
 * Zwraca nazwę zmiennej składowej grupy w postaci `DANACO_CODE_CLI_<GRUPA>_<KLUCZ>`; nazwa narzucona przez dostawcę Code CLI
 * (`DANACO_<GRUPA>_<KLUCZ>` z jego wykazu) zachowuje pierwotną postać.
 */
function memberName(group: string, key: string): string {
  const vendorName = VENDOR_MEMBER_PREFIX + group + "_" + key;
  return isVendorVariable(vendorName) ? vendorName : MEMBER_PREFIX + group + "_" + key;
}

/**
 * Każdy moduł deklaruje zmienne przez grupę, więc nazwy powstają w jeden sposób w całym produkcie.
 */
function defineGroup<M extends Members>(group: string, members: M): Group<M> {
  const defined: Group<M> = { group, head: headName(group), members };
  catalog.push(defined);
  return defined;
}

// Ta sama grupa bywa definiowana w kilku sektorach, więc inspekcja musi wykryć sprzeczne opisy.
const catalog: Group<Members>[] = [];

/** Zwraca kopię listy wszystkich grup zdefiniowanych dotychczas w procesie. */
function definedGroups(): Group<Members>[] {
  return [...catalog];
}

/**
 * Opis zmiennej zdefiniowanej w kilku grupach w sposób niezgodny, wraz z wszystkimi jej
 * definicjami.
 */
interface MemberConflict {
  name: string;
  definitions: Member[];
}

/** Sprzeczność sprawia, że wynik odczytu zależy od tego, który sektor czyta zmienną. */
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
 * Odczytuje wartości wszystkich składowych grupy ze wskazanego środowiska, stosując wartości
 * domyślne dla zmiennych nieustawionych.
 */
function readGroup<M extends Members>(group: Group<M>, env: EnvSource = processEnvironment()): Values<M> {
  const values: Record<string, unknown> = {};
  for (const [key, member] of Object.entries(group.members))
    values[key] = readMember(env, memberName(group.group, key), member);
  return values as Values<M>;
}

/** Zwraca nazwy zmiennych grupy: zmienną główną oraz zmienne wszystkich składowych. */
function groupNames<M extends Members>(group: Group<M>): string[] {
  return [group.head, ...Object.keys(group.members).map((key) => memberName(group.group, key))];
}

/**
 * Odczytuje wartość zmiennej głównej grupy; zwraca `undefined`, gdy zmienna nie jest ustawiona.
 */
function readHead<M extends Members>(group: Group<M>, env: EnvSource = processEnvironment()): string | undefined {
  return envOptional(env, group.head);
}

/**
 * Zmienna główna działa jak wyłącznik całej grupy; brak zmiennej lub inna wartość daje domyślną.
 */
function isGroupEnabled<M extends Members>(
  group: Group<M>,
  env: EnvSource = processEnvironment(),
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

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
