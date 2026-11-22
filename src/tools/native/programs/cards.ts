// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: cards (grupa programów katalogu Danaco Code).
// Odpowiedzialność: moduł obsługuje karty programów i powiązane skille: przechowuje stan odczytu
//   kart w sesji, wyznacza znacznik aktualności karty, dzieli opisy i skille na sekcje, składa
//   kartę skróconą i część rozszerzoną oraz rozpoznaje programy katalogu występujące w poleceniu
//   i karty wymagane przed ich użyciem.
// Zależności: typ kontekstu narzędzia, typy indeksu katalogu, funkcje przetwarzania tekstu oraz
//   standardowe funkcje skrótu i systemu plików.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { createHash } from "node:crypto";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import type { ToolContext } from "../core/index.ts";
import type { Catalog, Entry, Skill } from "./catalog.ts";
import { fold, queryWords } from "./text.ts";

const STATE_FILE = "cards.json";
const SECTION_START = /^[A-ZĄĆĘŁŃÓŚŹŻ][^:\n]{2,40}:/;
const PRIORITY_LABELS = ["Wywołanie", "Pułapki"];
const SKIPPED_LABELS = ["Pełna instrukcja"];
const QUERY_SECTIONS = 3;
const WRAPPERS = new Set(["sudo", "env", "time", "nice", "nohup", "exec", "command", "builtin", "xargs", "timeout", "if", "then", "else", "elif", "do", "while", "until", "!"]);

/**
 * Znacznik odczytu karty jednego programu. Pole `at` niesie znacznik czasu odczytu, a pole `etag`
 * znacznik aktualności karty obowiązujący w chwili odczytu.
 */
interface CardMark {
  at: number;
  etag: string;
}

/** Stan odczytu kart w sesji: odwzorowanie nazwy programu na znacznik odczytu jego karty. */
type CardMarks = Record<string, CardMark>;

/**
 * Sekcja opisu albo skilla. Pole `heading` niesie nagłówek sekcji, pusty dla treści sprzed
 * pierwszego nagłówka, a pole `body` pełną treść sekcji wraz z wierszem nagłówka.
 */
interface Section {
  heading: string;
  body: string;
}

/**
 * Odczytuje stan odczytu kart programów z pliku stanu położonego w obszarze grupy programów
 * w katalogu sesji. Gdy plik nie istnieje albo nie zawiera poprawnego obiektu, zwraca stan pusty.
 *
 * @param context Kontekst narzędzia udostępniający obszar sesji.
 * @returns Stan odczytu kart; pusty, gdy pliku stanu brak lub jest nieprawidłowy.
 */
function readMarks(context: ToolContext): CardMarks {
  try {
    const data: unknown = JSON.parse(readFileSync(join(context.session.area("programs"), STATE_FILE), "utf8"));
    return typeof data === "object" && data !== null ? (data as CardMarks) : {};
  } catch {
    return {};
  }
}

/**
 * Dopisuje do stanu odczytu kart znaczniki wskazanych programów wraz z bieżącym czasem i zapisuje
 * zaktualizowany stan w obszarze sesji. Gdy przekazany zbiór jest pusty, operacja nie zmienia
 * stanu.
 *
 * @param context Kontekst narzędzia udostępniający zegar oraz obszar sesji.
 * @param added Odwzorowanie nazwy programu na znacznik aktualności karty do zapisania.
 * @sideeffect Zapisuje plik stanu odczytu kart w obszarze grupy programów w katalogu sesji.
 */
function writeMarks(context: ToolContext, added: ReadonlyMap<string, string>): void {
  if (added.size === 0) return;
  const marks = readMarks(context);
  for (const [name, etag] of added) marks[name] = { at: context.clock.now(), etag };
  context.session.write("programs/" + STATE_FILE, JSON.stringify(marks));
}

function fileSignature(path: string): string {
  try {
    const info = statSync(path);
    return String(info.mtimeMs) + ":" + String(info.size);
  } catch {
    return "";
  }
}

/**
 * Wyznacza znacznik aktualności karty oraz powiązanego skilla. Znacznik zmienia się po zmianie
 * istotnych pól wpisu rejestru albo po zmianie pliku skilla, dzięki czemu pozwala wykryć
 * nieaktualność wcześniej odczytanej karty.
 *
 * @param entry Wpis katalogu opisujący program albo wartość pusta.
 * @param skill Powiązany skill albo wartość pusta.
 * @returns Skrócony znacznik aktualności karty.
 */
function cardEtag(entry: Entry | null, skill: Skill | null): string {
  const parts = [entry?.detailed ?? "", entry?.path ?? "", entry?.version ?? "", entry?.verified ?? "", skill === null ? "" : fileSignature(skill.file)];
  return createHash("sha256").update(parts.join("\n")).digest("hex").slice(0, 8);
}

