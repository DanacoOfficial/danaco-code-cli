// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Klasyfikator wad kodowania działa na wyjściu modelu w chwili jego odbioru. Wywołanie narzędzia
// zapisu, commitu albo polecenia powłoki z dokumentem wbudowanym jest oceniane już podczas
// strumieniowania, a pierwsza pewna wada przerywa odbiór, zanim model wygeneruje resztę wadliwej
// treści i zanim cokolwiek zostanie zapisane.

import { readFileSync, statSync } from "node:fs";
import { basename, isAbsolute, join, resolve } from "node:path";
import { readGroup } from "../../../../config/index.ts";
import type { EnvSource } from "../../../../config/index.ts";
import { parsePartialJson } from "../../../../sdk/partial-json.ts";
import type { StreamEvent } from "../../../../sdk/stream-events.ts";
import type { HookMessages } from "../../messages.ts";
import { hostPath } from "../../host-slots.ts";
import { addedLines } from "./added.ts";
import { detectCommitMessage, detectDefects } from "./detect.ts";
import { commitMessagesFromCommand, proposedChange, sourceStyle } from "./extract.ts";
import { CODE_DEFECTS } from "./keys.ts";
import { codeDefectsMessages } from "./messages-source.ts";
import { describeDefects } from "./report.ts";
import { defectSettings } from "./settings.ts";
import type { Defect, DefectSettings } from "./types.ts";

/**
 * Typ dotyczy: odrzucenie wywołania narzędzia: nazwa narzędzia, cel w komunikacie, trafienia i powód dla
 * modelu.
 */
interface Rejection {
  tool: string;
  target: string;
  defects: Defect[];
  reason: string;
}

interface ClassifierOptions {
  env: EnvSource;
  cwd: string;
  readText?: (path: string) => string | undefined;
  messages?: HookMessages;
}

interface PendingCall {
  name: string;
  json: string;
  checkedLines: number;
}

/** Klasyfikator jednej odpowiedzi modelu; nowy obiekt powstaje dla każdego żądania. */
interface OutputClassifier {
  observe(event: StreamEvent): Rejection | undefined;
}

// Pliki większe od tej granicy nie są czytane do porównania, żeby kontrola nie spowalniała
// odbioru.
const READ_LIMIT_BYTES = 2 * 1024 * 1024;

// Reguł zależnych od całego pliku nie da się rozstrzygnąć na niepełnej treści w trakcie odbioru.
const FILE_LEVEL_RULES = new Set(["comment-share", "label-in-file-name"]);

