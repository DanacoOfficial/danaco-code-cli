// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: describe (grupa programów katalogu Danaco Code).
// Odpowiedzialność: moduł definiuje narzędzie zwracające kartę programu katalogu oraz powiązany
//   skill. Rozwiązuje nazwy programów, wrapperów i skilli, składa kartę skróconą i część
//   rozszerzoną, obsługuje tryb pojedynczej sekcji i fragmentów pasujących do zadania oraz
//   potwierdzenie braku zmian znacznikiem aktualności. Odczyt karty jest zapisywany w sesji.
// Zależności: definicja narzędzia i typy z sektora współdzielonego, przygotowanie dostępu do
//   katalogu, operacje na kartach i skillach oraz typy indeksu katalogu.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { ToolError, defineTool } from "../core/index.ts";
import type { ToolContext, ToolResult } from "../core/index.ts";
import { openAccess, withWarning } from "./access.ts";
import { cardEtag, cardRest, cardSections, compactCard, findSection, matchSections, outlineLine, readSkill, referencesLine, skillSections, writeMarks } from "./cards.ts";
import type { Section } from "./cards.ts";
import type { Catalog, Entry, Skill } from "./catalog.ts";

const SIMILAR_LIMIT = 8;

interface DescribeInput extends Record<string, unknown> {
  name?: string;
  names?: string[];
  include_skill?: boolean;
  section?: string;
  query?: string;
  unchanged_since?: string;
}

/** Pozycja katalogu wskazana nazwą: program (także przez wrapper) ze skillem albo sam skill. */
interface Resolved {
  requested: string;
  name: string;
  entry: Entry | null;
  skill: Skill | null;
  etag: string;
}

/** Blok wyniku jednej pozycji: część skrócona trafia na początek wyniku, szczegóły za części skrócone wszystkich pozycji. */
interface Block {
  head: string;
  detail: string;
  failed: boolean;
}

function requestedNames(input: DescribeInput): string[] {
  const names = [...(input.name === undefined ? [] : [input.name]), ...(input.names ?? [])].map((name) => name.trim()).filter((name) => name !== "");
  if (names.length === 0) throw new ToolError("invalid_argument", "Brak nazwy programu.", "Podaj name albo names.");
  return [...new Set(names)];
}

/**
 * Rozwiązuje nazwę wskazaną przez wywołującego do pozycji katalogu: programu (także przez
 * wrapper) wraz z powiązanym skillem albo samodzielnego skilla. Wyznacza także znacznik
 * aktualności pozycji.
 *
 * @param catalog Indeks katalogu programów.
 * @param requested Nazwa wskazana przez wywołującego.
 * @returns Rozwiązana pozycja katalogu wraz ze znacznikiem aktualności.
 */
function resolve(catalog: Catalog, requested: string): Resolved {
  const name = catalog.resolveName(requested);
  const entry = catalog.entries.get(name) ?? null;
  const skillName = entry === null ? requested : (catalog.entrySkill(name) ?? name);
  const skill = catalog.skillVisible(skillName) ? (catalog.skills.get(skillName) ?? null) : null;
  return { requested, name: entry === null ? requested : name, entry, skill, etag: cardEtag(entry, skill) };
}

function unknownBlock(catalog: Catalog, requested: string): Block {
  const similar = catalog.similar(requested, SIMILAR_LIMIT);
  return { head: "Nie znam „" + requested + "”. Podobne: " + (similar.length === 0 ? "brak" : similar.join(", ")) + ".", detail: "", failed: true };
}

function headOf(item: Resolved): string {
  const wrapper = item.entry !== null && item.name !== item.requested ? "„" + item.requested + "” to wrapper programu " + item.name + ".\n" : "";
  return wrapper + (item.entry === null ? item.name + " [skill] etag=" + item.etag : compactCard(item.entry, item.etag));
}

function allSections(item: Resolved, skillBody: string): Section[] {
  const card = item.entry === null ? [] : cardSections(item.entry.detailed).filter((section) => section.heading !== "");
  return [...skillSections(skillBody), ...card];
}

/** Tryb fragmentu: jedna sekcja wskazana nazwą albo sekcje pasujące do słów zadania. */
function fragmentBlock(item: Resolved, input: DescribeInput): Block {
  const sections = allSections(item, item.skill === null ? "" : readSkill(item.skill));
  const headings = sections.map((section) => section.heading).filter((heading) => heading !== "");
  const wanted = input.section ?? "";
  const chosen = wanted !== "" ? [findSection(sections, wanted)].filter((section): section is Section => section !== null) : matchSections(sections, input.query ?? "");
  if (chosen.length === 0) {
    const reason = wanted !== "" ? "brak sekcji „" + wanted + "”" : "brak fragmentów pasujących do „" + (input.query ?? "") + "”";
    return { head: item.name + ": " + reason + ". Sekcje: " + headings.join(" | "), detail: "", failed: true };
  }
  return { head: chosen.map((section) => item.name + " › " + (section.heading === "" ? "wstęp" : section.heading) + "\n" + section.body.trim()).join("\n\n"), detail: "", failed: false };
}

function fullBlock(item: Resolved, includeSkill: boolean): Block {
  const head = [headOf(item)];
  const detail: string[] = [];
  if (item.entry !== null) detail.push(cardRest(item.entry));
  if (item.skill !== null && includeSkill) {
    const body = readSkill(item.skill);
    head.push(outlineLine(item.skill, body));
    detail.push("--- SKILL " + item.name + " ---\n" + body, referencesLine(item.skill));
  }
  return { head: head.join("\n"), detail: detail.filter((part) => part !== "").join("\n"), failed: false };
}

