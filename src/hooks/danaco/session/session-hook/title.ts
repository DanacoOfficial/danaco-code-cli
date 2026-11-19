// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Tytuł sesji w postaci „hasło › zakres · nazwa katalogu”. Temat stoi na początku, bo listy sesji
// obcinają koniec tytułu. Hasło nadaje agent sesji głównej, a hook przypomina o nim i pilnuje,
// żeby tytułu zmienionego ręcznie przez Danaco Official nie nadpisać. Fork dziedziczy hasło z
// korzenia drzewa sesji i dodaje własny zakres.

import { openSync, readSync, closeSync } from "node:fs";
import { basename, join } from "node:path";
import { PYTHON_SPACE_CLASS, pythonRightStrip, pythonStrip } from "../../python-format.ts";
import { SESSION_PATTERN, cleanText, log, msg, readJson, teraz } from "./context.ts";
import type { SessionContext } from "./context.ts";
import { allSessions, findDirectory } from "./layout.ts";
import { transcriptTitle } from "./transcript.ts";

type Session = Record<string, unknown>;

const TITLE_SEPARATOR = " · ";
const SCOPE_SEPARATOR = " › ";
const TOPIC_LIMITS = { root: [3, 14, 24], scope: [3, 14, 20] } as const;
const VISIBLE_TITLE_MAX = 46;
const AUTOMATIC_TITLE_HISTORY_LIMIT = 5;
const TOPIC_QUOTES = "\"„”“‟«»";
const TOPIC_SENTENCE_END = ".:;,?!";
const UNTITLED_REMINDER_LIMIT = 6;
const TITLE_START_SOURCES = [undefined, null, "startup", "resume", "fork", "compact"];
const FORK_SCAN_BYTES = 262144;
const SERVICE_PROMPT_PREFIXES = ["<task-notification", "<system-reminder", "[DANACO_", "[DANACO_CODE_CLI_", "<command-name>"];
const LEADING_SPACE = new RegExp("^[" + PYTHON_SPACE_CLASS + "]+", "u");

// Odpowiednik str.isdigit Pythona: obok cyfr dziesiętnych obejmuje cyfry w indeksach i w kółkach.
const DIGITS =
  /^[\p{Nd}²³¹⁰⁴-⁹₀-₉①-⑨⑴-⑼⒈-⒐⓪⓵-⓽⓿❶-❾➀-➈➊-➒፩-፱᧚\u{10A40}-\u{10A43}\u{1F100}-\u{1F10A}]+$/u;

function length(text: string): number {
  return Array.from(text).length;
}

function isBackground(ctx: SessionContext): boolean {
  return ctx.deps.subagent === true || ctx.deps.role === "background";
}

function textField(session: Session, key: string): string {
  const value = session[key];
  return typeof value === "string" ? value : "";
}

function counter(session: Session, key: string): number {
  const value = session[key];
  return typeof value === "number" && Number.isInteger(value) && value > 0 ? value : 0;
}

/**
 * Sprawdza hasło jak polecenie tytułu: zwraca hasło po normalizacji spacji i klucz komunikatu
 * błędu albo `null`.
 */
function validateTopic(raw: string, scope = false): [string, string | null] {
  const [maxWords, maxWord, maxTotal] = TOPIC_LIMITS[scope ? "scope" : "root"];
  let topic = pythonStrip(raw);
  if (!topic) return ["", "session_hook.title_error_empty"];
  if (/[\p{C}\p{Zl}\p{Zp}]/u.test(topic)) return [topic, "session_hook.title_error_control"];
  if (Array.from(topic).some((character) => TOPIC_QUOTES.includes(character))) return [topic, "session_hook.title_error_quotes"];
  const words = topic.split(" ").filter((word) => word !== "");
  topic = words.join(" ");
  if (Array.from(topic).some((character) => character !== " " && /\p{Zs}/u.test(character))) return [topic, "session_hook.title_error_control"];
  if (SESSION_PATTERN.test(topic) || /^[0-9]{4}-[0-9]{2}-[0-9]{2}-[0-9a-f]{8}$/.test(topic) || /^[0-9a-f]{8}$/.test(topic) || DIGITS.test(topic))
    return [topic, "session_hook.title_error_identifier"];
  if (words.length > maxWords || length(topic) > maxTotal || words.some((word) => length(word) > maxWord))
    return [topic, scope ? "session_hook.title_error_scope_length" : "session_hook.title_error_length"];
  for (const word of words) {
    const last = Array.from(word).pop() ?? "";
    if ((TOPIC_SENTENCE_END.includes(last) && !/^[A-Za-z]:$/.test(word)) || word.includes(";") || word.includes(","))
      return [topic, "session_hook.title_error_sentence"];
  }
  return [topic, null];
}

