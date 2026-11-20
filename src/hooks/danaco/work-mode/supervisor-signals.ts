// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// Danaco Code — moduł work-mode/supervisor-signals.
//
// Odpowiedzialność: moduł klasyfikuje wywołania narzędzi oraz odczytuje przyrost transkryptów na
// potrzeby nadzorcy, wyznaczając cechy zmian, testów, poleceń bezpieczeństwa i zleceń agentów oraz
// składając skrót przebiegu pracy do oceny nadzorczej.
//
// Zależności: biblioteka standardowa node:fs, moduły python-path, python-format, python-regex i
// gate/python oraz moduły pomocnicze work-mode.
//
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Holding Group Sp. z o.o.

import { closeSync, openSync, readSync, statSync } from "node:fs";
import { joinPath } from "../python-path.ts";
import { pythonSplit, pythonSplitLines, pythonStrip, pythonStripChars } from "../python-format.ts";
import { pythonRegex } from "../python-regex.ts";
import { baseName, compareText, dirName, globPattern, pyStr, pyTypeName, splitExtension } from "../gate/python.ts";
import { PythonAttributeError, isValueErrorKind } from "./python-errors.ts";
import { elapsedTime } from "./command-queue.ts";
import { headCodePoints } from "./python-io.ts";
import { nativeToolName } from "./tool-equivalents.ts";
import { isPyDict, parsePythonJson, pyFloat, pyTruthy } from "./python-value.ts";
import type { PyDict, PyValue } from "./python-value.ts";
import { digest, shorten } from "./supervisor-mailbox.ts";
import { msg } from "./supervisor-config.ts";
import type { SupervisorDeps } from "./supervisor-config.ts";

const WRITES_TOOLS: readonly string[] = ["Edit", "Write", "MultiEdit", "NotebookEdit"];
const OUTSIDE_PROJECT = pythonRegex("(?:^|/)(?:work|\\.claude|sessions|node_modules|__pycache__|\\.git)(?:/|$)|/tmp/[^/]+$");
const WRITE_BASH = pythonRegex(
  "(?:^|[;&|(]\\s*|\\bsudo\\s+)(?:git\\s+(?:commit|apply|am|merge|rebase|checkout|restore|stash|cherry-pick|revert|reset|add)\\b"
  + "|sed\\s+-i|patch\\b|mv\\b|cp\\b|tee\\b|install\\b|rm\\b|touch\\b|mkdir\\b|npm\\s+(?:install|i)\\b|pip3?\\s+install)"
  + "|(?<![0-9&])>>?\\s*(?!/dev/null|&)[^\\s&|;)]",
);
const SECURITY = pythonRegex(
  "\\b(?:ufw|iptables|ip6tables|nft|nftables|firewall-cmd|apparmor_parser|aa-(?:enforce|complain|status|logprof|genprof)|setfacl|getfacl"
  + "|fail2ban(?:-client)?|setcap|getcap|seccomp|bwrap|chattr|visudo|ss\\s+-[a-z]*[lt][a-z]*|netstat|lsof\\s+-i)\\b"
  + "|\\b(?:chmod|chown)\\b|izolacj\\w+\\s+port|zapor\\w+|\\bhardening\\b",
);
const ERROR_TEXT = pythonRegex("(?:Traceback|Error|ERROR|FAILED|failed|Exception|fatal:|error:|nie powiodł|odmowa|Permission denied|No such file)");
const WORDS = pythonRegex("[a-ząćęłńóśźż0-9_/.\\-]{4,}", { ignoreCase: true, global: true });
const GIT_COMMIT = pythonRegex("\\bgit\\s+(?:-\\S+\\s+\\S+\\s+)*commit\\b");
const PATHS = pythonRegex("(?:/[\\w.\\-]+)+", { global: true });
const DIGITS = pythonRegex("\\d+", { global: true });
const SIMILARITY_THRESHOLD = 0.8;

/**
 * Czy narzędzie zmienia pliki projektu; notatki sesji, konfiguracja klienta, zależności i pliki
 * luzem w katalogu tymczasowym nie są zmianą.
 */
