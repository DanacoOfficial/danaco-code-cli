// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł hooka wykrywacza wad kodowania (zdarzenie `PreToolUse`, grupa RESOURCES). Odpowiada za
// kontrolę treści, którą dodaje zapis pliku (zapis całego pliku, edycja, lista edycji) albo commit
// (narzędzie commitu i polecenie `git commit` w powłoce). Odmowa następuje przed zapisem, więc
// plik nie powstaje, a komunikat wskazuje wiersze i sposób poprawy. W trybie obserwacji trafienia
// trafiają tylko do dziennika. Hook nie ma stanu naprawy: poprawioną treść model zapisuje ponownie.

import { appendFileSync, mkdirSync, readFileSync, statSync } from "node:fs";
import { basename, join } from "node:path";
import { readGroup } from "../../../../config/index.ts";
import type { EnvSource } from "../../../../config/index.ts";
import type { Clock } from "../../../../shared/index.ts";
import { answered, failed, passed } from "../../hook-run.ts";
import type { HookRun } from "../../hook-run.ts";
import type { HookMessages } from "../../messages.ts";
import { addedLines } from "./added.ts";
import { detectCommitMessage, detectDefects } from "./detect.ts";
import { commitMessagesFromCommand, proposedChange, sourceStyle } from "./extract.ts";
import { CODE_DEFECTS } from "./keys.ts";
import { describeDefects } from "./report.ts";
import type { Defect, DefectSettings } from "./types.ts";

// --- Zależności i ustawienia ---
/**
 * Zależności hooka: katalog komunikatów wykrywacza, środowisko, zegar, katalog stanu hooków
 * (dziennik obserwacji), katalog roboczy procesu i odczyt tekstu pliku (`undefined`, gdy pliku nie
 * ma albo jest za duży).
 */
interface CodeDefectsDeps {
  messages: HookMessages;
  env: EnvSource;
  clock: Clock;
  stateDirectory: string;
  workingDirectory: string;
  readText?: (path: string) => string | undefined;
}

/** Największy rozmiar pliku odczytywanego do porównania z nową treścią, w bajtach. */
const READ_LIMIT_BYTES = 2 * 1024 * 1024;

/** Odczytuje plik jako tekst; brak pliku, błąd odczytu i zbyt duży plik dają `undefined`. */
function defaultReadText(path: string): string | undefined {
  try {
    if (statSync(path).size > READ_LIMIT_BYTES) return undefined;
    return readFileSync(path, "utf8");
  } catch {
    return undefined;
  }
}

/** Buduje ustawienia wykrywaczy z wartości grupy zmiennych. */
function settingsOf(values: ReturnType<typeof readCodeDefects>): DefectSettings {
  return {
    allowLabels: new Set(values.ALLOW_LABELS.map((label) => label.toUpperCase())),
    disabled: new Set(values.DISABLED_RULES),
    labelNouns: values.LABEL_NOUNS,
    identifierNouns: values.IDENTIFIER_NOUNS,
    genericNames: new Set(values.GENERIC_NAMES),
    telegraphicDeny: values.TELEGRAPHIC_DENY_WORDS,
    telegraphicWarn: values.TELEGRAPHIC_WARN_WORDS,
    commentLimit: values.COMMENT_LIMIT,
    lineLimit: values.LINE_LIMIT,
    numberedMin: values.NUMBERED_LIST_MIN,
  };
}

/** Czyta wartości grupy zmiennych CODE_DEFECTS ze środowiska. */
function readCodeDefects(env: EnvSource) {
  return readGroup(CODE_DEFECTS, env);
}

/** Wartości grupy zmiennych CODE_DEFECTS. */
type Values = ReturnType<typeof readCodeDefects>;

/** Zwraca ustawienia wykrywaczy odczytane ze środowiska. */
function defectSettings(env: EnvSource): DefectSettings {
  return settingsOf(readCodeDefects(env));
}

// --- Kontrola jednego wywołania ---
/** Wynik kontroli: rodzaj celu, nazwa celu pokazywana w komunikacie i trafienia. */
interface Checked {
  kind: "file" | "commit";
  target: string;
  defects: Defect[];
}

/** Czy ścieżka zaczyna się od któregoś z przedrostków. */
function underPrefix(path: string, prefixes: readonly string[]): boolean {
  return prefixes.some((prefix) => prefix !== "" && path.startsWith(prefix));
}

