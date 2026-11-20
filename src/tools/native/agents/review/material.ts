// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// -----------------------------------------------------------------------------
// Moduł: material (składowa przeglądu programu agents narzędzi natywnych Danaco Code).
// Odpowiedzialność: moduł zbiera materiał przeglądu dla wybranego celu — rewizji, zmian
//   przygotowanych, wskazanych plików, zmian agenta albo drzewa roboczego — pomija pliki chronione,
//   maskuje wartości wyglądające na sekrety i wyznacza odcisk stanu przedmiotu przeglądu.
// Zależności: funkcje systemu plików i ścieżek środowiska wykonawczego, klasa błędu, funkcja
//   maskowania i typ kontekstu rdzenia narzędzi natywnych, funkcje modułu bezpieczeństwa oraz
//   operacje git i dostęp do usługi programu agents z modułów `gitops` i `services`.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { ToolError, maskResult } from "../../core/index.ts";
import type { ToolContext } from "../../core/index.ts";
import { sha256, splitLines } from "../../safety/index.ts";
import { checkedRevision, git, revision, splitZero, topLevel, treeFingerprint } from "./gitops.ts";
import { agentsService, agentsSetting } from "./services.ts";

/** Materiał przeglądu: rodzaj celu, przedmiot, katalog roboczy, wykaz plików, treść oraz liczniki plików pominiętych i zamaskowanych sekretów. */
interface Material {
  kind: "worktree" | "revision" | "staged" | "files" | "agent";
  subject: string;
  /** Katalog roboczy recenzentów: korzeń repozytorium albo katalog wywołania. */
  directory: string;
  files: string[];
  text: string;
  hidden: number;
  maskedSecrets: number;
  repository: boolean;
}

const DIFF_CHARS_DEFAULT = 2_000_000;
const TARGET_PARAMETERS: readonly string[] = ["revision", "staged", "files", "number"];

function allowedPaths(context: ToolContext, root: string, relative: readonly string[]): { allowed: string[]; hidden: number } {
  const allowed = relative.filter((path) => !context.guard.isProtected(join(root, path)));
  return { allowed, hidden: relative.length - allowed.length };
}

async function untracked(context: ToolContext, root: string): Promise<string[]> {
  return splitZero((await git(context, root, ["ls-files", "-z", "--others", "--exclude-standard"])).stdout);
}

/** Różnica z pominięciem plików chronionych; pliki nieśledzone są dopisywane wykazem, bo recenzent czyta je bezpośrednio. */
async function diffMaterial(context: ToolContext, root: string, range: readonly string[], withUntracked: boolean): Promise<Pick<Material, "files" | "text" | "hidden">> {
  const named = splitZero((await git(context, root, ["diff", "--name-only", "-z", "--no-renames", ...range])).stdout);
  const tracked = allowedPaths(context, root, named);
  const fresh = withUntracked ? allowedPaths(context, root, await untracked(context, root)) : { allowed: [], hidden: 0 };
  const pathspec = tracked.hidden === 0 ? [] : ["--", ...tracked.allowed];
  const outcome = tracked.allowed.length === 0 ? null : await git(context, root, ["diff", "--no-color", "--no-renames", ...range, ...pathspec]);
  if (outcome !== null && outcome.stdoutChars > outcome.stdout.length) throw new ToolError("too_large", "Różnica przekracza limit odczytu.", "Zawęź przegląd parametrem files albo revision.");
  const listing = fresh.allowed.length === 0 ? "" : "\nPliki nowe (nieśledzone, do odczytu w całości):\n" + fresh.allowed.map((path) => "- " + join(root, path)).join("\n") + "\n";
  return { files: [...tracked.allowed, ...fresh.allowed], text: (outcome?.stdout ?? "") + listing, hidden: tracked.hidden + fresh.hidden };
}

async function agentMaterial(context: ToolContext, number: number): Promise<Material> {
  const record = agentsService(context).describe(number);
  if (record === undefined) throw new ToolError("agent_not_found", "Brak agenta #" + String(number) + " w tej sesji.");
  if (record.worktree === null) throw new ToolError("no_worktree", "Agent #" + String(number) + " nie ma własnego worktree.", "Użyj przeglądu drzewa roboczego bez parametru number.");
  const root = await topLevel(context, context.guard.check("read", record.worktree));
  const mainHead = await revision(context, record.directory, "HEAD");
  const base = (await git(context, root, ["merge-base", "HEAD", mainHead])).stdout.trim();
  const part = await diffMaterial(context, root, [base], true);
  return { kind: "agent", subject: "zmiany agenta #" + String(number) + " względem " + base.slice(0, 10), directory: root, repository: true, maskedSecrets: 0, ...part };
}