function writeEvent(name: string, input: PyDict): boolean {
  const tool = nativeToolName(name);
  if (WRITES_TOOLS.includes(tool)) {
    const first = [input["file_path"], input["notebook_path"], input["path"]].find((value) => pyTruthy(value));
    const path = pyStr(first ?? "");
    return path !== "" && !OUTSIDE_PROJECT.exec(path);
  }
  if (tool === "Bash" || tool === "PowerShell") {
    const command = pyStr(pyTruthy(input["command"]) ? input["command"] : "");
    if (GIT_COMMIT.exec(command)) return true;
    return Boolean(WRITE_BASH.exec(command)) && !OUTSIDE_PROJECT.exec(headCodePoints(command.split("\n")[0] as string, 300));
  }
  return false;
}

/**
 * Znormalizowane polecenia testów w poleceniu powłoki; błąd klasyfikacji nie może zatrzymać
 * hooka.
 */
function testsWithCommands(deps: SupervisorDeps, command: string, cwd: string): string[] {
  try {
    return deps.testsInCommand(command, cwd || "").map(([directory, text]) => `${directory}|${text}`);
  } catch {
    return [];
  }
}

/**
 * Słowa zlecenia agenta, co najmniej czteroznakowe, bez znaków przestankowych na brzegach,
 * posortowane i bez powtórzeń.
 */
function wordsOrders(input: PyDict): string[] {
  const text = ["description", "prompt", "subagent_type"].map((key) => pyStr(pyTruthy(input[key]) ? input[key] : "")).join(" ");
  const words = new Set<string>();
  for (const match of text.matchAll(WORDS)) {
    const word = pythonStripChars(match[0].toLowerCase(), ".,:;-");
    if (Array.from(pythonStripChars(match[0], ".,:;-")).length >= 4) words.add(word);
  }
  return [...words].sort(compareText);
}

/** Podobieństwo Jaccarda dwóch zbiorów słów. */
function similarity(left: readonly string[], right: readonly string[]): number {
  if (left.length === 0 || right.length === 0) return 0;
  const a = new Set(left);
  const b = new Set(right);
  const common = [...a].filter((word) => b.has(word)).length;
  return common / new Set([...a, ...b]).size;
}

/** Stabilna sygnatura błędu: pierwszy wiersz z oznaką błędu, bez liczb i ścieżek. */
function errorWithText(text: string): string {
  for (const line of pythonSplitLines(pyStr(text))) {
    if (!ERROR_TEXT.exec(line)) continue;
    const simplified = line.toLowerCase().replace(PATHS, "/…");
    return digest(headCodePoints(simplified.replace(DIGITS, "#"), 160));
  }
  return "";
}

/**
 * Cechy jednego wywołania narzędzia: zmiana, odcisk polecenia, testy, polecenie bezpieczeństwa,
 * zlecenie agenta.
 */
function classify(deps: SupervisorDeps, name: string, input: PyDict, cwd: string): PyDict {
  const features: PyDict = { narz: name };
  const tool = nativeToolName(name);
  if (writeEvent(tool, input)) features["zmiana"] = true;
  if (tool === "Bash" || tool === "PowerShell") {
    const command = pyStr(pyTruthy(input["command"]) ? input["command"] : "");
    features["pol"] = digest(pythonSplit(command).join(" "));
    const tests = testsWithCommands(deps, command, cwd);
    if (tests.length > 0) features["test"] = digest(tests.join("\n"));
    if (SECURITY.exec(command)) features["bezp"] = true;
  } else if (tool === "Agent" || tool === "Task") {
    features["agent"] = wordsOrders(input).slice(0, 80);
  }
  return features;
}

/**
 * Transkrypt agenta głównego i transkrypty jego podagentów, zapisane obok niego w katalogu
 * `subagents`.
 */
