// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// Danaco Code — moduł work-mode/event-tool-ports.
//
// Odpowiedzialność: moduł deklaruje interfejsy portów współpracy wykorzystywane przez ocenę
// wywołań narzędzi; porty odwzorowują operacje rozpoznawania poleceń, kontroli dostępu oraz
// kontroli stanu, a konkretne moduły łączone są z nimi podczas składania obsługi zdarzeń.
//
// Zależności: typ EnvSource z modułu config, typ PyDict z modułu work-mode/python-value oraz typ
// ProtectionDeps z modułu work-mode/event-tool-protection.
//
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Holding Group Sp. z o.o.

import type { EnvSource } from "../../../config/index.ts";
import type { PyDict } from "./python-value.ts";
import type { ProtectionDeps } from "./event-tool-protection.ts";

/**
 * Werdykt oceny: para złożona z decyzji oraz uzasadnienia, albo wartość null, gdy ocena nie
 * rozstrzyga żadnego ograniczenia.
 */
type Verdict = readonly [decision: string, reason: string] | null;

/** Port operacji rozpoznawania i normalizacji treści poleceń powłoki. */
interface CommandPort {
  canon(text: string): string;
  recognizes(text: string): boolean;
  containsToken(text: string): boolean;
  forSubagents(text: string): string;
}

/** Port kontroli dostępu rozstrzygający o dostępie do danych wrażliwych oraz do zapisu na dysk. */
interface GuardsPort {
  secrets: { evaluate(command: string, cwd: string): Verdict; secretPath(path: string, cwd: string): boolean; codeReadsSecret(code: string, cwd: string): string | null };
  disk: { evaluate(command: string, cwd: string): Verdict; evaluateFileWrite(path: string, cwd: string): Verdict };
}

/** Zbiorczy port ocen narzędzi łączący kontrolę poleceń, dostępu, limitów oraz kont. */
interface ToolPorts {
  readonly commands: CommandPort;
  readonly guards: GuardsPort;
  questionAllowed(state: PyDict, tool: string): boolean;
  limitRefusal(state: PyDict, tool: string, input: PyDict, shell: string | null): string | null;
  scopeDirectories(sessionId: string): string[];
  accountRefusal(event: PyDict): string | null;
  forcedLocks(state: PyDict, event: PyDict): PyDict;
  filesLimit(): number;
  waitCheck(tool: string, input: unknown): Verdict;
  namingCheck(tool: string, input: unknown): Verdict;
  unlockedPassword(event: PyDict): boolean;
}

/**
 * Zestaw zależności oceny narzędzi. Katalog stanu trybów podawany jest osobno, ponieważ kontrola
 * stanu rozpoznaje go w treści wywołań narzędzi.
 */
interface ToolDeps extends ProtectionDeps {
  readonly env: EnvSource;
  readonly ports: ToolPorts;
  readonly stateDirectory: string;
}

export type { Verdict, CommandPort, GuardsPort, ToolPorts, ToolDeps };

// Copyright (c) 2026 Danaco Holding Group Sp. z o.o. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe; wykorzystanie i redystrybucja wyłącznie na podstawie odrębnej licencji.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
