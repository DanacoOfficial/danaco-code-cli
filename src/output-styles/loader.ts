// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Wczytywanie stylów wyjścia z plików .md (frontmatter name, description, keep-coding-instructions,
// force-for-plugin) oraz ze stylów pluginów. force-for-plugin obowiązuje tylko w stylach pluginów.

import { readdirSync, readFileSync } from "node:fs";
import { basename, join } from "node:path";
import { parseSkillFrontmatter } from "../skills/frontmatter.ts";
import type { FrontmatterValue } from "../skills/frontmatter.ts";
import type { OutputStyle } from "./styles.ts";

/** Warstwa ustawień, z której pochodzi plik stylu. */
type OutputStyleLayerSource = "user" | "project" | "policy";

interface ParsedOutputStyle {
  readonly style: OutputStyle;
  readonly warnings: readonly string[];
}

const DESCRIPTION_LIMIT = 100;

/** Rozpoznaje wartości logiczne frontmatteru; nieznana wartość daje undefined (brak deklaracji). */
function coerceBoolean(value: FrontmatterValue | undefined): boolean | undefined {
  if (typeof value !== "string") return undefined;
  const text = value.toLowerCase().trim();
  if (text === "1" || text === "true" || text === "yes" || text === "on") return true;
  if (text === "0" || text === "false" || text === "no" || text === "off") return false;
  return undefined;
}

/** Opis z frontmatteru musi być niepustym napisem; inne kształty są pomijane. */
function frontmatterDescription(value: FrontmatterValue | undefined): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return trimmed === "" ? undefined : trimmed;
}

/** Opis zastępczy z treści: pierwszy niepusty wiersz (albo jego nagłówek), przycięty do limitu. */
function descriptionFromBody(body: string, fallback: string): string {
  for (const line of body.split("\n")) {
    const trimmed = line.trim();
    if (trimmed === "") continue;
    const heading = /^#+\s+(\S.*)$/.exec(trimmed);
    const text = heading?.[1] ?? trimmed;
    return text.length > DESCRIPTION_LIMIT ? text.slice(0, DESCRIPTION_LIMIT - 3) + "..." : text;
  }
  return fallback;
}

function styleName(fileName: string): string {
  return basename(fileName).replace(/\.md$/i, "");
}

function frontmatterName(value: FrontmatterValue | undefined, fallback: string): string {
  if (typeof value !== "string") return fallback;
  const trimmed = value.trim();
  return trimmed === "" ? fallback : trimmed;
}

/** Parsuje pojedynczy plik stylu z warstwy ustawień; force-for-plugin jest tu ignorowane z ostrzeżeniem. */
function parseOutputStyleFile(
  fileName: string,
  text: string,
  source: OutputStyleLayerSource,
  baseDir?: string,
): ParsedOutputStyle {
  const parsed = parseSkillFrontmatter(text);
  const fields = parsed.fields;
  const fallbackName = styleName(fileName);
  const name = frontmatterName(fields.name, fallbackName);
  const description =
    frontmatterDescription(fields.description) ?? descriptionFromBody(parsed.body, `Custom ${fallbackName} output style`);
  const keepCodingInstructions = coerceBoolean(fields["keep-coding-instructions"]) ?? false;
  const warnings: string[] = [];
  if (fields["force-for-plugin"] !== undefined) {
    warnings.push(
      `Output style "${name}" has force-for-plugin set, but this option only applies to plugin output styles. Ignoring.`,
    );
  }
  const style: OutputStyle = {
    name,
    description,
    prompt: parsed.body.trim(),
    source,
    keepCodingInstructions,
    ...(baseDir !== undefined ? { baseDir } : {}),
  };
  return { style, warnings };
}

/** Parsuje styl pluginu; nazwa jest kwalifikowana prefiksem pluginu, force-for-plugin obowiązuje. */
function parsePluginOutputStyleFile(fileName: string, text: string, pluginName: string): OutputStyle {
  const parsed = parseSkillFrontmatter(text);
  const fields = parsed.fields;
  const localName = frontmatterName(fields.name, styleName(fileName));
  const name = `${pluginName}:${localName}`;
  const description =
    frontmatterDescription(fields.description) ?? descriptionFromBody(parsed.body, `Output style from ${pluginName} plugin`);
  const keepCodingInstructions = coerceBoolean(fields["keep-coding-instructions"]) ?? false;
  const forceForPlugin = coerceBoolean(fields["force-for-plugin"]);
  return {
    name,
    description,
    prompt: parsed.body.trim(),
    source: "plugin",
    keepCodingInstructions,
    ...(forceForPlugin !== undefined ? { forceForPlugin } : {}),
  };
}

/** Wczytuje wszystkie pliki .md z katalogu; katalog nieobecny daje pusty wynik. */
function loadOutputStyleDirectory(
  directory: string,
  source: OutputStyleLayerSource,
): { styles: OutputStyle[]; warnings: string[] } {
  let entries: string[];
  try {
    entries = readdirSync(directory).sort();
  } catch {
    return { styles: [], warnings: [] };
  }
  const styles: OutputStyle[] = [];
  const warnings: string[] = [];
  for (const entry of entries) {
    if (!entry.toLowerCase().endsWith(".md")) continue;
    let text: string;
    try {
      text = readFileSync(join(directory, entry), "utf8");
    } catch {
      continue;
    }
    const parsed = parseOutputStyleFile(entry, text, source, directory);
    styles.push(parsed.style);
    warnings.push(...parsed.warnings);
  }
  return { styles, warnings };
}

export { parseOutputStyleFile, parsePluginOutputStyleFile, loadOutputStyleDirectory };
export type { OutputStyleLayerSource, ParsedOutputStyle };
