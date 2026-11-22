// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł: wczytywanie definicji stylów wyjścia z plików Markdown oraz ze stylów pluginów.
// Odpowiedzialność: moduł parsuje pliki stylów wyjścia z warstw ustawień oraz z pluginów, odczytując
// z ich frontmatteru pola name, description, keep-coding-instructions i force-for-plugin, buduje na
// ich podstawie definicje stylów oraz wczytuje wszystkie pliki stylów z zadanego katalogu. Pole
// force-for-plugin jest honorowane wyłącznie w stylach pochodzących z pluginów; w stylach warstw
// ustawień jest ignorowane z ostrzeżeniem. Plik większy niż dozwolony rozmiar, plik bez treści
// instrukcji oraz plik o nazwie zastrzeżonej dla stylu domyślnego nie są rejestrowane i zgłaszają
// ostrzeżenie.
// Zależności: moduł korzysta z funkcji systemu plików modułu node:fs, z funkcji ścieżek modułu
// node:path oraz z parsera frontmatteru i jego typu z pakietu skills, a także z nazwy stylu domyślnego i
// typu OutputStyle modułu styles.

import { readdirSync, readFileSync, statSync } from "node:fs";
import { basename, join } from "node:path";
import { parseSkillFrontmatter } from "../skills/frontmatter.ts";
import type { FrontmatterValue } from "../skills/frontmatter.ts";
import { DEFAULT_STYLE_NAME } from "./styles.ts";
import type { OutputStyle } from "./styles.ts";

/** Warstwa ustawień, z której pochodzi plik stylu. */
type OutputStyleLayerSource = "user" | "project" | "policy";

/**
 * Interfejs opisuje wynik odczytu stylu wyjścia, czyli styl oraz listę ostrzeżeń zgłoszonych podczas odczytu.
 */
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

/** Funkcja wyprowadza opis zastępczy z treści jako pierwszy niepusty wiersz albo jego nagłówek, przycięty do limitu. */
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

