// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: workspace (program agents narzędzi natywnych Danaco Code).
// Odpowiedzialność: moduł normalizuje i kontroluje zakresy zapisu agentów, wykrywa ich
//   nakładanie się, przygotowuje miejsce pracy agenta wraz z opcjonalnym worktree oraz ustala
//   stan zmian w katalogu agenta względem rewizji wyjściowej.
// Zależności: funkcje systemu plików i ścieżek środowiska wykonawczego, klasa błędu `ToolError`
//   i typ `ToolContext` rdzenia narzędzi natywnych oraz typy wpisu i magazynu z modułu `store`.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { realpathSync } from "node:fs";
import { isAbsolute, join, relative, resolve } from "node:path";
import { ToolError } from "../core/index.ts";
import type { ToolContext } from "../core/index.ts";
import type { AgentRecord, AgentStore } from "./store.ts";

/** Stała określa najwyższą dopuszczalną liczbę katalogów w zakresie zapisu agenta (`write_scope`). */
const MAX_SCOPE_DIRS = 10;

/**
 * Ocenia, czy dwie ścieżki nakładają się, to jest czy są równe albo jedna jest przodkiem drugiej.
 *
 * @param left Pierwsza porównywana ścieżka.
 * @param right Druga porównywana ścieżka.
 * @returns Wartość prawda, gdy ścieżki nakładają się; w przeciwnym razie wartość fałsz.
 */
function overlap(left: string, right: string): boolean {
  const a = left.replace(/\/+$/, "");
  const b = right.replace(/\/+$/, "");
  return a === b || a.startsWith(b + "/") || b.startsWith(a + "/");
}

/**
 * Rozwiązuje ścieżkę do postaci rzeczywistej, usuwając dowiązania symboliczne; przy niepowodzeniu
 * zwraca ścieżkę jedynie znormalizowaną.
 *
 * @param path Ścieżka wejściowa do rozwiązania.
 * @returns Rzeczywista ścieżka albo ścieżka znormalizowana, gdy rozwiązanie nie jest możliwe.
 */
function realPath(path: string): string {
  try {
    return realpathSync(path);
  } catch {
    return resolve(path);
  }
}

/**
 * Przekształca zakres zapisu w listę ścieżek bezwzględnych bez powtórzeń, rozwiązując ścieżki
 * względne względem katalogu roboczego.
 *
 * @param scope Lista katalogów zakresu zapisu podana przez wywołującego.
 * @param cwd Katalog roboczy, względem którego rozwiązywane są ścieżki względne.
 * @returns Lista ścieżek bezwzględnych zakresu zapisu bez powtórzeń.
 * @throws ToolError, gdy którakolwiek ścieżka jest zbyt ogólna, aby wyznaczać bezpieczny zakres.
 */