function transcriptsFiles(main: string): [string, string][] {
  if (!main) return [];
  const result: [string, string][] = [[main, "główny"]];
  const directory = joinPath(joinPath(dirName(main), splitExtension(baseName(main))[0]), "subagents");
  for (const file of globPattern(joinPath(directory, "agent-*.jsonl")).sort(compareText)) {
    result.push([file, "agent " + headCodePoints(baseName(file).slice("agent-".length, -".jsonl".length), 8)]);
  }
  return result;
}

/**
 * Sprowadza treść wyniku narzędzia do tekstu, scalając bloki tekstowe.
 *
 * @param content Treść wyniku: łańcuch znaków, lista bloków albo wartość pusta.
 * @returns Tekstowa reprezentacja treści wyniku.
 */
function resultText(content: PyValue | undefined): string {
  if (typeof content === "string") return content;
  if (Array.isArray(content)) return content.map((block) => (isPyDict(block) ? pyStr(pyTruthy(block["text"]) ? block["text"] : "") : "")).join(" ");
  return "";
}

/**
 * Wyznacza czas wpisu transkryptu w sekundach.
 *
 * @param deps Zależności nadzorcy dostarczające zegar.
 * @param entry Wpis transkryptu.
 * @returns Czas wpisu w sekundach; czas bieżący, gdy wpis nie zawiera poprawnego znacznika czasu.
 */
function entryTime(deps: SupervisorDeps, entry: PyDict): number {
  const parsed = elapsedTime(pyStr(pyTruthy(entry["timestamp"]) ? entry["timestamp"] : ""));
  return parsed ? parsed : deps.clock.now() / 1000;
}

/**
 * Formatuje czas w postaci znacznika zegarowego z godziną, minutą i sekundą.
 *
 * @param seconds Czas wyrażony w sekundach.
 * @returns Znacznik zegarowy w formacie godzina–minuta–sekunda.
 */
