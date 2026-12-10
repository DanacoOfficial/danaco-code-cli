// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/tools/conversation/messaging.ts
// Responsibility:   Komunikacja modelu z użytkownikiem: SendUserMessage, SendUserFile, SendFile, PushNotification, ReadNotifications, FetchInboxMessage oraz skrzynka odbiorcza sesji zasilana przez host.
// Dependencies:     moduły common, tool; biblioteka standardowa (node:fs, node:path).
// Author:           Danaco Official
// Version:          1.1.0
// License:          see the LICENSE file or https://www.danaco-group.pl

import { appendFileSync, copyFileSync, existsSync, mkdirSync, statSync } from "node:fs";
import { basename, isAbsolute, join, resolve } from "node:path";
import { ToolError } from "../tool.ts";
import type { ToolContext, ToolDefinition } from "../tool.ts";
import { CONVERSATION_AREA, appendRecord, areaDir, conversationResult, enumField, listField, nextId, readRecords, readState, textField, writeState } from "./common.ts";
import type { ConversationPorts, InboxEntry, OutgoingMessage, PushRequest } from "./common.ts";

const SEND_USER_MESSAGE = "SendUserMessage";
const SEND_USER_FILE = "SendUserFile";
const SEND_FILE = "SendFile";
const PUSH_NOTIFICATION = "PushNotification";
const READ_NOTIFICATIONS = "ReadNotifications";
const FETCH_INBOX_MESSAGE = "FetchInboxMessage";

/** Największy rozmiar pliku wysyłanego jednym wywołaniem. */
const MAX_FILE_BYTES = 50 * 1024 * 1024;
const MAX_ATTACHMENTS = 10;
const INBOX_FILE = "inbox.jsonl";
const INBOX_READ_FILE = "inbox-read.json";
const PRIORITIES = ["low", "normal", "high"] as const;

/**
 * Dopisuje wpis do skrzynki odbiorczej sesji; wywołuje go host (wiadomość użytkownika z innego urządzenia,
 * powiadomienie wyzwalacza zdalnego, harmonogramu albo agenta). Zwraca nadany identyfikator.
 */
function postInbox(sessionDir: string, entry: Omit<InboxEntry, "id" | "at"> & { at?: number }): string {
  const dir = join(sessionDir, CONVERSATION_AREA);
  mkdirSync(dir, { recursive: true });
  const id = (entry.kind === "message" ? "msg-" : "ntf-") + String(Date.now().toString(36)) + "-" + Math.random().toString(36).slice(2, 8);
  const record: InboxEntry = { id, kind: entry.kind, from: entry.from, title: entry.title, text: entry.text, files: entry.files, at: entry.at ?? Date.now() };
  appendFileSync(join(dir, INBOX_FILE), JSON.stringify(record) + "\n");
  return id;
}

/** Plik do wysłania: ścieżka względem katalogu roboczego, istniejący zwykły plik w limicie rozmiaru. */
function checkedFile(context: ToolContext, raw: string): { path: string; size: number } {
  const path = isAbsolute(raw) ? raw : resolve(context.cwd, raw);
  if (!existsSync(path)) throw new ToolError("not_found", "File not found: " + path + ".");
  const stat = statSync(path);
  if (!stat.isFile()) throw new ToolError("invalid_argument", "Not a regular file: " + path + ".");
  if (stat.size > MAX_FILE_BYTES) throw new ToolError("too_large", "File exceeds " + String(MAX_FILE_BYTES) + " bytes: " + path + ".", "Compress the file or send a smaller excerpt.");
  return { path, size: stat.size };
}

/** Kopiuje pliki do skrzynki nadawczej sesji, aby treść wysłana nie zmieniła się po wywołaniu. */
function stageFiles(context: ToolContext, id: string, paths: readonly string[]): string[] {
  const dir = join(areaDir(context), "outbox", id);
  mkdirSync(dir, { recursive: true });
  return paths.map((raw) => {
    const file = checkedFile(context, raw);
    const target = join(dir, basename(file.path));
    copyFileSync(file.path, target);
    return target;
  });
}

/** Zapisuje wiadomość w skrzynce nadawczej i doręcza ją portem hosta, gdy jest dostępny. */
async function send(ports: ConversationPorts, context: ToolContext, message: OutgoingMessage): Promise<boolean> {
  appendRecord(context, "outbox.jsonl", message);
  if (ports.deliver === undefined) return false;
  await ports.deliver(message, context);
  return true;
}