/**
 * Parsuje pojedynczy plik stylu wyjścia pochodzący z warstwy ustawień i buduje jego definicję.
 * Nazwa stylu jest odczytywana z frontmatteru, a w razie jej braku wyprowadzana z nazwy pliku; opis
 * pochodzi z frontmatteru albo z pierwszego istotnego wiersza treści. Pole force-for-plugin jest w
 * tej warstwie ignorowane, a jego obecność jest sygnalizowana ostrzeżeniem.
 *
 * @param fileName Nazwa pliku stylu, z której wyprowadzana jest zapasowa nazwa stylu.
 * @param text Pełna treść pliku stylu obejmująca frontmatter oraz ciało Markdown.
 * @param source Warstwa ustawień, z której pochodzi plik stylu.
 * @param baseDir Opcjonalny katalog bazowy pliku stylu dołączany do definicji, gdy jest podany.
 * @returns Struktura ParsedOutputStyle z gotową definicją stylu oraz listą ostrzeżeń parsowania.
 */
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
    frontmatterDescription(fields.description) ?? descriptionFromBody(parsed.body, `Własny styl odpowiedzi ${fallbackName}`);
  const keepCodingInstructions = coerceBoolean(fields["keep-coding-instructions"]) ?? false;
  const warnings: string[] = [];
  if (fields["force-for-plugin"] !== undefined) {
    warnings.push(
      `Styl odpowiedzi „${name}” ma ustawione pole force-for-plugin, które dotyczy wyłącznie stylów pochodzących z pluginów, więc zostało zignorowane.`,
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

/**
 * Parsuje plik stylu wyjścia pochodzący z pluginu i buduje jego definicję. Nazwa stylu jest
 * kwalifikowana prefiksem nazwy pluginu w postaci `plugin:styl`, co zapewnia jej jednoznaczność w
 * rejestrze. Pole force-for-plugin jest w tej warstwie honorowane i, gdy jest zadeklarowane,
 * dołączane do definicji stylu.
 *
 * @param fileName Nazwa pliku stylu, z której wyprowadzana jest lokalna nazwa stylu w razie braku deklaracji.
 * @param text Pełna treść pliku stylu obejmująca frontmatter oraz ciało Markdown.
 * @param pluginName Nazwa pluginu stanowiąca prefiks kwalifikujący nazwę stylu.
 * @returns Definicja OutputStyle pochodząca z pluginu wraz z opcjonalną flagą wymuszenia.
 */
function parsePluginOutputStyleFile(fileName: string, text: string, pluginName: string): OutputStyle {
  const parsed = parseSkillFrontmatter(text);
  const fields = parsed.fields;
  const localName = frontmatterName(fields.name, styleName(fileName));
  const name = `${pluginName}:${localName}`;
  const description =
    frontmatterDescription(fields.description) ?? descriptionFromBody(parsed.body, `Styl odpowiedzi z pluginu ${pluginName}`);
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

/**
 * Ustala przyczynę, dla której zdefiniowany w pliku styl nie może zostać zarejestrowany. Styl o nazwie
 * zastrzeżonej dla stylu domyślnego zastąpiłby go w rejestrze, a styl bez treści instrukcji usunąłby
 * instrukcje kodu, nie dodając żadnych wytycznych w ich miejsce.
 *
 * @param style Definicja stylu odczytana z pliku.
 * @param fileName Nazwa pliku stylu, wskazywana w komunikacie.
 * @returns Komunikat o przyczynie odrzucenia albo undefined, gdy styl jest poprawny.
 */
function styleProblem(style: OutputStyle, fileName: string): string | undefined {
  if (style.name.toLowerCase() === DEFAULT_STYLE_NAME) {
    return `Plik stylu „${fileName}” używa nazwy „${DEFAULT_STYLE_NAME}” zastrzeżonej dla stylu domyślnego, więc został pominięty.`;
  }
  if (style.prompt === "") {
    return `Plik stylu „${fileName}” nie zawiera treści instrukcji po frontmatterze, więc został pominięty.`;
  }
  return undefined;
}

/**
 * Wczytuje wszystkie pliki Markdown z zadanego katalogu stylów wyjścia i buduje ich definicje.
 * Wpisy katalogu są odczytywane w porządku leksykograficznym; pliki bez rozszerzenia `.md` oraz
 * pliki, których odczyt nie powiódł się, są pomijane po cichu. Plik większy niż dozwolony rozmiar, plik
 * bez treści instrukcji oraz plik o nazwie zastrzeżonej dla stylu domyślnego są pomijane z ostrzeżeniem.
 * Nieobecność katalogu nie jest traktowana jako błąd i skutkuje pustym wynikiem.
 *
 * @param directory Ścieżka katalogu, z którego wczytywane są pliki stylów wyjścia.
 * @param source Warstwa ustawień przypisywana wszystkim wczytanym stylom.
 * @param maxFileBytes Największy dozwolony rozmiar pliku stylu w bajtach; bez wartości rozmiar nie jest ograniczany.
 * @returns Obiekt z listą wczytanych stylów oraz zbiorczą listą ostrzeżeń.
 */
function loadOutputStyleDirectory(
  directory: string,
  source: OutputStyleLayerSource,
  maxFileBytes?: number,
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
    const path = join(directory, entry);
    let text: string;
    try {
      if (maxFileBytes !== undefined && statSync(path).size > maxFileBytes) {
        warnings.push(`Plik stylu „${entry}” przekracza dozwolony rozmiar ${maxFileBytes} bajtów, więc został pominięty.`);
        continue;
      }
      text = readFileSync(path, "utf8");
    } catch {
      continue;
    }
    const parsed = parseOutputStyleFile(entry, text, source, directory);
    const problem = styleProblem(parsed.style, entry);
    if (problem !== undefined) {
      warnings.push(problem);
      continue;
    }
    styles.push(parsed.style);
    warnings.push(...parsed.warnings);
  }
  return { styles, warnings };
}

export { parseOutputStyleFile, parsePluginOutputStyleFile, loadOutputStyleDirectory };
export type { OutputStyleLayerSource, ParsedOutputStyle };

// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe produktu Danaco Code udostępniane na warunkach licencji własnościowej;
// redystrybucja oraz modyfikacja bez pisemnej zgody podmiotu uprawnionego są zabronione.
// Wsparcie: support@danaco-group.pl.
// Koniec pliku.
