// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł grup zmiennych. Odpowiada za układ drzewa ustalony przez operatora: zmienna główna
// grupy ma pełną nazwę DANACO_CODE_CLI_<GRUPA>, zmienne pod nią nazwy DANACO_<GRUPA>_<NAZWA>.

import { envBoolean, envList, envNumber, envOptional, envString } from "./env.ts";
import type { EnvSource } from "./env.ts";

// --- Opis jednej zmiennej grupy i typy wartości wyprowadzane z opisu ---
type Member =
  | { kind: "string"; fallback: string }
  | { kind: "number"; fallback: number }
  | { kind: "boolean"; fallback: boolean }
  | { kind: "list"; fallback: string[] }
  | { kind: "optional" };

type Members = Record<string, Member>;

type ValueOf<M extends Member> = M extends { kind: "string" }
  ? string
  : M extends { kind: "number" }
    ? number
    : M extends { kind: "boolean" }
      ? boolean
      : M extends { kind: "list" }
        ? string[]
        : string | undefined;

type Values<M extends Members> = { [K in keyof M]: ValueOf<M[K]> };

// --- Grupa: nazwa, zmienna główna i zmienne podrzędne ---
interface Group<M extends Members> {
  group: string;
  head: string;
  members: M;
}

// --- Budowa nazw zmiennej głównej i zmiennych podrzędnych ---
const HEAD_PREFIX = "DANACO_CODE_CLI_";
const MEMBER_PREFIX = "DANACO_";

function headName(group: string): string {
  return HEAD_PREFIX + group;
}

function memberName(group: string, key: string): string {
  return MEMBER_PREFIX + group + "_" + key;
}

// --- Definicja grupy przez sektor ---
function defineGroup<M extends Members>(group: string, members: M): Group<M> {
  return { group, head: headName(group), members };
}

// --- Odczyt wartości grupy ze środowiska z wartościami domyślnymi ---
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

function readGroup<M extends Members>(group: Group<M>, env: EnvSource = process.env): Values<M> {
  const values: Record<string, unknown> = {};
  for (const [key, member] of Object.entries(group.members))
    values[key] = readMember(env, memberName(group.group, key), member);
  return values as Values<M>;
}

// --- Wykaz wszystkich nazw grupy, do inspektora konfiguracji ---
function groupNames<M extends Members>(group: Group<M>): string[] {
  return [group.head, ...Object.keys(group.members).map((key) => memberName(group.group, key))];
}

export { defineGroup, readGroup, groupNames, headName, memberName };
export type { Group, Member, Members, Values };