/**
 * Składa blok wyniku dla jednej pozycji zależnie od parametrów wywołania: komunikat o pozycji
 * nieznanej, potwierdzenie braku zmian, tryb fragmentu albo pełną kartę z opcjonalnym skillem.
 *
 * @param catalog Indeks katalogu programów.
 * @param item Rozwiązana pozycja katalogu.
 * @param input Parametry wywołania określające tryb i zakres wyniku.
 * @returns Blok wyniku dla pozycji wraz z oznaczeniem niepowodzenia.
 */
function blockOf(catalog: Catalog, item: Resolved, input: DescribeInput): Block {
  if (item.entry === null && item.skill === null) return unknownBlock(catalog, item.requested);
  if (input.unchanged_since !== undefined && input.unchanged_since === item.etag) return { head: "= " + item.name + " bez zmian etag=" + item.etag, detail: "", failed: false };
  if ((input.section ?? "") !== "" || (input.query ?? "") !== "") return fragmentBlock(item, input);
  return fullBlock(item, input.include_skill !== false);
}

/**
 * Realizuje narzędzie opisu kart programów. Rozwiązuje wskazane nazwy, składa bloki wyniku,
 * umieszcza karty skrócone na początku, a części rozszerzone dalej, i zapisuje w stanie sesji
 * odczyt kart pozycji opisanych pomyślnie. Z zapisanego stanu korzysta kontrola kart przed
 * uruchomieniem programu.
 *
 * @param input Parametry wywołania określające nazwy oraz tryb i zakres opisu.
 * @param context Kontekst narzędzia udostępniający środowisko oraz obszar sesji.
 * @returns Wynik narzędzia z tekstem kart oraz danymi strukturalnymi obejmującymi znaczniki
 *   aktualności i wykaz pozycji zapisanych jako odczytane.
 * @throws Błąd narzędzia, gdy nie podano żadnej nazwy.
 * @sideeffect Zapisuje w stanie sesji odczyt kart pozycji opisanych pomyślnie.
 */
async function programsDescribe(input: DescribeInput, context: ToolContext): Promise<ToolResult> {
  const names = requestedNames(input);
  const access = await openAccess(context);
  const items = names.map((name) => resolve(access.catalog, name));
  const blocks = items.map((item) => blockOf(access.catalog, item, input));
  const read = new Map<string, string>();
  items.forEach((item, index) => {
    if (blocks[index]?.failed !== true) read.set(item.name, item.etag);
  });
  writeMarks(context, read);
  const details = blocks.map((block, index) => (block.detail === "" || items.length === 1 ? block.detail : "# " + (items[index]?.name ?? "") + "\n" + block.detail));
  const parts = [...blocks.map((block) => block.head), ...details.filter((detail) => detail !== "")];
  const etags = Object.fromEntries(items.filter((item) => item.entry !== null || item.skill !== null).map((item) => [item.name, item.etag]));
  return { text: withWarning(access, parts.join("\n\n")), isError: blocks.every((block) => block.failed), data: { etags, read: [...read.keys()] } };
}

/**
 * Definicja narzędzia opisu karty programu i skilla. Narzędzie jest tylko do odczytu, a odczyt
 * karty zapisuje jako warunek pierwszego użycia programu poza kartami opcjonalnymi.
 */
const describeTool = defineTool<DescribeInput>({
  name: "ProgramsDescribe",
  title: "Karta programu i skill",
  description:
    "Zwraca kartę programu katalogu i jego skill. Wynik zaczyna się kartą skróconą (nazwa, kategoria, wersja, ścieżka, etag, wywołanie przykładowe, pułapki) i spisem sekcji skilla; " +
    "dalsza część karty i pełny SKILL.md mieszczą się w limicie znaków albo w pliku wyniku. `names` zwraca karty kilku programów naraz, `section` jedną sekcję skilla albo karty, " +
    "`query` fragmenty pasujące do zadania, a `unchanged_since` z etagiem potwierdza brak zmian bez treści. Odczyt karty jest zapisywany w sesji i jest warunkiem pierwszego użycia programu " +
    "(poza kartami opcjonalnymi). Nazwa wrappera jest rozwijana do programu docelowego; nazwa samego skilla, także skilla maszyny, zwraca ten skill. Szukanie programu wykonuje SearchPrograms.",
  sideEffects: "read",
  annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  inputSchema: {
    type: "object",
    properties: {
      name: { type: "string", minLength: 1, maxLength: 120, description: "Dokładna nazwa programu, wrappera albo skilla z wyniku wyszukiwania lub katalogu. Domyślnie brak (wymagany, gdy brak names)." },
      names: { type: "array", minItems: 1, maxItems: 12, items: { type: "string", minLength: 1, maxLength: 120 }, description: "Nazwy kilku programów; karty skrócone wszystkich stoją na początku wyniku. Domyślnie brak." },
      include_skill: { type: "boolean", description: "Dołącza spis sekcji i treść SKILL.md; wartość false wystarcza dla skilla wspólnego odczytanego w tej sesji. Domyślnie true." },
      section: { type: "string", maxLength: 120, description: "Nagłówek sekcji skilla albo etykieta karty (np. Pułapki); wynik zawiera tylko tę sekcję; podane razem z query ma pierwszeństwo, a query jest pomijane. Domyślnie brak." },
      query: { type: "string", minLength: 2, maxLength: 200, description: "Słowa zadania; wynik zawiera najwyżej trzy najlepiej pasujące sekcje skilla i karty; pomijane, gdy podano section. Domyślnie brak." },
      unchanged_since: { type: "string", maxLength: 64, description: "Etag z poprzedniego odczytu; zgodny daje potwierdzenie bez treści i także zapisuje kartę jako odczytaną. Domyślnie brak." },
    },
    additionalProperties: false,
  },
  run: programsDescribe,
});

export { describeTool };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
