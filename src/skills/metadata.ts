// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Typ umiejętności i budowanie go z pól nagłówka. Zepsuty nagłówek daje umiejętność zastępczą: nazwa
// z katalogu, opis z pierwszego wiersza treści, puste uprawnienia i pozostałe pola pominięte.

import { isFrontmatterBroken } from "./frontmatter.ts";
import type { FrontmatterValue, SkillFrontmatter } from "./frontmatter.ts";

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

interface BuildSkillArgs {
  entry: string;
  directory: string;
  parsed: SkillFrontmatter;
  descriptionLimit: number;
}

function asString(value: FrontmatterValue | undefined): string | undefined {
  return typeof value === "string" && value !== "" ? value : undefined;
}

function asBoolean(value: FrontmatterValue | undefined): boolean | undefined {
  if (typeof value !== "string") return undefined;
  const text = value.toLowerCase().trim();
  if (text === "true" || text === "yes" || text === "on" || text === "1") return true;
  if (text === "false" || text === "no" || text === "off" || text === "0") return false;
  return undefined;
}

function asToolList(value: FrontmatterValue | undefined): string[] {
  if (Array.isArray(value)) return value.filter((item) => item !== "");
  if (typeof value === "string" && value !== "") return value.split(/[,\s]+/).filter((item) => item !== "");
  return [];
}

function toolOf(value: FrontmatterValue | undefined): string | undefined {
  if (typeof value !== "object" || Array.isArray(value)) return undefined;
  return asString(value["tool"]);
}

function firstBodyLine(body: string): string {
  for (const line of body.split("\n")) {
    const trimmed = line.trim();
    if (trimmed !== "") return trimmed;
  }
  return "";
}

/** Składa umiejętność z pól nagłówka; pola opcjonalne dopisuje tylko wtedy, gdy zostały podane. */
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