/**
 * Dzieli opis szczegółowy wpisu na sekcje rozpoznawane po wierszu w postaci „Etykieta: treść”.
 * Treść poprzedzająca pierwszą etykietę trafia do sekcji o pustym nagłówku.
 *
 * @param detailed Opis szczegółowy wpisu katalogu.
 * @returns Lista sekcji opisu w kolejności wystąpienia.
 */
function cardSections(detailed: string): Section[] {
  const sections: Section[] = [];
  for (const line of detailed.split("\n")) {
    const last = sections.at(-1);
    if (SECTION_START.test(line) || last === undefined) {
      const colon = SECTION_START.test(line) ? line.indexOf(":") : -1;
      sections.push({ heading: colon < 0 ? "" : line.slice(0, colon), body: line });
    } else last.body += "\n" + line;
  }
  return sections;
}

function isPriority(section: Section): boolean {
  return PRIORITY_LABELS.some((label) => section.heading.startsWith(label));
}

function headLine(entry: Entry, etag: string): string {
  const parts = [entry.name, "[" + entry.category + "]"];
  if (entry.optional) parts.push("[karta opcjonalna]");
  if (entry.version !== "") parts.push(entry.version);
  parts.push(entry.path === "" ? "-" : entry.path, "etag=" + etag);
  return parts.join(" ");
}

/**
 * Składa kartę skróconą programu złożoną z wiersza nagłówka, wywołania przykładowego oraz sekcji
 * o priorytetowych etykietach. Wywołanie przykładowe jest dodawane tylko wtedy, gdy opis nie
 * zawiera własnej sekcji wywołania.
 *
 * @param entry Wpis katalogu opisujący program.
 * @param etag Znacznik aktualności karty umieszczany w nagłówku.
 * @returns Tekst karty skróconej.
 */
function compactCard(entry: Entry, etag: string): string {
  const sections = cardSections(entry.detailed);
  const lines = [headLine(entry, etag)];
  if (entry.invocation !== "" && !sections.some((section) => section.heading.startsWith("Wywołanie"))) lines.push("Wywołanie: " + entry.invocation);
  for (const label of PRIORITY_LABELS) for (const section of sections) if (section.heading.startsWith(label)) lines.push(section.body);
  return lines.join("\n");
}

/**
 * Składa rozszerzoną część karty złożoną z sekcji opisu, które nie trafiają do karty skróconej
 * ani nie są sekcjami pomijanymi, zachowując kolejność z wpisu.
 *
 * @param entry Wpis katalogu opisujący program.
 * @returns Tekst rozszerzonej części karty.
 */
function cardRest(entry: Entry): string {
  return cardSections(entry.detailed)
    .filter((section) => !isPriority(section) && !SKIPPED_LABELS.some((label) => section.heading.startsWith(label)))
    .map((section) => section.body)
    .join("\n");
}

function withoutFrontmatter(text: string): string {
  if (!text.startsWith("---")) return text;
  const end = text.indexOf("\n---", 3);
  if (end < 0) return text;
  const rest = text.indexOf("\n", end + 1);
  return rest < 0 ? "" : text.slice(rest + 1).replace(/^\n+/, "");
}

/**
 * Odczytuje treść pliku skilla z pominięciem nagłówka metadanych i usuwa końcowe odstępy.
 * Gdy pliku nie da się odczytać, zwraca pusty napis.
 *
 * @param skill Opis skilla wskazujący plik treści.
 * @returns Treść skilla bez nagłówka metadanych albo pusty napis przy błędzie odczytu.
 */
function readSkill(skill: Skill): string {
  try {
    return withoutFrontmatter(readFileSync(skill.file, "utf8")).trimEnd();
  } catch {
    return "";
  }
}

/**
 * Dzieli treść skilla na sekcje według nagłówków drugiego poziomu, pomijając nagłówki wewnątrz
 * bloków kodu. Treść poprzedzająca pierwszy nagłówek trafia do sekcji o pustym nagłówku.
 *
 * @param body Treść skilla bez nagłówka metadanych.
 * @returns Lista sekcji skilla w kolejności wystąpienia.
 */
function skillSections(body: string): Section[] {
  const sections: Section[] = [];
  let fenced = false;
  for (const line of body.split("\n")) {
    if (line.startsWith("```")) fenced = !fenced;
    const last = sections.at(-1);
    if (!fenced && line.startsWith("## ")) sections.push({ heading: line.slice(3).trim(), body: line });
    else if (last === undefined) sections.push({ heading: "", body: line });
    else last.body += "\n" + line;
  }
  return sections;
}

/**
 * Składa wiersz zarysu skilla zawierający położenie pliku, długość treści oraz spis nagłówków
 * sekcji, gdy występują.
 *
 * @param skill Opis skilla wskazujący plik treści.
 * @param body Treść skilla bez nagłówka metadanych.
 * @returns Wiersz zarysu skilla.
 */
function outlineLine(skill: Skill, body: string): string {
  const headings = skillSections(body).map((section) => section.heading).filter((heading) => heading !== "");
  return "Skill " + skill.file + " (" + String(body.length) + " zn.)" + (headings.length === 0 ? "" : " sekcje: " + headings.join(" | "));
}

