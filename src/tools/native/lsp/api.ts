// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: lsp/api (sektor narzędzi natywnych Danaco Code).
// Odpowiedzialność: moduł udostępnia wąski interfejs programowy programu analizy języka dla innych
//   programów oraz łączy go z interfejsem usługi językowej narzędzia zmiany nazw. Interfejs obejmuje
//   wyszukiwanie odwołań, planowanie zmiany nazwy, diagnostykę pliku i wskazywanie definicji; żadna
//   metoda nie zapisuje plików projektu.
// Zależności: fabryka usługi kontekstowej i typy kontekstu z sektora rdzenia, typy usługi językowej
//   z modułu code/services oraz operacje programu analizy języka z modułów diagnose, navigate,
//   rename, symbols i workbench.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { contextual } from "../core/index.ts";
import type { ContextualService, ToolContext } from "../core/index.ts";
import type { LanguageProblem, LanguageRenameRequest, LanguageRenameResult, LanguageService } from "./code/services.ts";
import { fileDiagnostics } from "./diagnose.ts";
import type { Diagnostic, FileDiagnostics } from "./diagnose.ts";
import { collectReferences } from "./navigate.ts";
import { planRename } from "./rename.ts";
import type { FileEdits, RenamePlan, TextEdit } from "./rename.ts";
import type { CodeSymbol } from "./symbols.ts";
import { LspRuntime, Workbench, matchesSelector, resolveTarget } from "./workbench.ts";
import type { Position } from "./workbench.ts";

/** Nazwa interfejsu w `services` wykonawcy. */
const LSP_SERVICE = "lsp";

/** Wskazanie symbolu: nazwa albo plik z wierszem i kolumną od 1. */
interface SymbolRequest {
  symbol?: string | undefined;
  file?: string | undefined;
  line?: number | undefined;
  column?: number | undefined;
  root?: string | undefined;
  language?: string | undefined;
  timeout_s?: number | undefined;
}

/**
 * Wynik wyszukiwania odwołań do symbolu. Pole `symbol` zawiera nazwę symbolu, pole `root` korzeń
 * projektu objętego wyszukiwaniem, pole `analysis` źródło wyniku (nazwa serwera języka albo analiza
 * lokalna), a pole `positions` listę miejsc odwołań.
 */
interface ReferencesResult {
  symbol: string;
  root: string;
  analysis: string;
  positions: Position[];
}

/** Żądanie diagnostyki pliku: ścieżka pliku, opcjonalna treść do sprawdzenia zamiast treści z dysku, opcjonalny katalog główny projektu i limit czasu pracy serwera języka. */
interface DiagnosticsRequest {
  file: string;
  /** Treść do sprawdzenia zamiast treści z dysku (kontrola przed zapisem). */
  text?: string | undefined;
  root?: string | undefined;
  timeout_s?: number | undefined;
}

/** Wąski interfejs programu `lsp` dla innych programów; żadna metoda nie zapisuje plików projektu. */
interface LspApi {
  references(request: SymbolRequest & { include_declaration?: boolean | undefined }, context: ToolContext): Promise<ReferencesResult>;
  rename(request: SymbolRequest & { new_name: string }, context: ToolContext): Promise<RenamePlan>;
  diagnostics(request: DiagnosticsRequest, context: ToolContext): Promise<FileDiagnostics>;
  definitions(request: { symbol: string; file?: string | undefined; root?: string | undefined }, context: ToolContext): Promise<CodeSymbol[]>;
  shutdown(): number;
}

/**
 * Buduje interfejs programowy programu analizy języka na podstawie stanu wspólnego. Zwrócony obiekt
 * wykonuje każdą operację w kontekście roboczym jednego wywołania; metody wyszukiwania i diagnostyki
 * korzystają z serwera języka, a przy jego braku z analizy lokalnej, i nie zapisują plików projektu.
 *
 * @param runtime Stan wspólny programu analizy języka z pulą serwerów języka i indeksem symboli.
 * @returns Interfejs programowy z operacjami odwołań, zmiany nazwy, diagnostyki, definicji i zamknięcia.
 */
function createLspApi(runtime: LspRuntime): LspApi {
  return {
    async references(request, context) {
      const bench = new Workbench(runtime, context, request.timeout_s);
      const target = await resolveTarget(bench, request);
      const found = await collectReferences(bench, target, request.include_declaration !== false);
      return { symbol: target.word, root: target.root, analysis: found.analysis, positions: found.positions };
    },
    async rename(request, context) {
      const bench = new Workbench(runtime, context, request.timeout_s);
      return planRename(bench, await resolveTarget(bench, request), request.new_name);
    },
    async diagnostics(request, context) {
      const bench = new Workbench(runtime, context, request.timeout_s);
      const root = request.root === undefined ? undefined : bench.resolvePath(request.root);
      return fileDiagnostics(bench, bench.resolvePath(request.file), request.text, root);
    },
    async definitions(request, context) {
      const bench = new Workbench(runtime, context);
      const pool = request.file === undefined ? (await bench.index(bench.resolvePath(request.root ?? context.cwd))).symbols : bench.symbols(bench.resolvePath(request.file));
      return pool.filter((symbol) => matchesSelector(symbol, request.symbol));
    },
    shutdown: () => runtime.shutdown(),
  };
}

const PROBLEM_SEVERITIES: Readonly<Record<string, NonNullable<LanguageProblem["severity"]>>> = { error: "error", warning: "warning", info: "information", hint: "hint" };

function seconds(timeoutMs: number): number {
  return Math.max(0.05, timeoutMs / 1000);
}

async function serviceRename(api: LspApi, context: ToolContext, request: LanguageRenameRequest): Promise<LanguageRenameResult | null> {
  if (request.signal.aborted) return null;
  const plan = await api.rename({ file: request.file, line: request.line, column: request.column, new_name: request.newName, root: request.root, timeout_s: seconds(request.timeoutMs) }, context);
  if (plan.analysis === "text" || request.signal.aborted) return null;
  const edits = plan.files.flatMap((file) => file.edits.map((edit) => ({ path: file.path, line: edit.line, column: edit.column, endLine: edit.end_line, endColumn: edit.end_column, newText: edit.new_text })));
  return { edits, server: plan.analysis };
}

async function serviceDiagnostics(api: LspApi, context: ToolContext, request: { file: string; root: string; timeoutMs: number }): Promise<LanguageProblem[] | null> {
  const found = await api.diagnostics({ file: request.file, root: request.root, timeout_s: seconds(request.timeoutMs) }, context);
  if (found.analysis === "syntax") return null;
  return found.items.map((item) => ({ line: item.line, column: item.column, message: item.message, severity: PROBLEM_SEVERITIES[item.severity] ?? "error" }));
}

/** Interfejs `LanguageService` narzędzia `CodeRename` zbudowany na `LspApi`; `null` oznacza brak serwera, błąd serwera albo upływ limitu. */
function languageService(api: LspApi): ContextualService<LanguageService> {
  return contextual((context) => ({
    rename: (request) => serviceRename(api, context, request).catch(() => null),
    diagnostics: (request) => serviceDiagnostics(api, context, request).catch(() => null),
  }));
}

export { LSP_SERVICE, createLspApi, languageService };
export type { LspApi, SymbolRequest, ReferencesResult, DiagnosticsRequest, RenamePlan, FileEdits, TextEdit, FileDiagnostics, Diagnostic, Position, CodeSymbol };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
