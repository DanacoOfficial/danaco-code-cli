// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł: dostęp do dokumentacji środowisk maszyn wirtualnych.
// Odpowiedzialność: moduł odnajduje i odczytuje pliki dokumentacji właściwe dla puli i formy, zapisuje
// dokumentację w obszarze sesji, składa opis i dane wyniku oraz wyodrębnia nagłówki i rozdziały
// dokumentacji na potrzeby nawigacji.
// Zależności: moduł korzysta z funkcji systemu plików środowiska wykonawczego, z loadera zasobów
// `readResource` sektora core Code CLI, z typu ToolError
// rdzenia narzędzi, ze zbioru form i typu formy, z odczytu pola wejścia i typu wywołania, z typu Pool,
// z typu ustawień oraz z nazwy obszaru sesji.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { readResource } from "../../../core/resources.ts";
import { ToolError } from "../core/index.ts";
import { FORMS } from "./backend.ts";
import type { VmForm } from "./backend.ts";
import { textOf } from "./call.ts";
import type { Call } from "./call.ts";
import type { Pool } from "./names.ts";
import type { VmSettings } from "./settings.ts";
import { AREA } from "./state.ts";

/** Ścieżka logiczna katalogu dokumentacji dołączonej do programu, odczytywanej loaderem zasobów. */
const PROGRAM_GUIDES = "tools/native/vm/guides";
const GUIDES_AREA = AREA + "/guides/";
const HEADING = /^(#{2,3}) +(.+?)\s*$/;
const CONTENTS = "Spis treści";

/** Zapis dokumentacji środowiska: pula, zestaw ujętych form, ścieżka zapisu oraz treść. */
interface GuideRecord {
  environment: Pool;
  forms: VmForm[];
  path: string;
  text: string;
}

/**
 * Składa ścieżkę dokumentacji właściwej dla puli i formy.
 *
 * @param settings Ustawienia pakietu.
 * @param environment Pula maszyny.
 * @param form Forma wykonania.
 * @returns Ścieżka pliku w katalogu wskazanym w ustawieniach albo, gdy ustawienie jest puste,
 *   ścieżka logiczna zasobu dołączonego do programu.
 */
function guidePath(settings: VmSettings, environment: Pool, form: VmForm): string {
  const name = environment + "-" + form + ".md";
  return settings.guidesDir === "" ? PROGRAM_GUIDES + "/" + name : join(settings.guidesDir, name);
}

/**
 * Odczytuje treść dokumentacji właściwej dla puli i formy.
 *
 * @param settings Ustawienia pakietu.
 * @param environment Pula maszyny.
 * @param form Forma wykonania.
 * @returns Treść dokumentacji.
 * @throws ToolError, gdy plik dokumentacji jest nieczytelny.
 */
function readGuide(settings: VmSettings, environment: Pool, form: VmForm): string {
  const path = guidePath(settings, environment, form);
  try {
    return settings.guidesDir === "" ? readResource(path) : readFileSync(path, "utf8");
  } catch {
    throw new ToolError("guide_unavailable", "Dokumentacja środowiska " + environment + " w formie " + form + " jest nieczytelna (" + path + ").", "Sprawdź DANACO_TOOLS_VM_GUIDES_DIR.");
  }
}

/**
 * Wyznacza zestaw form, których dokumentacja ma zostać ujęta w wyniku.
 *
 * @param call Wywołanie narzędzia.
 * @returns Obie formy, gdy pole wejścia `form` jest puste; w przeciwnym razie wyłącznie wybrana forma.
 */
function guideForms(call: Call): VmForm[] {
  return textOf(call.input, "form") === "" ? [...FORMS] : [call.form];
}

/** Zapisuje dokumentację środowiska w `$DANACO_SESSION/native/vm/guides/`: `<środowisko>-<forma>.md` albo `<środowisko>.md` dla obu form. */
function writeGuide(call: Call): GuideRecord {
  const forms = guideForms(call);
  const text = forms.map((form) => readGuide(call.settings, call.pool, form)).join("\n\n");
  const name = forms.length === 1 ? call.pool + "-" + forms[0] : call.pool;
  return { environment: call.pool, forms, path: call.context.session.write(GUIDES_AREA + name + ".md", text), text };
}

/**
 * Składa wiersz opisu zapisanej dokumentacji.
 *
 * @param guide Zapis dokumentacji.
 * @returns Wiersz z pulą, zestawem form, ścieżką pliku oraz liczbą znaków treści.
 */
function guideLine(guide: GuideRecord): string {
  return "dokumentacja środowiska " + guide.environment + " (" + guide.forms.join(", ") + "): " + guide.path + " (" + guide.text.length + " zn.)";
}

/**
 * Składa dane maszynowe zapisanej dokumentacji.
 *
 * @param guide Zapis dokumentacji.
 * @returns Obiekt ze ścieżką pliku, zestawem form oraz liczbą znaków treści.
 */
function guideData(guide: GuideRecord): Record<string, unknown> {
  return { path: guide.path, forms: guide.forms, chars: guide.text.length };
}

/** Nagłówki rozdziałów i podrozdziałów dokumentacji bez spisu treści, w kolejności dokumentu i bez powtórzeń. */
function guideHeadings(text: string): string[] {
  const found = text.split("\n").flatMap((line) => {
    const heading = HEADING.exec(line)?.[2];
    return heading === undefined || heading === CONTENTS ? [] : [heading];
  });
  return [...new Set(found)];
}

/** Rozdział, którego nagłówek zawiera podany tekst: od nagłówka do następnego nagłówka tego samego albo wyższego poziomu. */
function guideSection(text: string, wanted: string): string | undefined {
  const lines = text.split("\n");
  const needle = wanted.toLowerCase();
  const start = lines.findIndex((line) => {
    const heading = HEADING.exec(line)?.[2];
    return heading !== undefined && heading !== CONTENTS && heading.toLowerCase().includes(needle);
  });
  if (start < 0) return undefined;
  const level = HEADING.exec(lines[start] ?? "")?.[1]?.length ?? 2;
  const length = lines.slice(start + 1).findIndex((line) => {
    const depth = HEADING.exec(line)?.[1]?.length;
    return depth !== undefined && depth <= level;
  });
  return lines.slice(start, length < 0 ? undefined : start + 1 + length).join("\n").trim();
}

export { guidePath, readGuide, writeGuide, guideLine, guideData, guideHeadings, guideSection };
export type { GuideRecord };

// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe produktu Danaco Code udostępniane na warunkach licencji własnościowej;
// redystrybucja oraz modyfikacja bez pisemnej zgody podmiotu uprawnionego są zabronione.
// Wsparcie: support@danaco-group.pl.
// Koniec pliku.