function deliveryNote(delivered: boolean): string {
  return delivered ? "doręczono" : "zapisano w skrzynce nadawczej sesji; host nie doręcza wiadomości";
}

/** Zbiór identyfikatorów przeczytanych wpisów skrzynki odbiorczej. */
function readIds(context: ToolContext): Set<string> {
  return new Set(readState<string[]>(context, INBOX_READ_FILE, []));
}

function markRead(context: ToolContext, ids: readonly string[]): void {
  if (ids.length === 0) return;
  const known = readIds(context);
  for (const id of ids) known.add(id);
  writeState(context, INBOX_READ_FILE, [...known]);
}

function createSendUserMessageTool(ports: ConversationPorts): ToolDefinition {
  return {
    name: SEND_USER_MESSAGE,
    title: "Wiadomość do użytkownika",
    description:
      "Wysyła użytkownikowi wiadomość poza bieżącą odpowiedzią, także na inne urządzenie (telefon, aplikacja), z opcjonalnymi załącznikami.\n\n" +
      "# Instrukcje\n" +
      "- message to treść w Markdown; attachments to ścieżki plików (do " + String(MAX_ATTACHMENTS) + ", każdy do 50 MiB).\n" +
      "- proactive równe true oznacza wiadomość z inicjatywy modelu (np. wynik pracy w tle); false to odpowiedź na prośbę.\n" +
      "- Wynik podaje, czy host doręczył wiadomość; bez obsługi doręczeń wiadomość zostaje w skrzynce nadawczej sesji.\n\n" +
      "NIE należy używać do zwykłej odpowiedzi w bieżącej turze.\n\n" +
      "Przykład: message „Testy przeszły, PR #26 gotowy.”, proactive true.",
    inputSchema: {
      type: "object",
      properties: {
        message: { type: "string", description: "Treść wiadomości w Markdown (do 20000 znaków)." },
        attachments: { type: "array", items: { type: "string" }, description: "Ścieżki plików załączników. Domyślnie brak." },
        proactive: { type: "boolean", description: "Wiadomość z inicjatywy modelu. Domyślnie false." },
      },
      required: ["message"],
      additionalProperties: false,
    },
    sideEffects: "write",
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
    async run(input, context) {
      const text = textField(input, "message", { required: true, max: 20000 });
      const attachments = listField(input, "attachments", { max: MAX_ATTACHMENTS });
      const id = nextId(context, "out");
      const files = stageFiles(context, id, attachments);
      const message: OutgoingMessage = { id, kind: "message", recipient: "user", text, files, proactive: input["proactive"] === true, at: context.clock.now() };
      const delivered = await send(ports, context, message);
      return conversationResult(SEND_USER_MESSAGE, [{ key: "wiadomość", value: id }, { key: "załączniki", value: String(files.length) }, { key: "stan", value: deliveryNote(delivered) }], "Wiadomość " + id + ": " + deliveryNote(delivered) + ".", { ...message, delivered }, text);
    },
  };
}

function fileTool(ports: ConversationPorts, name: string, toUser: boolean): ToolDefinition {
  const recipientProperty = toUser ? {} : { recipient: { type: "string" as const, description: "Odbiorca: user, agent:<numer> albo project:<nazwa>." } };
  return {
    name,
    title: toUser ? "Plik do użytkownika" : "Plik do odbiorcy",
    description:
      (toUser ? "Wysyła użytkownikowi plik (raport, obraz, archiwum) z opisem." : "Wysyła plik wskazanemu odbiorcy: użytkownikowi, agentowi w tle albo projektowi.") +
      "\n\n# Instrukcje\n" +
      "- path to ścieżka pliku (bezwzględna albo względem katalogu roboczego), najwyżej 50 MiB; wysyłana jest kopia z chwili wywołania.\n" +
      (toUser ? "" : "- recipient: user, agent:<numer> albo project:<nazwa>.\n") +
      "- caption to opis pliku dla odbiorcy.\n\n" +
      "NIE należy wysyłać plików z poświadczeniami ani danymi poufnymi bez polecenia użytkownika.\n\n" +
      "Przykład: path „/srv/app/raport.pdf”, caption „Raport testów”" + (toUser ? "." : ", recipient „user”."),
    inputSchema: {
      type: "object",
      properties: {
        path: { type: "string", description: "Ścieżka pliku." },
        caption: { type: "string", description: "Opis pliku (do 2000 znaków). Domyślnie brak." },
        ...recipientProperty,
      },
      required: toUser ? ["path"] : ["path", "recipient"],
      additionalProperties: false,
    },
    sideEffects: "write",
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
    async run(input, context) {
      const raw = textField(input, "path", { required: true });
      const recipient = toUser ? "user" : textField(input, "recipient", { required: true, max: 200 });
      if (!/^(user|agent:\d+|project:[A-Za-z0-9._-]+)$/.test(recipient)) throw new ToolError("invalid_argument", "recipient must be user, agent:<number> or project:<name>.");
      const caption = textField(input, "caption", { max: 2000 });
      const id = nextId(context, "out");
      const files = stageFiles(context, id, [raw]);
      const message: OutgoingMessage = { id, kind: "file", recipient, text: caption, files, proactive: false, at: context.clock.now() };
      const delivered = await send(ports, context, message);
      return conversationResult(name, [{ key: "plik", value: files[0] ?? "" }, { key: "odbiorca", value: recipient }, { key: "stan", value: deliveryNote(delivered) }], "Plik " + basename(raw) + " → " + recipient + ": " + deliveryNote(delivered) + ".", { ...message, delivered });
    },
  };
}

