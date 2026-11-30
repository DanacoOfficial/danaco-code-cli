// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł: utrwalanie dokumentu planu sektora planu.
// Odpowiedzialność: moduł serializuje dokument planu do formatu Markdown z listą kroków oznaczonych
// polami wyboru, odczytuje dokument z systemu plików oraz odtwarza strukturę dokumentu z treści
// Markdown, a ponadto wyznacza skrót dokumentu wiążący odpowiedź akceptacji z jego wersją.
// Zależności: moduł korzysta z asynchronicznych operacji systemu plików modułu node:fs/promises,
// z funkcji skrótu modułu node:crypto, z funkcji dirname modułu node:path oraz z typów PlanDocument,
// PlanStep i StepStatus modułu transitions.

import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { dirname } from "node:path";
import type { PlanDocument, PlanStep, StepStatus } from "./transitions.ts";

/** Odwzorowanie statusu kroku na pojedynczy znak pola wyboru w serializacji Markdown. */
const STATUS_MARK: Readonly<Record<StepStatus, string>> = { pending: " ", in_progress: "~", done: "x", skipped: "-" };

/**
 * Odwzorowanie znaku pola wyboru na status kroku podczas parsowania treści Markdown. Warianty
 * małej oraz wielkiej litery znaku ukończenia są odwzorowywane na ten sam status.
 */
const MARK_STATUS: Readonly<Record<string, StepStatus>> = { " ": "pending", "~": "in_progress", x: "done", X: "done", "-": "skipped" };

/**
 * Buduje pojedynczy wiersz Markdown reprezentujący krok planu, obejmujący znak statusu, identyfikator,
 * treść kroku oraz opcjonalne oznaczenia zależności i przypisanego wykonawcy.
 *
 * @param step Krok planu podlegający serializacji.
 * @returns Wiersz Markdown opisujący krok w notacji listy z polem wyboru.
 */
function stepLine(step: PlanStep): string {
  const dependsOn = step.dependsOn.length > 0 ? ` (after: ${step.dependsOn.join(", ")})` : "";
  const owner = step.owner !== undefined && step.owner !== "" ? ` @${step.owner}` : "";
  return `- [${STATUS_MARK[step.status]}] [${step.id}] ${step.text}${dependsOn}${owner}`;
}

/**
 * Serializuje dokument planu do pełnej treści Markdown, obejmującej nagłówek tytułu, sekcję kroków
 * oraz, gdy dokument zawiera niepuste notatki, odrębną sekcję notatek.
 *
 * @param document Dokument planu podlegający serializacji.
 * @returns Treść Markdown reprezentująca dokument, zakończona znakiem końca wiersza.
 */
function toMarkdown(document: PlanDocument): string {
  const lines = [`# ${document.title || document.slug}`, "", "## Steps", "", ...document.steps.map(stepLine)];
  if (document.notes.trim() !== "") lines.push("", "## Notes", "", document.notes.trim());
  return lines.join("\n") + "\n";
}

const STEP_LINE = /^[-*]\s+\[([ xX~-])\]\s+(?:\[([^\]]+)\]\s+)?(.*?)(?:\s+\(after:\s*([^)]*)\))?(?:\s+@(\S+))?\s*$/;

/**
 * Odtwarza strukturę dokumentu planu z treści Markdown. Wiersze bez pola wyboru położone poza sekcją
 * notatek są pomijane, dzięki czemu dokument zapisany w sposób swobodny pozostaje odczytywalny; brak
 * identyfikatora kroku w nawiasach skutkuje nadaniem kolejnego numeru porządkowego.
 *
 * @param text Treść Markdown stanowiąca źródło odczytu.
 * @param slug Identyfikator dokumentu nadawany odtworzonej strukturze.
 * @returns Dokument planu odtworzony z podanej treści Markdown.
 */
function fromMarkdown(text: string, slug: string): PlanDocument {
  let title = "";
  const steps: PlanStep[] = [];
  const notes: string[] = [];
  let inNotes = false;
  let counter = 0;
  for (const raw of text.split("\n")) {
    const line = raw.trimEnd();
    if (/^#\s+/.test(line) && title === "") {
      title = line.replace(/^#\s+/, "").trim();
      continue;
    }
    if (/^##\s+Notes\s*$/i.test(line)) {
      inNotes = true;
      continue;
    }
    if (/^##\s+/.test(line)) {
      inNotes = false;
      continue;
    }
    const match = STEP_LINE.exec(line);
    if (match) {
      counter++;
      const id = match[2]?.trim() || `step-${counter}`;
      const dependsOn = (match[4] ?? "").split(",").map((part) => part.trim()).filter(Boolean);
      const owner = match[5];
      steps.push({ id, text: (match[3] ?? "").trim(), status: MARK_STATUS[match[1] ?? " "] ?? "pending", dependsOn, ...(owner !== undefined && { owner }) });
      inNotes = false;
      continue;
    }
    if (inNotes) notes.push(line);
  }
  return { slug, title, steps, notes: notes.join("\n").trim() };
}

/**
 * Wyznacza skrót kryptograficzny treści planu, służący do powiązania odpowiedzi akceptacji z
 * konkretną wersją dokumentu.
 *
 * @param text Treść planu, dla której wyznaczany jest skrót.
 * @returns Skrót SHA-256 treści w zapisie szesnastkowym.
 */
function planDigest(text: string): string {
  return createHash("sha256").update(text, "utf8").digest("hex");
}

/**
 * Zapisuje treść planu do wskazanego pliku w sposób atomowy: tworzy brakujące katalogi nadrzędne,
 * zapisuje treść do pliku tymczasowego, a następnie zmienia jego nazwę na docelową, dzięki czemu
 * czytelnik nigdy nie napotka pliku zapisanego częściowo.
 *
 * @param path Docelowa ścieżka pliku planu.
 * @param text Treść planu podlegająca zapisowi.
 * @returns Obietnica spełniana po trwałym zapisaniu treści pod docelową ścieżką.
 */
async function writePlanFile(path: string, text: string): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  const temporary = `${path}.${process.pid}.tmp`;
  await writeFile(temporary, text, "utf8");
  await rename(temporary, path);
}

/**
 * Odczytuje treść pliku planu spod wskazanej ścieżki. Brak pliku skutkuje zwróceniem wartości null,
 * natomiast każdy inny błąd systemu plików jest przekazywany dalej bez obsługi.
 *
 * @param path Ścieżka pliku planu podlegającego odczytowi.
 * @returns Obietnica rozwiązywana treścią pliku albo wartością null, gdy plik nie istnieje.
 * @throws NodeJS.ErrnoException w razie błędu systemu plików innego niż brak pliku.
 */
async function readPlanFile(path: string): Promise<string | null> {
  try {
    return await readFile(path, "utf8");
  } catch (failure) {
    if ((failure as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw failure;
  }
}

export { STATUS_MARK, MARK_STATUS, stepLine, toMarkdown, fromMarkdown, planDigest, writePlanFile, readPlanFile };

// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe produktu Danaco Code udostępniane na warunkach licencji własnościowej;
// redystrybucja oraz modyfikacja bez pisemnej zgody podmiotu uprawnionego są zabronione.
// Wsparcie: support@danaco-group.pl.
// Koniec pliku.