function filesMaterial(context: ToolContext, listed: readonly string[]): Material {
  const paths = listed.map((item) => context.guard.check("read", item, context.cwd));
  const lines = paths.map((path) => {
    if (!existsSync(path)) throw new ToolError("not_found", "Brak pliku: " + path + ".");
    return "- " + path + " (" + String(splitLines(readFileSync(path, "utf8")).length) + " wierszy)";
  });
  const text = "Pliki do przeglądu w całości:\n" + lines.join("\n") + "\n";
  return { kind: "files", subject: "pliki: " + String(paths.length), directory: context.cwd, files: paths, text, hidden: 0, maskedSecrets: 0, repository: false };
}

/** Zakres różnicy rewizji: zakres podany wprost, zmiany względem rodzica, a dla rewizji bez rodzica względem pustego drzewa. */
async function revisionRange(context: ToolContext, root: string, name: string): Promise<string[]> {
  if (name.includes("..")) return [name];
  const commit = await revision(context, root, name);
  const parents = (await git(context, root, ["rev-list", "--parents", "-n", "1", commit])).stdout.trim().split(" ");
  if (parents.length > 1) return [name + "^!"];
  const empty = (await git(context, root, ["hash-object", "-t", "tree", "--stdin"], { stdin: "" })).stdout.trim();
  return [empty, commit];
}

async function repositoryMaterial(input: Record<string, unknown>, context: ToolContext): Promise<Material> {
  const directory = typeof input["directory"] === "string" ? resolve(context.cwd, input["directory"]) : context.cwd;
  const root = await topLevel(context, context.guard.check("read", directory));
  const common = { directory: root, repository: true, maskedSecrets: 0 };
  if (typeof input["revision"] === "string") {
    const name = checkedRevision(input["revision"]);
    const part = await diffMaterial(context, root, await revisionRange(context, root, name), false);
    return { kind: "revision", subject: "rewizja " + name, ...common, ...part };
  }
  if (input["staged"] === true) return { kind: "staged", subject: "zmiany przygotowane do rewizji", ...common, ...(await diffMaterial(context, root, ["--cached"], false)) };
  return { kind: "worktree", subject: "zmiany drzewa roboczego względem HEAD", ...common, ...(await diffMaterial(context, root, ["HEAD"], true)) };
}

/**
 * Zbiera materiał przeglądu dla dokładnie jednego celu: rewizji, zmian przygotowanych, wskazanych
 * plików, zmian agenta albo drzewa roboczego, kontroluje rozmiar materiału i maskuje sekrety.
 *
 * @param input Parametry wywołania wskazujące cel przeglądu.
 * @param context Kontekst wywołania narzędzia.
 * @returns Zebrany materiał przeglądu z zamaskowaną treścią.
 * @throws ToolError, gdy cele wykluczają się, brak zmian do przeglądu albo materiał przekracza dopuszczalny rozmiar.
 */
async function collectMaterial(input: Record<string, unknown>, context: ToolContext): Promise<Material> {
  const chosen = TARGET_PARAMETERS.filter((name) => input[name] !== undefined && input[name] !== false);
  if (chosen.length > 1) throw new ToolError("invalid_argument", "Parametry " + chosen.join(", ") + " wykluczają się.", "Podaj jeden cel przeglądu.");
  let material: Material;
  if (typeof input["number"] === "number") material = await agentMaterial(context, input["number"]);
  else if (Array.isArray(input["files"])) material = filesMaterial(context, input["files"] as string[]);
  else material = await repositoryMaterial(input, context);
  if (material.files.length === 0) throw new ToolError("nothing_to_review", "Brak zmian do przeglądu: " + material.subject + ".", material.hidden > 0 ? "Pominięto pliki chronione: " + String(material.hidden) + "." : "");
  const limit = agentsSetting(context, "REVIEW_MAX_DIFF_CHARS", DIFF_CHARS_DEFAULT);
  if (material.text.length > limit) throw new ToolError("too_large", "Materiał ma " + String(material.text.length) + " zn., limit " + String(limit) + ".", "Zawęź przegląd parametrem files albo revision.");
  const [text, kinds] = maskResult(material.text, context.settings);
  return { ...material, text, maskedSecrets: kinds.length };
}

/**
 * Wyznacza odcisk stanu przedmiotu przeglądu; różnica odcisków przed panelem i po nim oznacza
 * zmianę plików w trakcie przeglądu.
 *
 * @param context Kontekst wywołania narzędzia.
 * @param material Materiał przeglądu, którego odcisk jest wyznaczany.
 * @returns Odcisk stanu przedmiotu przeglądu.
 */
async function materialFingerprint(context: ToolContext, material: Material): Promise<string> {
  if (material.repository) return treeFingerprint(context, material.directory);
  return sha256(material.files.map((path) => path + " " + (existsSync(path) ? sha256(readFileSync(path)) : "-")).join("\n"));
}

export { collectMaterial, materialFingerprint };
export type { Material };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