// Nieprawidłowe hasło w session.json liczy się jak brak, żeby nie trafiło do tytułu ani do tekstu
// dla agenta.
function storedTopic(session: Session, scope = false): string {
  const value = textField(session, "topic_title");
  if (!value) return "";
  const [topic, error] = validateTopic(value, scope);
  return error ? "" : topic;
}

function isFork(session: Session): boolean {
  return Boolean(textField(session, "rodzic") && textField(session, "parent_source"));
}

/**
 * Przechodzi po rodzicach do najwyższego osiągalnego przodka; pętla albo brak przodka kończą
 * przechodzenie.
 */
function sessionRoot(ctx: SessionContext, sid: string, session: Session): [string, Session] {
  const seen = new Set([sid]);
  let rootId = sid;
  let current = session;
  for (let step = 0; step < 32; step++) {
    const parent = current === session || isFork(current) ? textField(current, "rodzic") : "";
    if (!parent || !SESSION_PATTERN.test(parent) || seen.has(parent)) break;
    const directory = findDirectory(ctx, parent);
    if (!directory) break;
    seen.add(parent);
    rootId = parent;
    current = readJson(join(directory, "session.json"));
  }
  return [rootId, current];
}

function forkContext(ctx: SessionContext, sid: string, session: Session): [boolean, string] {
  if (!isFork(session)) return [false, ""];
  const [rootId, root] = sessionRoot(ctx, sid, session);
  session["root"] = rootId;
  return [true, rootId !== sid ? storedTopic(root) : ""];
}

function visibleTitle(own: string, rootTopic: string, fork: boolean): string {
  if (!fork) return own;
  if (rootTopic && own) {
    const joined = `${rootTopic}${SCOPE_SEPARATOR}${own}`;
    if (length(joined) > VISIBLE_TITLE_MAX) {
      const room = VISIBLE_TITLE_MAX - length(rootTopic) - length(SCOPE_SEPARATOR);
      return room > 1 ? `${rootTopic}${SCOPE_SEPARATOR}${pythonRightStrip(Array.from(own).slice(0, room - 1).join(""))}…` : rootTopic;
    }
    return joined;
  }
  return rootTopic || own;
}

function targetTitle(directory: string, session: Session, rootTopic = ""): string {
  const base = basename(directory);
  const visible = visibleTitle(storedTopic(session, isFork(session)), rootTopic, isFork(session));
  return visible ? `${visible}${TITLE_SEPARATOR}${base}` : base;
}

function automaticTitles(directory: string, session: Session): Set<string> {
  const base = basename(directory);
  const titles = new Set(["", base, textField(session, "title_assigned")]);
  const history = session["title_assigned_history"];
  if (Array.isArray(history)) for (const item of history) if (typeof item === "string") titles.add(item);
  const topics = session["title_topic_history"];
  const names: unknown[] = Array.isArray(topics)
    ? topics.filter((entry) => typeof entry === "object" && entry !== null && !Array.isArray(entry)).map((entry) => (entry as Session)["topic"])
    : [];
  names.push(session["topic_title"]);
  for (const name of names) if (typeof name === "string" && name) titles.add(`${name}${TITLE_SEPARATOR}${base}`);
  return titles;
}

function isManualTitle(current: string, sid: string, directory: string, session: Session): boolean {
  return current !== sid && !automaticTitles(directory, session).has(current);
}

/**
 * Zwraca tytuł do nadania albo `null`. Tytuł ręczny zostaje; po kompaktowaniu tytuł wraca zawsze,
 * bo inaczej zniknąłby razem ze streszczeniem rozmowy.
 */
function titleToAssign(
  ctx: SessionContext,
  event: string,
  data: Session,
  directory: string,
  sid: string,
  session: Session,
  current: string,
  rootTopic: string,
): string | null {
  if ((event !== "SessionStart" && event !== "UserPromptSubmit") || isBackground(ctx)) return null;
  const source = data["source"];
  if (event === "SessionStart" && !TITLE_START_SOURCES.includes(source as string)) return null;
  const title = targetTitle(directory, session, rootTopic);
  if (current !== title && isManualTitle(current, sid, directory, session)) return null;
  return current !== title || (event === "SessionStart" && source === "compact") ? title : null;
}

