// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: metadata (sektor umiejętności Danaco Code).
// Odpowiedzialność: moduł definiuje typ umiejętności oraz buduje jej instancję
//   z pól nagłówka. Nagłówek uszkodzony daje umiejętność zastępczą o nazwie
//   przejętej z katalogu, opisie z pierwszego wiersza treści, pustym zbiorze
//   uprawnień i pominiętych polach pozostałych.
// Zależności: moduł `frontmatter` sektora umiejętności.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { isFrontmatterBroken } from "./frontmatter.ts";
import type { FrontmatterValue, SkillFrontmatter } from "./frontmatter.ts";

/**
 * Umiejętność wczytana z pliku SKILL.md. Pola opisują tożsamość umiejętności
 * (nazwa, opis, katalog, treść), listę dozwolonych narzędzi oraz opcjonalne
 * parametry wywołania i metadane; pole `broken` oznacza umiejętność zbudowaną
 * z nagłówka uszkodzonego.
 */
interface Skill {
  name: string;
  description: string;
  directory: string;
  body: string;
  allowedTools: string[];
  whenToUse?: string;
  userInvocable?: boolean;
  disableModelInvocation?: boolean;
  argumentHint?: string;
  model?: string;
  version?: string;
  license?: string;
  /** Narzędzie wbudowane, którego dotyczy skill (`metadata.tool`); treść doręcza definicja narzędzia. */
  tool?: string;
  broken?: boolean;
}

/**
 * Argumenty budowania umiejętności. Pole `entry` zawiera nazwę katalogu
 * umiejętności, `directory` jego bezwzględną ścieżkę, `parsed` wynik rozłożenia
 * nagłówka, a `descriptionLimit` maksymalną długość opisu.
 */
interface BuildSkillArgs {
  entry: string;
  directory: string;
  parsed: SkillFrontmatter;
  descriptionLimit: number;
}

/**
 * Zwraca wartość pola jako niepusty łańcuch znaków albo wartość nieokreśloną.
 *
 * @param value Wartość pola nagłówka albo wartość nieokreślona.
 * @returns Niepusty łańcuch znaków albo wartość nieokreślona.
 */
function asString(value: FrontmatterValue | undefined): string | undefined {
  return typeof value === "string" && value !== "" ? value : undefined;
}

/**
 * Odczytuje wartość logiczną z pola nagłówka. Wartości `true`, `yes`, `on` oraz
 * `1` oznaczają prawdę, a `false`, `no`, `off` oraz `0` fałsz; pozostałe
 * wartości dają wynik nieokreślony.
 *
 * @param value Wartość pola nagłówka albo wartość nieokreślona.
 * @returns Wartość logiczna albo wartość nieokreślona, gdy pole nie jest
 *   rozpoznawalną wartością logiczną.
 */
function asBoolean(value: FrontmatterValue | undefined): boolean | undefined {
  if (typeof value !== "string") return undefined;
  const text = value.toLowerCase().trim();
  if (text === "true" || text === "yes" || text === "on" || text === "1") return true;
  if (text === "false" || text === "no" || text === "off" || text === "0") return false;
  return undefined;
}

/**
 * Normalizuje pole dozwolonych narzędzi do listy nazw. Listę zwraca po
 * odfiltrowaniu pustych pozycji, a łańcuch znaków rozbija po przecinkach i
 * białych znakach; pozostałe wartości dają listę pustą.
 *
 * @param value Wartość pola nagłówka albo wartość nieokreślona.
 * @returns Lista nazw narzędzi bez pozycji pustych.
 */
function asToolList(value: FrontmatterValue | undefined): string[] {
  if (Array.isArray(value)) return value.filter((item) => item !== "");
  if (typeof value === "string" && value !== "") return value.split(/[,\s]+/).filter((item) => item !== "");
  return [];
}

/**
 * Odczytuje nazwę narzędzia wbudowanego z mapy metadanych. Wartość musi być
 * mapą; pole `tool` zwraca jako niepusty łańcuch znaków albo wartość
 * nieokreśloną.
 *
 * @param value Wartość pola metadanych albo wartość nieokreślona.
 * @returns Nazwa narzędzia wbudowanego albo wartość nieokreślona.
 */
function toolOf(value: FrontmatterValue | undefined): string | undefined {
  if (typeof value !== "object" || Array.isArray(value)) return undefined;
  return asString(value["tool"]);
}

/**
 * Zwraca pierwszy niepusty wiersz treści po przycięciu białych znaków.
 *
 * @param body Treść umiejętności następująca po nagłówku.
 * @returns Pierwszy niepusty wiersz treści albo łańcuch pusty, gdy treść nie
 *   zawiera wierszy niepustych.
 */
function firstBodyLine(body: string): string {
  for (const line of body.split("\n")) {
    const trimmed = line.trim();
    if (trimmed !== "") return trimmed;
  }
  return "";
}

/**
 * Składa umiejętność z pól nagłówka. Nagłówek uszkodzony daje umiejętność
 * zastępczą o nazwie z katalogu, opisie z pierwszego wiersza treści oraz pustym
 * zbiorze uprawnień. Pola opcjonalne zostają dopisane tylko wtedy, gdy zostały
 * podane w nagłówku.
 *
 * @param args Argumenty budowania: nazwa katalogu, ścieżka, wynik rozłożenia
 *   nagłówka oraz limit długości opisu.
 * @returns Zbudowana umiejętność.
 */
function buildSkill(args: BuildSkillArgs): Skill {
  const { entry, directory, parsed, descriptionLimit } = args;
  const body = parsed.body;
  if (isFrontmatterBroken(parsed)) {
    return { name: entry, description: firstBodyLine(body).slice(0, descriptionLimit), directory, body, allowedTools: [], broken: true };
  }
  const fields = parsed.fields;
  const whenToUse = asString(fields["when_to_use"]);
  const argumentHint = asString(fields["argument-hint"]);
  const model = asString(fields["model"]);
  const version = asString(fields["version"]);
  const license = asString(fields["license"]);
  const userInvocable = asBoolean(fields["user-invocable"]);
  const disableModelInvocation = asBoolean(fields["disable-model-invocation"]);
  const tool = toolOf(fields["metadata"]);
  return {
    name: asString(fields["name"]) ?? entry,
    description: asString(fields["description"])?.slice(0, descriptionLimit) ?? "",
    directory,
    body,
    allowedTools: asToolList(fields["allowed-tools"]),
    ...(whenToUse !== undefined ? { whenToUse } : {}),
    ...(argumentHint !== undefined ? { argumentHint } : {}),
    ...(model !== undefined ? { model } : {}),
    ...(version !== undefined ? { version } : {}),
    ...(license !== undefined ? { license } : {}),
    ...(tool !== undefined ? { tool } : {}),
    ...(userInvocable !== undefined ? { userInvocable } : {}),
    ...(disableModelInvocation !== undefined ? { disableModelInvocation } : {}),
  };
}

export { buildSkill, firstBodyLine, asString, asBoolean, asToolList };
export type { Skill, BuildSkillArgs };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