/** Sprawdza treść dodawaną przez narzędzie zapisu pliku. */
function checkFile(
  input: Record<string, unknown>,
  cwd: string,
  values: Values,
  settings: DefectSettings,
  readText: (path: string) => string | undefined,
): Checked | undefined {
  const change = proposedChange(input, cwd, readText);
  if (change === undefined || underPrefix(change.path, values.EXEMPT_PATHS)) return undefined;
  const style = sourceStyle(change.path, change.after);
  if (style === undefined) return undefined;
  const defects = detectDefects(
    {
      text: change.after,
      path: change.path,
      style,
      newFile: change.newFile,
      danacoStandard: underPrefix(change.path, values.STANDARD_REPOS),
      cliOutput: values.CLI_OUTPUT_FILES.includes(basename(change.path)),
      added: addedLines(change.before, change.after),
    },
    settings,
  );
  return { kind: "file", target: change.path, defects };
}

/** Sprawdza treść commitu podaną w polu narzędzia albo w poleceniu `git commit`. */
function checkCommit(messages: readonly string[], settings: DefectSettings): Checked {
  return { kind: "commit", target: "commit", defects: messages.flatMap((text) => detectCommitMessage(text, settings)) };
}

// --- Odpowiedź hooka ---
/** Zapisuje wpis dziennika obserwacji; błąd zapisu nie przerywa pracy. */
function observe(checked: Checked, event: Record<string, unknown>, deps: CodeDefectsDeps, values: Values): void {
  const entry = {
    time: new Date(deps.clock.now()).toISOString().slice(0, 19) + "Z",
    session: String(event["session_id"] ?? "").slice(0, 40),
    tool: event["tool_name"],
    target: checked.target,
    rules: [...new Set(checked.defects.map((defect) => defect.rule))],
    count: checked.defects.length,
  };
  try {
    mkdirSync(deps.stateDirectory, { recursive: true, mode: 0o700 });
    appendFileSync(join(deps.stateDirectory, values.OBSERVATIONS_FILE), JSON.stringify(entry) + "\n");
  } catch {
    return;
  }
}

/** Składa odpowiedź: odmowa przy trafieniach odmawiających, kontekst przy samych ostrzeżeniach. */
function respond(checked: Checked, tool: string, deps: CodeDefectsDeps, values: Values): HookRun {
  const [english, polish] = describeDefects(deps.messages, checked.defects, values.MAX_REPORTED);
  const fields = { tool, file: checked.target, count: checked.defects.length, details_en: english, details_pl: polish };
  if (checked.defects.some((defect) => defect.severity === "deny")) {
    const key = checked.kind === "commit" ? "code_defects.denied_commit" : "code_defects.denied";
    const reason = deps.messages.notice(key, fields);
    return answered(
      deps.messages.attachOfficial({
        hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "deny", permissionDecisionReason: reason },
      }),
    );
  }
  const context = deps.messages.notice("code_defects.warned", fields, false);
  return answered({ hookSpecificOutput: { hookEventName: "PreToolUse", additionalContext: context } });
}

// --- Uruchomienie hooka ---
/** Czy wartość jest zwykłym obiektem (nie tablicą i nie wartością pustą). */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Uruchamia hook: wyłączony tryb i narzędzia spoza list nie dają treści; zapis pliku, commit i
 * polecenie `git commit` są kontrolowane. Usterka kończy się komunikatem błędu bez odmowy.
 */
function codeDefectsHook(event: unknown, deps: CodeDefectsDeps): HookRun {
  try {
    if (!isRecord(event)) return passed();
    const values = readCodeDefects(deps.env);
    if (values.MODE === "off") return passed();
    const tool = typeof event["tool_name"] === "string" ? event["tool_name"] : "";
    const input = isRecord(event["tool_input"]) ? event["tool_input"] : {};
    const settings = settingsOf(values);
    const cwd = typeof event["cwd"] === "string" && event["cwd"] !== "" ? event["cwd"] : deps.workingDirectory;
    let checked: Checked | undefined;
    if (values.WRITE_TOOLS.includes(tool)) checked = checkFile(input, cwd, values, settings, deps.readText ?? defaultReadText);
    else if (values.COMMIT_TOOLS.includes(tool)) {
      const message = input["message"];
      checked = typeof message === "string" ? checkCommit([message], settings) : undefined;
    } else if (values.SHELL_TOOLS.includes(tool)) {
      const command = input["command"];
      const messages = typeof command === "string" ? commitMessagesFromCommand(command) : [];
      checked = messages.length > 0 ? checkCommit(messages, settings) : undefined;
    }
    if (checked === undefined || checked.defects.length === 0) return passed();
    if (values.MODE === "observe") {
      observe(checked, event, deps, values);
      return passed();
    }
    return respond(checked, tool, deps, values);
  } catch (error) {
    return failed(deps.messages, "code_defects.hook_error", error);
  }
}

export { codeDefectsHook, defectSettings };
export type { CodeDefectsDeps };