function createPushNotificationTool(ports: ConversationPorts): ToolDefinition {
  return {
    name: PUSH_NOTIFICATION,
    title: "Powiadomienie push",
    description:
      "Wysyła krótkie powiadomienie na urządzenia użytkownika (pulpit, telefon), gdy praca wymaga jego uwagi.\n\n" +
      "# Instrukcje\n" +
      "- title do 100 znaków, body do 1000 znaków; priority: low, normal albo high; url otwiera wskazany adres.\n" +
      "- Należy użyć po zakończeniu długiej pracy w tle albo przy blokadzie wymagającej decyzji.\n\n" +
      "NIE należy wysyłać powiadomień o każdym kroku; jedno powiadomienie na zdarzenie.\n\n" +
      "Przykład: title „Build gotowy”, body „Wydanie 1.1.1 zbudowane”, priority „normal”.",
    inputSchema: {
      type: "object",
      properties: {
        title: { type: "string", description: "Tytuł (do 100 znaków)." },
        body: { type: "string", description: "Treść (do 1000 znaków)." },
        priority: { type: "string", enum: [...PRIORITIES], description: "Priorytet. Domyślnie normal." },
        url: { type: "string", description: "Adres https otwierany z powiadomienia. Domyślnie brak." },
      },
      required: ["title", "body"],
      additionalProperties: false,
    },
    sideEffects: "write",
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
    async run(input, context) {
      const title = textField(input, "title", { required: true, max: 100 });
      const body = textField(input, "body", { required: true, max: 1000 });
      const priority = enumField(input, "priority", PRIORITIES, "normal");
      const url = textField(input, "url", { max: 2000 });
      if (url !== "" && !/^https:\/\//.test(url)) throw new ToolError("invalid_argument", "url must start with https://.");
      const notification: PushRequest = { id: nextId(context, "push"), title, body, priority, ...(url === "" ? {} : { url }), at: context.clock.now() };
      appendRecord(context, "pushed.jsonl", notification);
      const delivered = ports.push !== undefined;
      await ports.push?.(notification, context);
      const note = delivered ? "wysłano" : "zapisano w sesji; host nie wysyła powiadomień";
      return conversationResult(PUSH_NOTIFICATION, [{ key: "powiadomienie", value: notification.id }, { key: "priorytet", value: priority }, { key: "stan", value: note }], "Powiadomienie " + notification.id + ": " + note + ".", { ...notification, delivered });
    },
  };
}

function entryLine(entry: InboxEntry): string {
  return entry.id + " · " + new Date(entry.at).toISOString() + " · " + entry.from + (entry.title === "" ? "" : " · " + entry.title) + "\n  " + entry.text.split("\n").join("\n  ");
}

function createReadNotificationsTool(): ToolDefinition {
  return {
    name: READ_NOTIFICATIONS,
    title: "Odczyt powiadomień",
    description:
      "Odczytuje powiadomienia skierowane do sesji (wyzwalacze zdalne, harmonogram, agenci, host) od najstarszego.\n\n" +
      "# Instrukcje\n" +
      "- unread_only równe true (domyślnie) pomija przeczytane; limit 1–100 (domyślnie 20).\n" +
      "- mark_read równe true (domyślnie) oznacza zwrócone powiadomienia jako przeczytane.\n\n" +
      "NIE należy odpytywać w pętli; nowe powiadomienie host zgłasza w kontekście.\n\n" +
      "Przykład: limit 10.",
    inputSchema: {
      type: "object",
      properties: {
        unread_only: { type: "boolean", description: "Tylko nieprzeczytane. Domyślnie true." },
        limit: { type: "integer", minimum: 1, maximum: 100, description: "Najwyższa liczba wpisów. Domyślnie 20." },
        mark_read: { type: "boolean", description: "Oznacza zwrócone jako przeczytane. Domyślnie true." },
      },
      additionalProperties: false,
    },
    sideEffects: "read",
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    async run(input, context) {
      const limit = typeof input["limit"] === "number" ? Math.min(100, Math.max(1, Math.trunc(input["limit"]))) : 20;
      const read = readIds(context);
      const all = readRecords<InboxEntry>(context, INBOX_FILE).filter((entry) => entry.kind === "notification");
      const pending = input["unread_only"] === false ? all : all.filter((entry) => !read.has(entry.id));
      const shown = pending.slice(0, limit);
      if (input["mark_read"] !== false) markRead(context, shown.map((entry) => entry.id));
      const after = readIds(context);
      const unread = all.filter((entry) => !after.has(entry.id)).length;
      const text = shown.length === 0 ? "Brak powiadomień." : shown.map(entryLine).join("\n");
      return conversationResult(READ_NOTIFICATIONS, [{ key: "zwrócone", value: String(shown.length) }, { key: "nieprzeczytane", value: String(unread) }], text, { notifications: shown, unread });
    },
  };
}

function createFetchInboxMessageTool(): ToolDefinition {
  return {
    name: FETCH_INBOX_MESSAGE,
    title: "Wiadomość ze skrzynki",
    description:
      "Pobiera wiadomość użytkownika ze skrzynki odbiorczej sesji (wysłaną z innego urządzenia albo kanału) wraz z załącznikami.\n\n" +
      "# Instrukcje\n" +
      "- Bez id zwraca najstarszą nieprzeczytaną wiadomość i oznacza ją jako przeczytaną; z id zwraca wskazaną.\n" +
      "- Wynik podaje liczbę pozostałych nieprzeczytanych wiadomości.\n\n" +
      "NIE należy używać do powiadomień systemowych; te odczytuje ReadNotifications.\n\n" +
      "Przykład: bez parametrów.",
    inputSchema: {
      type: "object",
      properties: { id: { type: "string", description: "Identyfikator wiadomości (msg-…). Domyślnie najstarsza nieprzeczytana." } },
      additionalProperties: false,
    },
    sideEffects: "read",
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    async run(input, context) {
      const id = textField(input, "id");
      const read = readIds(context);
      const messages = readRecords<InboxEntry>(context, INBOX_FILE).filter((entry) => entry.kind === "message");
      const found = id === "" ? messages.find((entry) => !read.has(entry.id)) : messages.find((entry) => entry.id === id);
      if (found === undefined) {
        if (id !== "") throw new ToolError("not_found", "No inbox message with id " + id + ".");
        return conversationResult(FETCH_INBOX_MESSAGE, [{ key: "nieprzeczytane", value: "0" }], "Skrzynka odbiorcza nie ma nieprzeczytanych wiadomości.", { message: null, unread: 0 });
      }
      markRead(context, [found.id]);
      const unread = messages.filter((entry) => !read.has(entry.id) && entry.id !== found.id).length;
      const files = found.files.length === 0 ? "" : "\nZałączniki:\n" + found.files.map((file) => "- " + file).join("\n");
      return conversationResult(FETCH_INBOX_MESSAGE, [{ key: "wiadomość", value: found.id }, { key: "nadawca", value: found.from }, { key: "nieprzeczytane", value: String(unread) }], entryLine(found) + files, { message: found, unread }, found.text);
    },
  };
}

function createSendUserFileTool(ports: ConversationPorts): ToolDefinition {
  return fileTool(ports, SEND_USER_FILE, true);
}

function createSendFileTool(ports: ConversationPorts): ToolDefinition {
  return fileTool(ports, SEND_FILE, false);
}

export {
  FETCH_INBOX_MESSAGE,
  MAX_FILE_BYTES,
  PUSH_NOTIFICATION,
  READ_NOTIFICATIONS,
  SEND_FILE,
  SEND_USER_FILE,
  SEND_USER_MESSAGE,
  createFetchInboxMessageTool,
  createPushNotificationTool,
  createReadNotificationsTool,
  createSendFileTool,
  createSendUserFileTool,
  createSendUserMessageTool,
  postInbox,
};

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