/**
 * Składa wiersz wymieniający materiały dodatkowe skilla znajdujące się w katalogu materiałów
 * obok pliku skilla. Gdy katalog nie istnieje albo jest pusty, zwraca pusty napis.
 *
 * @param skill Opis skilla wskazujący plik treści.
 * @returns Wiersz z wykazem materiałów dodatkowych albo pusty napis, gdy materiałów brak.
 */
function referencesLine(skill: Skill): string {
  const directory = join(dirname(skill.file), "references");
  try {
    const files = readdirSync(directory).sort();
    return files.length === 0 ? "" : "Materiały dodatkowe (" + directory + "): " + files.join(", ");
  } catch {
    return "";
  }
}

/**
 * Odnajduje sekcję o nagłówku wskazanym przez wywołującego. Najpierw porównuje nagłówki po
 * normalizacji w całości, a następnie dopuszcza dopasowanie częściowe nagłówka.
 *
 * @param sections Lista sekcji do przeszukania.
 * @param wanted Nagłówek poszukiwanej sekcji.
 * @returns Odnaleziona sekcja albo wartość pusta, gdy żadna sekcja nie pasuje.
 */
function findSection(sections: readonly Section[], wanted: string): Section | null {
  const key = fold(wanted).replace(/^#+\s*/, "");
  return sections.find((section) => fold(section.heading) === key) ?? sections.find((section) => section.heading !== "" && fold(section.heading).includes(key)) ?? null;
}

/**
 * Wybiera sekcje najlepiej pasujące do słów zadania. Wystąpienie słowa w nagłówku liczy się
 * trzykrotnie wobec wystąpienia w treści, a wynik jest ograniczany do ustalonej liczby sekcji
 * o najwyższej ocenie.
 *
 * @param sections Lista sekcji do oceny.
 * @param query Tekst zapytania opisujący zadanie.
 * @returns Sekcje o najwyższej ocenie w kolejności malejącej, ograniczone liczbą.
 */
function matchSections(sections: readonly Section[], query: string): Section[] {
  const words = queryWords(query);
  const scored = sections.map((section, index) => {
    const heading = fold(section.heading);
    const body = fold(section.body);
    const points = words.reduce((sum, word) => sum + 3 * Number(heading.includes(word)) + Number(body.includes(word)), 0);
    return { section, points, index };
  });
  return scored
    .filter((item) => item.points > 0)
    .sort((left, right) => right.points - left.points || left.index - right.index)
    .slice(0, QUERY_SECTIONS)
    .map((item) => item.section);
}

function commandWord(segment: string): string {
  const tokens = segment.trim().split(/\s+/);
  let index = 0;
  while (index < tokens.length) {
    const token = tokens[index] ?? "";
    const wrapper = WRAPPERS.has(token);
    if (!wrapper && !/^\w+=/.test(token) && !(index > 0 && /^-|^\d/.test(token))) break;
    index += 1;
  }
  const word = tokens[index] ?? "";
  return word.slice(word.lastIndexOf("/") + 1);
}

/**
 * Wyznacza nazwy programów katalogu występujące na pozycji polecenia w kolejnych segmentach
 * polecenia powłoki. Argumenty oraz treść napisów cytowanych nie są brane pod uwagę, a nazwy
 * wrapperów są rozwijane do pozycji głównej.
 *
 * @param catalog Indeks katalogu programów.
 * @param command Treść polecenia powłoki poddawana analizie.
 * @returns Posortowany wykaz nazw programów katalogu rozpoznanych w poleceniu.
 */
function commandPrograms(catalog: Catalog, command: string): string[] {
  const bare = command.replace(/'[^']*'/g, "''").replace(/"(?:[^"\\]|\\.)*"/g, '""');
  const names = new Set<string>();
  for (const segment of bare.split(/\$\(|[;&|\n(){}`]/)) {
    const name = catalog.resolveName(commandWord(segment));
    if (catalog.entries.has(name)) names.add(name);
  }
  return [...names].sort();
}

/**
 * Wyznacza programy występujące w poleceniu, które wymagają odczytu karty i których karty nie
 * odczytano jeszcze w bieżącej sesji. Programy z kartą opcjonalną są pomijane.
 *
 * @param catalog Indeks katalogu programów.
 * @param command Treść polecenia powłoki poddawana analizie.
 * @param marks Stan odczytu kart w sesji.
 * @returns Wykaz nazw programów, których kartę należy odczytać przed użyciem.
 */
function missingCards(catalog: Catalog, command: string, marks: CardMarks): string[] {
  return commandPrograms(catalog, command).filter((name) => catalog.entries.get(name)?.optional !== true && marks[name] === undefined);
}

export { readMarks, writeMarks, cardEtag, cardSections, compactCard, cardRest, readSkill, skillSections, outlineLine, referencesLine, findSection, matchSections, commandPrograms, missingCards };
export type { CardMark, CardMarks, Section };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
