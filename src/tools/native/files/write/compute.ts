// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: files/write/compute (program files, sektor narzędzi natywnych Danaco Code).
// Odpowiedzialność: moduł wylicza nową treść pliku na podstawie serii zmian bez jej zapisu,
//   wyznacza cel domyślny ochrony przed niezamierzonym usunięciem elementu, ustala katalog
//   projektu pliku, wykrywa pozostawione odwołania do zmienionych lub usuniętych nazw oraz
//   przygotowuje noty o trybie dopasowania i pominiętych wystąpieniach.
// Zależności: moduły `node:fs` i `node:path`, klasa błędu i typ kontekstu z sektora rdzenia
//   narzędzi, funkcje analizy wpływu i odwołań z programu bezpieczeństwa oraz moduły `common`,
//   `notebook-model` i `steps` tego podkatalogu.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { existsSync } from "node:fs";
import { dirname, join, sep } from "node:path";
import { ToolError } from "../../core/index.ts";
import type { ToolContext } from "../../core/index.ts";
import { OUTSIDE_ELEMENTS, analyzeImpact, candidateFiles, contextRunner, findReferences, formatReferences } from "../../safety/index.ts";
import type { LoadedFile } from "./common.ts";
import { locateCell, parseNotebook, dumpNotebook, setSource, sourceText } from "./notebook-model.ts";
import { runStep, runSteps } from "./steps.ts";
import type { ChangeSpec, StepOptions, StepOutcome } from "./steps.ts";

/** Typ dotyczy: wynik wyliczenia zmiany jednego pliku: nowa treść, zbiorczy skutek kroków i cel dla analizy wpływu. */
interface FileComputation {
  file: LoadedFile;
  after: string;
  step: StepOutcome;
  target: string[] | null;
}

const ROOT_MARKERS: readonly string[] = [".git", "package.json", "pyproject.toml", "go.mod", "Cargo.toml"];
const ROOT_DEPTH_MAX = 12;
const REFERENCES_SHOWN = 6;
const TOLERANT_NOTES: Readonly<Record<string, string>> = {
  eol: "pominięto różnicę końców wierszy",
  trailing: "pominięto spacje końcowe",
  indent: "pominięto różnicę wcięć",
  whitespace: "pominięto różnice białych znaków",
};

/** Krok na źródle komórki notebooka: zmiana dotyczy tekstu źródła, a plik zachowuje zapis pozostałych komórek. */
function cellStep(path: string, text: string, spec: ChangeSpec, options: StepOptions): StepOutcome {
  const notebook = parseNotebook(path, text);
  const reference = spec.target?.cell;
  const numeric = typeof reference === "number" || /^\d+$/.test(String(reference));
  const { position } = locateCell(notebook, numeric ? { index: Number(reference) } : { cell_id: String(reference) });
  const cell = notebook.data.cells[position];
  if (cell === undefined) throw new ToolError("cell_not_found", "Brak komórki " + String(reference) + ".");
  const { target: _target, ...plain } = spec;
  const inner = runStep(path + (cell.cell_type === "code" ? ".py" : ".md"), sourceText(cell), plain, options);
  if (inner.replaced > 0) setSource(notebook, cell, inner.text);
  return { ...inner, text: inner.replaced > 0 ? dumpNotebook(notebook) : text, targets: ["cells[" + String(position) + "].source"] };
}

function stepper(path: string, text: string, spec: ChangeSpec, options: StepOptions): StepOutcome {
  return spec.target?.cell === undefined ? runStep(path, text, spec, options) : cellStep(path, text, spec, options);
}

/**
 * Cel domyślny zmiany jednym krokiem bez jawnie wskazanego elementu: element, który po zmianie znika w całości,
 * nie jest celem, więc jego usunięcie wstrzymuje zapis alarmem tak samo jak usunięcie przez `target`. Zmiana, która
 * w miejsce znikających elementów dodaje co najmniej tyle samo nowych (zmiana nazwy, zastąpienie), nie jest usunięciem.
 */
function keptTargets(file: LoadedFile, step: StepOutcome): string[] {
  const report = analyzeImpact({ path: file.path, before: file.text, after: step.text });
  const removed = new Set(report.touched.filter((item) => item.effect === "removed").map((item) => item.path));
  if (removed.size === 0 || removed.size <= report.added.length) return step.targets;
  if (step.targets.length === 0) return report.primary !== null && removed.has(report.primary) ? [OUTSIDE_ELEMENTS] : step.targets;
  const kept = step.targets.filter((target) => !removed.has(target));
  return kept.length > 0 ? kept : [OUTSIDE_ELEMENTS];
}

