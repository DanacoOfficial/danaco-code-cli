// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Plik planu: zapis dokumentu jako markdown z checkboxami, odczyt z dysku i parsowanie z
// powrotem.

import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { dirname } from "node:path";
import type { PlanDocument, PlanStep, StepStatus } from "./transitions.ts";

const STATUS_MARK: Readonly<Record<StepStatus, string>> = { pending: " ", in_progress: "~", done: "x", skipped: "-" };

const MARK_STATUS: Readonly<Record<string, StepStatus>> = { " ": "pending", "~": "in_progress", x: "done", X: "done", "-": "skipped" };

function stepLine(step: PlanStep): string {
  const dependsOn = step.dependsOn.length > 0 ? ` (after: ${step.dependsOn.join(", ")})` : "";
  const owner = step.owner !== undefined && step.owner !== "" ? ` @${step.owner}` : "";
  return `- [${STATUS_MARK[step.status]}] [${step.id}] ${step.text}${dependsOn}${owner}`;
}

function toMarkdown(document: PlanDocument): string {
  const lines = [`# ${document.title || document.slug}`, "", "## Steps", "", ...document.steps.map(stepLine)];
  if (document.notes.trim() !== "") lines.push("", "## Notes", "", document.notes.trim());
  return lines.join("\n") + "\n";
}

const STEP_LINE = /^[-*]\s+\[([ xX~-])\]\s+(?:\[([^\]]+)\]\s+)?(.*?)(?:\s+\(after:\s*([^)]*)\))?(?:\s+@(\S+))?\s*$/;

/**
 * Wiersze bez checkboxa poza sekcją notatek są pomijane, żeby plan pisany swobodnie
 * nadal się wczytał; brak identyfikatora w nawiasach daje kolejny numer kroku.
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

/** Wiąże odpowiedź akceptacji z konkretną wersją planu. */
function planDigest(text: string): string {
  return createHash("sha256").update(text, "utf8").digest("hex");
}

/** Zapis przez plik tymczasowy i zmianę nazwy: czytelnik nigdy nie zobaczy pliku częściowego. */
async function writePlanFile(path: string, text: string): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  const temporary = `${path}.${process.pid}.tmp`;
  await writeFile(temporary, text, "utf8");
  await rename(temporary, path);
}

/** Brak pliku daje null, inne błędy są przekazywane dalej. */
async function readPlanFile(path: string): Promise<string | null> {
  try {
    return await readFile(path, "utf8");
  } catch (failure) {
    if ((failure as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw failure;
  }
}

export { STATUS_MARK, MARK_STATUS, stepLine, toMarkdown, fromMarkdown, planDigest, writePlanFile, readPlanFile };