function normalizeScope(scope: readonly string[], cwd: string): string[] {
  const out: string[] = [];
  for (const item of scope) {
    const real = realPath(isAbsolute(item.trim()) ? item.trim() : resolve(cwd, item.trim()));
    if ((real.match(/\//g) ?? []).length < 2)
      throw new ToolError("invalid_argument", "write_scope: ścieżka " + real + " jest zbyt ogólna.", "Podaj katalog projektu albo jego część.");
    if (!out.includes(real)) out.push(real);
  }
  return out;
}

/** Kolizja zakresu zapisu z pracującym agentem sesji. */
interface ScopeCollision {
  number: number;
  mine: string;
  theirs: string;
}

/**
 * Wyszukuje kolizję podanego zakresu zapisu z zakresem zapisu pracującego agenta sesji.
 *
 * @param scope Zakres zapisu sprawdzany względem pracujących agentów.
 * @param agents Wpisy agentów sesji brane pod uwagę przy wykrywaniu kolizji.
 * @param except Numer agenta pomijanego w porównaniu; wartość zero nie pomija żadnego.
 * @returns Opis pierwszej znalezionej kolizji albo wartość `null`, gdy kolizji nie ma.
 */
function scopeCollision(scope: readonly string[], agents: readonly AgentRecord[], except = 0): ScopeCollision | null {
  for (const agent of agents) {
    if (agent.state !== "working" || agent.number === except) continue;
    for (const theirs of agent.writeScope) for (const mine of scope) if (overlap(mine, theirs)) return { number: agent.number, mine, theirs };
  }
  return null;
}

/**
 * Wyznacza opisy par pracujących agentów, których zakresy zapisu nakładają się.
 *
 * @param agents Wpisy agentów sesji, spośród których brani są agenci pracujący.
 * @returns Lista tekstowych opisów kolizji; lista pusta, gdy nakładań nie ma.
 */
function scopeOverlaps(agents: readonly AgentRecord[]): string[] {
  const working = agents.filter((agent) => agent.state === "working");
  const found: string[] = [];
  for (const [index, first] of working.entries()) {
    for (const second of working.slice(index + 1)) {
      const hit = scopeCollision(first.writeScope, [second]);
      if (hit !== null) found.push("#" + String(first.number) + " i #" + String(second.number) + " (" + hit.mine + ")");
    }
  }
  return found;
}

/** Wynik polecenia git: powodzenie i oczyszczone wyjście. */
interface GitOutcome {
  ok: boolean;
  text: string;
}

/**
 * Uruchamia polecenie git w katalogu agenta i zwraca powodzenie oraz oczyszczone wyjście.
 *
 * @param context Kontekst wywołania, przez który uruchamiany jest proces polecenia.
 * @param cwd Katalog roboczy polecenia git.
 * @param args Argumenty polecenia git.
 * @returns Wynik polecenia z informacją o powodzeniu i oczyszczonym tekstem wyjścia; niepowodzenie uruchomienia zwraca komunikat błędu.
 */
async function git(context: ToolContext, cwd: string, args: string[]): Promise<GitOutcome> {
  try {
    const outcome = await context.spawn({ argv: ["git", ...args], cwd, env: { LC_ALL: "C", GIT_TERMINAL_PROMPT: "0" }, timeoutMs: 30_000, captureChars: 20_000 });
    return { ok: outcome.exitCode === 0, text: (outcome.exitCode === 0 ? outcome.stdout : outcome.stderr).trimEnd() };
  } catch (failure) {
    return { ok: false, text: failure instanceof Error ? failure.message : String(failure) };
  }
}

/** Miejsce pracy agenta: katalog, gałąź własnego worktree i rewizja wyjściowa. */
interface Workspace {
  directory: string;
  branch: string;
  baseCommit: string;
  note: string;
}

/**
 * Ustala miejsce pracy agenta. Z `worktree` tworzy własne drzewo git na osobnej gałęzi w katalogu
 * agenta w sesji; katalog poza repozytorium daje błąd przy jawnym żądaniu, a notę przy wartości z roli.
 */
async function prepareWorkspace(context: ToolContext, store: AgentStore, number: number, directory: string, worktree: boolean, explicit: boolean): Promise<Workspace> {
  const top = await git(context, directory, ["rev-parse", "--show-toplevel"]);
  const head = top.ok ? await git(context, directory, ["rev-parse", "HEAD"]) : top;
  const plain: Workspace = { directory, branch: "", baseCommit: head.ok ? head.text : "", note: "" };
  if (!worktree) return plain;
  if (!head.ok) {
    if (explicit) throw new ToolError("invalid_argument", "worktree: katalog " + directory + " nie leży w repozytorium git z rewizją.", "Pomiń worktree albo wskaż katalog repozytorium.");
    return { ...plain, note: "worktree pominięty: katalog poza repozytorium git" };
  }
  const branch = "agent/" + context.session.id.replace(/[^A-Za-z0-9._-]/g, "-") + "-" + String(number);
  const path = join(store.directory(number), "worktree");
  const added = await git(context, top.text, ["worktree", "add", "-b", branch, path, "HEAD"]);
  if (!added.ok) throw new ToolError("worktree_failed", "Nie udało się utworzyć worktree agenta: " + added.text.split("\n")[0] + ".");
  return { directory: join(path, relative(realPath(top.text), realPath(directory))), branch, baseCommit: head.text, note: "" };
}

/** Stan zmian w katalogu agenta: pliki poza rewizją i zestawienie względem rewizji wyjściowej. */
interface WorkspaceChanges {
  available: boolean;
  uncommitted: string[];
  stat: string;
}

/**
 * Ustala stan zmian w katalogu agenta: pliki poza rewizją oraz zestawienie zmian względem rewizji wyjściowej.
 *
 * @param context Kontekst wywołania, przez który uruchamiane są polecenia git.
 * @param record Wpis agenta, którego katalog jest badany.
 * @returns Stan zmian z informacją o dostępności repozytorium, plikach poza rewizją i zestawieniu zmian.
 */
async function workspaceChanges(context: ToolContext, record: AgentRecord): Promise<WorkspaceChanges> {
  const status = await git(context, record.directory, ["status", "--porcelain"]);
  if (!status.ok) return { available: false, uncommitted: [], stat: "" };
  const uncommitted = status.text.split("\n").filter((line) => line.trim() !== "").map((line) => line.slice(3));
  const stat = record.baseCommit === "" ? { ok: false, text: "" } : await git(context, record.directory, ["diff", "--stat", record.baseCommit]);
  return { available: true, uncommitted, stat: stat.ok ? stat.text : "" };
}

/**
 * Buduje jednowierszowy opis plików niezapisanych w rewizji na podstawie stanu zmian katalogu.
 *
 * @param changes Stan zmian katalogu agenta.
 * @param limit Najwyższa liczba nazw plików wymienionych wprost; pozostałe są zliczane.
 * @returns Opis plików poza rewizją albo pusty tekst, gdy ich nie ma lub repozytorium jest niedostępne.
 */
function uncommittedLine(changes: WorkspaceChanges, limit = 5): string {
  if (!changes.available || changes.uncommitted.length === 0) return "";
  const shown = changes.uncommitted.slice(0, limit).join(", ");
  const rest = changes.uncommitted.length - limit;
  return "poza rewizją: " + String(changes.uncommitted.length) + " plików (" + shown + (rest > 0 ? ", +" + String(rest) : "") + ")";
}

export { MAX_SCOPE_DIRS, normalizeScope, overlap, prepareWorkspace, scopeCollision, scopeOverlaps, uncommittedLine, workspaceChanges };
export type { ScopeCollision, Workspace, WorkspaceChanges };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