/** Wylicza nową treść pliku z serii zmian; plik nie jest zapisywany. */
function computeChange(file: LoadedFile, specs: readonly ChangeSpec[], options: StepOptions): FileComputation {
  const step = runSteps(file.path, file.text, specs, options, stepper);
  const targets = options.allowRemoval || specs.some((spec) => spec.target !== undefined) ? step.targets : keptTargets(file, step);
  return { file, after: step.text, step, target: targets.length > 0 ? targets : null };
}

/** Funkcja dotyczy: katalog projektu pliku: najbliższy przodek ze znacznikiem repozytorium albo projektu; bez znacznika katalog pliku. */
function projectRoot(path: string): string {
  let directory = dirname(path);
  for (let depth = 0; depth < ROOT_DEPTH_MAX; depth += 1) {
    if (ROOT_MARKERS.some((marker) => existsSync(join(directory, marker)))) return directory;
    const parent = dirname(directory);
    if (parent === directory) break;
    directory = parent;
  }
  return dirname(path);
}

/** Funkcja dotyczy: kontrola kompletności: pozostawione odwołania do nazw zmienionych albo usuniętych, poza plikami objętymi operacją. */
async function leftoverReferences(context: ToolContext, names: readonly string[], changed: readonly string[]): Promise<string[]> {
  // Analiza odwołań czyta drzewo projektu z dysku hosta lokalnego, więc na celu zdalnym jej nie ma.
  if (context.transport.kind !== "local") return [];
  const roots = [...new Set(changed.map(projectRoot))];
  const rows: string[] = [];
  for (const name of new Set(names)) {
    const candidates = await candidateFiles(name, roots, contextRunner(context));
    const report = findReferences({ name, roots, exclude: changed, ...(candidates === null ? {} : { candidates }) });
    if (report.total > 0) rows.push(roots.reduce((text, root) => text.replaceAll(root + sep, ""), formatReferences(report, REFERENCES_SHOWN)) + "\n  (ścieżki względem " + roots.join(", ") + ")");
  }
  return rows;
}

/** Funkcja dotyczy: noty o trybie dopasowania i wystąpieniach pominiętych przez filtr składni. */
function stepNotes(step: StepOutcome): string[] {
  const notes: string[] = [];
  const tolerant = TOLERANT_NOTES[step.mode];
  if (tolerant !== undefined) notes.push("dopasowanie: " + tolerant);
  const skipped = [step.skippedRegions > 0 ? String(step.skippedRegions) + " w komentarzach i napisach" : "", step.skippedPartial > 0 ? String(step.skippedPartial) + " jako część dłuższego identyfikatora" : ""].filter((part) => part !== "");
  if (skipped.length > 0) notes.push("pominięto wystąpienia: " + skipped.join(", "));
  return notes;
}

const CODE_FILE = /\.(?:[cm]?[jt]sx?|py|go|rs|java|kt|rb|php|cs|swift|c|h|cc|cpp|hpp|sh)$/i;
const SYMBOL_NAME = /^[A-Za-z_$][\w$]{2,}$/;

/** Nazwy elementów kodu, które zmiana usuwa z pliku; kontrola kompletności szuka ich w pozostałych plikach projektu. */
function removedNames(path: string, before: string, after: string): string[] {
  if (!CODE_FILE.test(path) || before === after) return [];
  const removed = analyzeImpact({ path, before, after }).touched.filter((item) => item.effect === "removed" && item.line > 0);
  return [...new Set(removed.map((item) => item.path.split(".").pop() ?? "").filter((name) => SYMBOL_NAME.test(name) && !new RegExp("(?<![\\w$])" + name.replace(/\$/g, "\\$") + "(?![\\w$])").test(after)))];
}

/**
 * Zbiera nazwy elementów objęte zmianą nazwy albo usunięciem w serii kroków zmiany.
 *
 * @param steps Lista wyników kroków zmiany.
 * @returns Lista nazw źródłowych zmienionych oraz nazw usuniętych elementów.
 */
function changedNames(steps: readonly StepOutcome[]): string[] {
  return steps.flatMap((step) => [...(step.rename === null ? [] : [step.rename.from]), ...step.removed]);
}

export { changedNames, computeChange, leftoverReferences, projectRoot, removedNames, stepNotes };
export type { FileComputation };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