function defaultReadText(path: string): string | undefined {
  try {
    if (statSync(path).size > READ_LIMIT_BYTES) return undefined;
    return readFileSync(path, "utf8");
  } catch {
    return undefined;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function underPrefix(path: string, prefixes: readonly string[]): boolean {
  return prefixes.some((prefix) => prefix !== "" && path.startsWith(prefix));
}

// Ostatnie wiersze komentarza mogą być początkiem bloku, który model jeszcze pisze, dlatego
// w trakcie odbioru uwzględniane są wyłącznie trafienia leżące przed tym niedokończonym blokiem.
function stableLimit(lines: readonly string[]): number {
  let limit = lines.length;
  while (limit > 0 && /^\s*(?:\/\/|#|\*|\/\*)/.test(lines[limit - 1] ?? "")) limit--;
  return limit;
}

// Polecenie powłoki zapisuje plik dokumentem wbudowanym, gdy w wierszu z `<<` stoi przekierowanie
// do pliku albo `tee`; treść dokumentu jest wtedy nową treścią tego pliku.
function heredocWrites(command: string): { path: string; append: boolean; body: string }[] {
  const writes: { path: string; append: boolean; body: string }[] = [];
  const pattern = /^([^\n]*?)<<-?\s*['"]?(\w+)['"]?([^\n]*)\n([\s\S]*?)\n[ \t]*\2[ \t]*(?:\n|$)/gm;
  for (const match of command.matchAll(pattern)) {
    const line = (match[1] ?? "") + " " + (match[3] ?? "");
    const redirect = /(>>?)\s*(['"]?)([^\s'"]+)\2/.exec(line);
    const tee = /\btee\s+(-a\s+)?(['"]?)([^\s'"]+)\2/.exec(line);
    if (redirect !== null) writes.push({ path: redirect[3] ?? "", append: redirect[1] === ">>", body: match[4] ?? "" });
    else if (tee !== null) writes.push({ path: tee[3] ?? "", append: tee[1] !== undefined, body: match[4] ?? "" });
  }
  return writes;
}

function createOutputClassifier(options: ClassifierOptions): OutputClassifier {
  const values = readGroup(CODE_DEFECTS, options.env);
  // Bez jawnej listy repozytorium Danaco Code leży pod katalogiem projektów ze slotu serwera.
  const defaultRepo = hostPath("nexus", "danaco-projects/danaco-code/", options.env);
  const standardRepos = values.STANDARD_REPOS.length > 0 ? values.STANDARD_REPOS : defaultRepo === "" ? [] : [defaultRepo];
  const settings: DefectSettings = defectSettings(options.env);
  const readText = options.readText ?? defaultReadText;
  const messages = options.messages ?? codeDefectsMessages();
  const calls = new Map<number, PendingCall>();
  const absolute = (path: string): string => (isAbsolute(path) ? resolve(path) : resolve(join(options.cwd, path)));

  const reject = (tool: string, target: string, kind: "file" | "commit", defects: Defect[]): Rejection | undefined => {
    if (values.MODE === "observe" || !defects.some((defect) => defect.severity === "deny")) return undefined;
    const [english, polish] = describeDefects(messages, defects, values.MAX_REPORTED);
    const key = kind === "commit" ? "code_defects.denied_commit" : "code_defects.denied";
    const fields = { tool, file: target, count: defects.length, details_en: english, details_pl: polish };
    return { tool, target, defects, reason: messages.notice(key, fields, false) };
  };

  const checkSource = (path: string, text: string, before: string | undefined, newFile: boolean, partial: boolean): Defect[] => {
    if (underPrefix(path, values.EXEMPT_PATHS)) return [];
    const style = sourceStyle(path, text);
    if (style === undefined) return [];
    const lines = text.split("\n");
    const limit = partial ? stableLimit(lines) : lines.length;
    const found = detectDefects(
      {
        text,
        path,
        style,
        newFile,
        danacoStandard: underPrefix(path, standardRepos),
        cliOutput: values.CLI_OUTPUT_FILES.includes(basename(path)),
        added: addedLines(before, text),
        ...(before !== undefined && !partial ? { before } : {}),
      },
      settings,
    );
    return partial ? found.filter((defect) => defect.line <= limit && !FILE_LEVEL_RULES.has(defect.rule)) : found;
  };

  const partialCheck = (call: PendingCall): Rejection | undefined => {
    if (!values.WRITE_TOOLS.includes(call.name)) return undefined;
    const input = parsePartialJson(call.json);
    if (!isRecord(input)) return undefined;
    const body = typeof input["content"] === "string" ? input["content"] : typeof input["new_string"] === "string" ? input["new_string"] : undefined;
    const given = typeof input["file_path"] === "string" ? input["file_path"] : undefined;
    if (body === undefined || given === undefined) return undefined;
    const complete = body.slice(0, body.lastIndexOf("\n") + 1);
    const count = complete.split("\n").length - 1;
    if (count <= call.checkedLines) return undefined;
    call.checkedLines = count;
    const path = absolute(given);
    const before = typeof input["old_string"] === "string" ? input["old_string"] : readText(path);
    return reject(call.name, path, "file", checkSource(path, complete, before, false, true));
  };

  const finalCheck = (call: PendingCall): Rejection | undefined => {
    let input: unknown;
    try {
      input = JSON.parse(call.json === "" ? "{}" : call.json);
    } catch {
      return undefined;
    }
    if (!isRecord(input)) return undefined;
    if (values.WRITE_TOOLS.includes(call.name)) {
      const change = proposedChange(input, options.cwd, readText);
      if (change === undefined) return undefined;
      return reject(call.name, change.path, "file", checkSource(change.path, change.after, change.before, change.newFile, false));
    }
    if (values.COMMIT_TOOLS.includes(call.name) && typeof input["message"] === "string")
      return reject(call.name, "commit", "commit", detectCommitMessage(input["message"], settings));
    if (values.SHELL_TOOLS.includes(call.name) && typeof input["command"] === "string") {
      const command = input["command"];
      const commits = commitMessagesFromCommand(command).flatMap((text) => detectCommitMessage(text, settings));
      const commitRejection = reject(call.name, "commit", "commit", commits);
      if (commitRejection !== undefined) return commitRejection;
      for (const write of heredocWrites(command)) {
        const path = absolute(write.path);
        const before = write.append ? undefined : readText(path);
        const rejection = reject(call.name, path, "file", checkSource(path, write.body, before, before === undefined && !write.append, false));
        if (rejection !== undefined) return rejection;
      }
    }
    return undefined;
  };

  return {
    observe(event) {
      if (values.MODE === "off") return undefined;
      if (event.type === "content_block_start" && event.content_block.type === "tool_use") {
        calls.set(event.index, { name: event.content_block.name, json: "", checkedLines: 0 });
        return undefined;
      }
      const call = calls.get(event.type === "content_block_delta" || event.type === "content_block_stop" ? event.index : -1);
      if (call === undefined) return undefined;
      if (event.type === "content_block_delta" && event.delta.type === "input_json_delta") {
        call.json += event.delta.partial_json;
        return partialCheck(call);
      }
      if (event.type === "content_block_stop") {
        calls.delete(event.index);
        return finalCheck(call);
      }
      return undefined;
    },
  };
}

export { createOutputClassifier, heredocWrites };
export type { ClassifierOptions, OutputClassifier, Rejection };