function transcriptForkParent(source: string): string {
  let descriptor: number;
  try {
    descriptor = openSync(source, "r");
  } catch {
    return "";
  }
  try {
    const buffer = Buffer.alloc(FORK_SCAN_BYTES);
    const read = readSync(descriptor, buffer, 0, FORK_SCAN_BYTES, 0);
    const text = buffer.subarray(0, read).toString("latin1");
    const match = /"(?:forkedFrom|parentSessionId)":\s*(?:\{[^{}]{0,300}?"sessionId":\s*)?"([0-9a-f-]{36})"/.exec(text);
    return match ? (match[1] ?? "") : "";
  } catch {
    return "";
  } finally {
    closeSync(descriptor);
  }
}

function predecessorSession(ctx: SessionContext, sid: string, client: number): string {
  if (!client) return "";
  for (const data of allSessions(ctx)) {
    const id = data["session_id"];
    if (id !== undefined && id !== null && id !== "" && id !== sid && data["client_pid"] === client && !String(data["katalog"] ?? "").includes("/subagents/"))
      return String(id);
  }
  return "";
}

function createsLoop(ctx: SessionContext, sid: string, parent: string): boolean {
  if (parent === sid) return true;
  const seen = new Set([parent]);
  let current = parent;
  for (let step = 0; step < 32; step++) {
    const directory = findDirectory(ctx, current);
    const following = directory ? textField(readJson(join(directory, "session.json")), "rodzic") : "";
    if (!following || seen.has(following)) return false;
    if (following === sid) return true;
    seen.add(following);
    current = following;
  }
  return true;
}

/**
 * Wykrywa rodzica raz na sesję: z dziennika, z polecenia uruchomienia forka albo z poprzedniej
 * sesji tego samego procesu.
 */
function linkParent(ctx: SessionContext, event: string, data: Session, sid: string, source: string, session: Session): void {
  if (event === "SessionStart") session["client_pid"] = ctx.deps.clientPid ?? 0;
  if (session["parent_checked"]) return;
  session["parent_checked"] = true;
  if (isFork(session)) return;
  const origin = data["source"];
  const candidates: [string, () => string][] = [
    ["transcript", () => transcriptForkParent(source)],
    ["command_line", () => (origin !== "clear" && origin !== "compact" && origin !== "startup" ? ctx.deps.forkFlagParent ?? "" : "")],
    ["process", () => (origin === "fork" ? predecessorSession(ctx, sid, counter(session, "client_pid")) : "")],
  ];
  let how = "";
  let parent = "";
  for (const [name, find] of candidates) {
    how = name;
    parent = find();
    if (parent) break;
  }
  if (parent && parent !== sid && findDirectory(ctx, parent) && !createsLoop(ctx, sid, parent)) {
    session["rodzic"] = parent;
    session["parent_source"] = how;
    session["root"] = sessionRoot(ctx, sid, session)[0];
  }
}

function semanticTitle(ctx: SessionContext, sid: string, session: Session): string {
  const [fork, rootTopic] = forkContext(ctx, sid, session);
  return visibleTitle(storedTopic(session, fork), rootTopic, fork);
}

function startupTopic(value: string, fork: boolean): string | null {
  const parts = value.split(SCOPE_SEPARATOR).map((part) => pythonStrip(part));
  const marker = pythonStrip(SCOPE_SEPARATOR);
  if (parts.length > 2 || !parts.every((part) => part) || value.split(marker).length - 1 !== parts.length - 1) return null;
  const [main, mainError] = validateTopic(parts[0] ?? "");
  if (mainError) return null;
  if (parts.length === 2) {
    const [scope, scopeError] = validateTopic(parts[1] ?? "", true);
    if (scopeError) return null;
    return fork ? scope : main;
  }
  return fork ? null : main;
}

function applyStartupTitle(ctx: SessionContext, directory: string, sid: string, session: Session, fork: boolean, current: string): void {
  const value = pythonStrip(cleanText(ctx.deps.startupTitle ?? "") as string);
  if (!value || session["title_startup_checked"]) return;
  session["title_startup_checked"] = true;
  session["title_startup_value"] = value;
  if (storedTopic(session, fork) || (current && isManualTitle(current, sid, directory, session))) return;
  const topic = startupTopic(value, fork);
  if (topic === null) {
    log(ctx, msg(ctx, "session_hook.log_title_input", { directory, value }));
    return;
  }
  session["topic_title"] = topic;
  session["topic_title_time"] = teraz(ctx);
}

function isOfficialPrompt(data: Session): boolean {
  const prompt = data["prompt"];
  if (typeof prompt !== "string") return true;
  const text = prompt.replace(LEADING_SPACE, "");
  return Boolean(text) && !SERVICE_PROMPT_PREFIXES.some((prefix) => text.startsWith(prefix));
}

/**
 * Obsługuje tytuł w jednym zdarzeniu i zwraca tytuł do nadania oraz tekst dla agenta.
 * Kompaktowanie i polecenie użytkownika niosą najwyżej jedno przypomnienie: przegląd po
 * kompaktowaniu, prośbę o hasło albo nic.
 */
function handleTitle(ctx: SessionContext, event: string, data: Session, directory: string, sid: string, source: string, session: Session): [string | null, string] {
  if (isBackground(ctx)) return [null, ""];
  if (event === "PreCompact") {
    session["compactions"] = counter(session, "compactions") + 1;
    session["title_review_pending"] = true;
    session["title_review_retry"] = false;
    return [null, ""];
  }
  const origin = data["source"];
  if (event === "SessionStart" && !TITLE_START_SOURCES.includes(origin as string)) {
    if (!("parent_checked" in session)) session["parent_checked"] = true;
    return [null, ""];
  }
  if (event !== "SessionStart" && event !== "UserPromptSubmit") return [null, ""];
  linkParent(ctx, event, data, sid, source, session);
  const [fork, rootTopic] = forkContext(ctx, sid, session);
  const current = transcriptTitle(source);
  applyStartupTitle(ctx, directory, sid, session, fork, current);
  const manual = current !== targetTitle(directory, session, rootTopic) && isManualTitle(current, sid, directory, session);
  const title = titleToAssign(ctx, event, data, directory, sid, session, current, rootTopic);
  if (title) {
    const stored = session["title_assigned_history"];
    const history = Array.isArray(stored) ? stored.filter((item): item is string => typeof item === "string") : [];
    const previous = textField(session, "title_assigned");
    if (previous && previous !== title) history.push(previous);
    session["title_assigned_history"] = history.slice(-AUTOMATIC_TITLE_HISTORY_LIMIT);
    session["title_assigned"] = title;
    delete session["title_pending"];
  } else if (current === targetTitle(directory, session, rootTopic)) delete session["title_pending"];
  const visible = title || (current && current !== sid ? current : "");
  if (visible) session["nazwa"] = cleanText(visible);
  const official = event === "UserPromptSubmit" && isOfficialPrompt(data);
  const commands = official ? counter(session, "user_commands") + 1 : 0;
  if (commands) session["user_commands"] = commands;
  if (manual) return [title, ""];
  const own = storedTopic(session, fork);
  const root = rootTopic || msg(ctx, "session_hook.title_root_none");
  let review: string;
  if (fork)
    review = own
      ? msg(ctx, "session_hook.title_review_scope_titled", { scope: own, root })
      : msg(ctx, "session_hook.title_review_scope_untitled", { root });
  else review = own ? msg(ctx, "session_hook.title_review_titled", { topic: own }) : msg(ctx, "session_hook.title_review_untitled");
  if (event === "SessionStart") {
    if (origin === "compact" && session["title_review_pending"]) {
      session["title_review_pending"] = false;
      session["title_review_retry"] = true;
      return [title, review];
    }
    return [title, ""];
  }
  if (session["title_review_pending"] || session["title_review_retry"]) {
    session["title_review_pending"] = false;
    session["title_review_retry"] = false;
    return [title, review];
  }
  if (!own && official && counter(session, "title_reminders") < UNTITLED_REMINDER_LIMIT) {
    session["title_reminders"] = counter(session, "title_reminders") + 1;
    return [title, fork ? msg(ctx, "session_hook.title_reminder_fork", { root }) : msg(ctx, "session_hook.title_reminder_first")];
  }
  return [title, ""];
}

export { handleTitle, isBackground, semanticTitle, validateTopic };