function clockStamp(seconds: number): string {
  const date = new Date(seconds * 1000);
  const pad = (value: number): string => String(value).padStart(2, "0");
  return `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}

/**
 * Odczytuje zadany zakres bajtów z pliku, począwszy od wskazanego przesunięcia.
 *
 * @param path Ścieżka pliku.
 * @param from Przesunięcie początku odczytu w bajtach.
 * @param length Liczba bajtów do odczytania.
 * @returns Bufor odczytanych bajtów; może być krótszy, gdy plik kończy się wcześniej.
 */
function readFrom(path: string, from: number, length: number): Buffer {
  const descriptor = openSync(path, "r");
  try {
    const buffer = Buffer.alloc(length);
    let read = 0;
    while (read < length) {
      const count = readSync(descriptor, buffer, read, length - read, from + read);
      if (count === 0) break;
      read += count;
    }
    return buffer.subarray(0, read);
  } finally {
    closeSync(descriptor);
  }
}

/** Nowy offset, zdarzenia i wiersze skrótu z kompletnych wierszy pliku od bajtu `from`. */
function reviewFile(deps: SupervisorDeps, path: string, label: string, from: number, cwd: string): [number, PyDict[], string[]] {
  let size: number;
  try {
    size = statSync(path).size;
  } catch {
    return [from, [], []];
  }
  if (size < from) from = 0;
  if (size === from) return [from, [], []];
  const data = readFrom(path, from, size - from);
  const end = data.lastIndexOf(0x0a) + 1;
  const events: PyDict[] = [];
  const summary: string[] = [];
  for (const raw of splitBytes(data.subarray(0, end))) {
    if (asciiStrip(raw).length === 0) continue;
    let entry: PyValue;
    try {
      entry = parsePythonJson(new TextDecoder("utf-8", { fatal: true }).decode(raw));
    } catch (failure) {
      if (failure instanceof TypeError || isValueErrorKind(failure)) continue;
      throw failure;
    }
    const record = requireEntry(entry);
    const kind = record["type"];
    const seconds = entryTime(deps, record);
    const stamp = clockStamp(seconds);
    const message = isPyDict(record["message"]) ? record["message"] : {};
    const content = message["content"];
    if (kind === "user" && typeof content === "string" && !pyTruthy(record["isMeta"])) {
      summary.push(`${stamp} [${label}] DANACO OFFICIAL/POLECENIE: ${shorten(content, 500)}`);
      continue;
    }
    if (!Array.isArray(content)) continue;
    for (const block of content) {
      if (!isPyDict(block)) continue;
      const type = block["type"];
      if (kind === "assistant" && type === "text" && pythonStrip(pyStr(pyTruthy(block["text"]) ? block["text"] : "")) !== "") {
        summary.push(`${stamp} [${label}] AGENT: ${shorten(block["text"], 450)}`);
      } else if (kind === "assistant" && type === "tool_use") {
        const input = isPyDict(block["input"]) ? block["input"] : {};
        const name = pyStr(pyTruthy(block["name"]) ? block["name"] : "");
        const features = classify(deps, name, input, cwd);
        features["t"] = pyFloat(seconds);
        features["kto"] = label;
        features["id"] = pyStr(pyTruthy(block["id"]) ? block["id"] : "");
        events.push(features);
        const main = [input["command"], input["file_path"], input["description"], input["pattern"], input["prompt"]].find((value) => pyTruthy(value)) ?? "";
        summary.push(`${stamp} [${label}] ${name}: ${shorten(main, 260)}`);
      } else if (kind === "user" && type === "tool_result") {
        const result = resultText(block["content"]);
        if (pyTruthy(block["is_error"])) {
          const signature = errorWithText(result) || digest(headCodePoints(result, 160).replace(DIGITS, "#"));
          events.push({ narz: "wynik", t: pyFloat(seconds), kto: label, blad: signature, id: pyStr(pyTruthy(block["tool_use_id"]) ? block["tool_use_id"] : ""), wynik_bledny: true });
          summary.push(msg(deps, "work_mode.supervisor.summary_error", { marker: stamp, label, text: shorten(result, 200) }));
        }
      }
    }
  }
  return [from + end, events, summary];
}

/**
 * Zwraca wartość jako słownik wpisu, wymagając, by wartość była słownikiem.
 *
 * @param value Wartość poddawana sprawdzeniu.
 * @returns Wartość jako słownik.
 * @throws PythonAttributeError, gdy wartość nie jest słownikiem.
 */
function requireEntry(value: PyValue): PyDict {
  if (isPyDict(value)) return value;
  throw new PythonAttributeError(`'${pyTypeName(value)}' object has no attribute 'get'`);
}

/**
 * Dzieli bufor bajtów na wiersze według znaku nowego wiersza.
 *
 * @param data Bufor bajtów.
 * @returns Tablica buforów odpowiadających kolejnym wierszom.
 */
function splitBytes(data: Buffer): Buffer[] {
  const rows: Buffer[] = [];
  let start = 0;
  for (let index = 0; index <= data.length; index++) {
    if (index === data.length || data[index] === 0x0a) {
      rows.push(data.subarray(start, index));
      start = index + 1;
    }
  }
  return rows;
}

/**
 * Usuwa z początku i końca bufora bajty białych znaków ASCII.
 *
 * @param raw Bufor bajtów.
 * @returns Bufor bez początkowych i końcowych białych znaków.
 */
function asciiStrip(raw: Buffer): Buffer {
  let start = 0;
  let end = raw.length;
  const blank = (byte: number): boolean => byte === 0x20 || (byte >= 0x09 && byte <= 0x0d);
  while (start < end && blank(raw[start] as number)) start++;
  while (end > start && blank(raw[end - 1] as number)) end--;
  return raw.subarray(start, end);
}

export {
  WRITES_TOOLS, OUTSIDE_PROJECT, WRITE_BASH, SECURITY, ERROR_TEXT, SIMILARITY_THRESHOLD, writeEvent, testsWithCommands, wordsOrders, similarity,
  errorWithText, classify, transcriptsFiles, resultText, entryTime, reviewFile,
};

// Copyright (c) 2026 Danaco Holding Group Sp. z o.o. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe; wykorzystanie i redystrybucja wyłącznie na podstawie odrębnej licencji.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
