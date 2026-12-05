// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/tools/agents/send-message.ts
// Responsibility:   moduł definiuje narzędzie SendMessage, które przekazuje wiadomość w dowolnym kierunku między sesją główną, agentami i liderem zespołu, z nazwami zarezerwowanymi, adresowaniem po numerze agenta, nazwie i identyfikatorze sesji oraz rozgłaszaniem do wielu adresatów.
// Dependencies:     moduł korzysta z funkcji systemu plików i ścieżek, z typu błędu i typów narzędzia, z funkcji pomocniczych i środowiska wykonania podsystemu, z operacji na stanie zespołu, z rozwiązywania adresu sesji, z nazw zarezerwowanych i typów wiadomości oraz z konstruktorów widoków.
// Author:           Danaco Official
// Version:          1.1.0
// License:          see the LICENSE file or https://www.danaco-group.pl

import { mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { ToolError } from "../tool.ts";
import type { ToolContext, ToolDefinition, ToolResult } from "../tool.ts";
import { booleanArgument, flatSchema, requirePermission, runtimeOf, textArgument } from "./common.ts";
import type { AgentsRuntime } from "./common.ts";
import { nodeTeamIo, readTeamSettings, teamFilePath, teamMembers, TeamStore } from "../../agents/team.ts";
import type { TeamSettings } from "../../agents/team.ts";
import { resolveSessionAddress } from "../../agents/addressing.ts";
import { RESERVED_AGENT_NAMES } from "../../agents/shared-types.ts";
import type { InboxMessage, MessageDirection } from "../../agents/shared-types.ts";
import { keyValue, viewModel, withId } from "../../view/index.ts";
import type { KeyValueEntry } from "../../view/index.ts";

const MAIN = "main";
const LEAD = "team-lead";
const USER = "user";
const SYSTEM = "system";
const SUBAGENT_ENV = "DANACO_SUBAGENT";
const AGENT_NAME_ENV = "DANACO_CODE_CLI_AGENT_NAME";

/** To rola nadawcy wiadomości: sesja główna albo agent. */
type SenderRole = "main" | "agent";
/** To rodzaj adresata wiadomości. */
type RecipientKind = "main" | "lead" | "user" | "system" | "number" | "session" | "named";

/** To nadawca wiadomości: rola oraz nazwa. */
interface Sender {
  role: SenderRole;
  name: string;
}

/** To adresat wiadomości: rodzaj, wartość tekstowa oraz opcjonalny numer agenta. */
interface Recipient {
  kind: RecipientKind;
  value: string;
  number?: number;
}

/**
 * Ustala nadawcę na podstawie środowiska: proces podagenta rozpoznawany jest po zmiennej
 * środowiskowej, a w przeciwnym razie nadawcą jest sesja główna.
 *
 * @param env Źródło zmiennych środowiskowych.
 * @returns Nadawca wiadomości z rolą i nazwą.
 */
function callerIdentity(env: Record<string, string | undefined>): Sender {
  const marker = env[SUBAGENT_ENV];
  if (marker !== undefined && marker !== "" && marker !== "0") {
    const name = (env[AGENT_NAME_ENV] ?? "").trim();
    return { role: "agent", name: name.length > 0 ? name : "agent" };
  }
  return { role: "main", name: MAIN };
}

/**
 * Sprawdza, że subagent nie podszywa się pod nazwę zarezerwowaną.
 *
 * @param sender Nadawca wiadomości.
 * @returns Wartość pusta, gdy nadawca nie używa nazwy zarezerwowanej.
 * @throws Błąd niepoprawnego argumentu, gdy subagent używa nazwy zarezerwowanej.
 */
function assertNoImpersonation(sender: Sender): void {
  if (sender.role === "agent" && (RESERVED_AGENT_NAMES as readonly string[]).includes(sender.name))
    throw new ToolError("invalid_argument", "A subagent cannot send under the reserved name " + sender.name + ".", "Use the agent's own name.");
}

/**
 * Klasyfikuje surowy adres do rodzaju adresata: nazwy zarezerwowane, identyfikator sesji, numer
 * agenta albo nazwa członka zespołu.
 *
 * @param raw Surowy adres adresata.
 * @returns Sklasyfikowany adresat.
 * @throws Błąd niepoprawnego argumentu, gdy adres jest pusty.
 */
function classifyRecipient(raw: string): Recipient {
  const trimmed = raw.trim();
  if (trimmed.length === 0) throw new ToolError("invalid_argument", "A recipient is empty.", "Give a name, an agent number or a session id.");
  if (trimmed === MAIN) return { kind: "main", value: trimmed };
  if (trimmed === LEAD) return { kind: "lead", value: trimmed };
  if (trimmed === USER) return { kind: "user", value: trimmed };
  if (trimmed === SYSTEM) return { kind: "system", value: trimmed };
  if (trimmed.startsWith("session_") || trimmed.startsWith("cse_")) return { kind: "session", value: trimmed };
  const digits = trimmed.startsWith("#") ? trimmed.slice(1) : trimmed;
  if (/^\d+$/.test(digits)) return { kind: "number", value: trimmed, number: Number(digits) };
  return { kind: "named", value: trimmed };
}

/**
 * Ustala kierunek wiadomości na podstawie roli nadawcy i rodzaju adresata; adresy zarezerwowane
 * użytkownika i systemu oraz wiadomość sesji głównej do samej siebie są odrzucane.
 *
 * @param sender Nadawca wiadomości.
 * @param kind Rodzaj adresata.
 * @returns Kierunek wiadomości.
 * @throws Błąd niepoprawnego argumentu dla adresu zarezerwowanego użytkownika albo systemu oraz dla wiadomości sesji głównej do samej siebie.
 */
function directionFor(sender: Sender, kind: RecipientKind): MessageDirection {
  if (kind === "user" || kind === "system")
    throw new ToolError("invalid_argument", "The reserved address " + kind + " cannot receive messages.", "Message an agent, the main session or the lead.");
  if (sender.role === "main") {
    if (kind === "main" || kind === "lead") throw new ToolError("invalid_argument", "The main session cannot message itself.", "Address an agent instead.");
    return "main-to-agent";
  }
  if (kind === "main") return "agent-to-main";
  if (kind === "lead") return "agent-to-lead";
  return "agent-to-agent";
}

/**
 * Ustala listę adresatów z wejścia: pojedynczy adres albo lista adresatów rozgłaszania; pola te
 * wzajemnie się wykluczają.
 *
 * @param input Obiekt wejścia narzędzia.
 * @param max Maksymalna dopuszczalna liczba adresatów rozgłaszania.
 * @returns Lista surowych adresów adresatów.
 * @throws Błąd niepoprawnego argumentu, gdy brakuje adresata, podano oba pola naraz albo lista narusza granice.
 */
function expandRecipients(input: Record<string, unknown>, max: number): string[] {
  const list = input["recipients"];
  const single = input["to"];
  if (Array.isArray(list)) {
    if (single !== undefined && single !== null) throw new ToolError("invalid_argument", "Give either to or recipients, not both.");
    if (list.length === 0) throw new ToolError("invalid_argument", "Field recipients must not be empty.");
    if (list.length > max) throw new ToolError("invalid_argument", "Field recipients has " + String(list.length) + " entries; the limit is " + String(max) + ".");
    return list.map((item) => { if (typeof item !== "string") throw new ToolError("invalid_argument", "Each recipient must be a string."); return item; });
  }
  if (typeof single === "string" && single.trim().length > 0) return [single];
  throw new ToolError("invalid_argument", "Provide to (one recipient) or recipients (a list).", "Add to with a name, number or session id.");
}

/** Nazwa katalogu skrzynki; nazwy złożone wyłącznie z kropek (`.`, `..`) wychodziłyby poza katalog skrzynki, więc zastępuje je nazwa domyślna. */
function safeTarget(target: string): string {
  const cleaned = target.replace(/[^A-Za-z0-9_.-]/g, "_").slice(0, 120);
  return cleaned.length > 0 && !/^\.+$/.test(cleaned) ? cleaned : "inbox";
}

/**
 * Dopisuje kopertę wiadomości do skrzynki sesji dla adresata głównego, lidera, nazwanego albo sesji.
 *
 * @param sessionDir Katalog sesji.
 * @param target Nazwa docelowej skrzynki.
 * @param envelope Koperta wiadomości.
 * @returns Ścieżka zapisanego pliku koperty.
 */
function writeSessionInbox(sessionDir: string, target: string, envelope: InboxMessage): string {
  const dir = join(sessionDir, "inbox", safeTarget(target));
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  let count = 0;
  try {
    count = readdirSync(dir).filter((name) => name.endsWith(".json")).length;
  } catch {
    count = 0;
  }
  const path = join(dir, String(count + 1).padStart(4, "0") + ".json");
  writeFileSync(path, JSON.stringify(envelope), { encoding: "utf8", mode: 0o600 });
  return path;
}

/**
 * Odczytuje numer agenta przypisany do nazwy w składzie zespołu, jeśli taki istnieje.
 *
 * @param sessionDir Katalog sesji.
 * @param name Nazwa członka zespołu.
 * @returns Numer agenta albo wartość niezdefiniowana przy braku przypisania.
 */
function rosterNumber(sessionDir: string, name: string): number | undefined {
  const store = new TeamStore(nodeTeamIo());
  const doc = store.readDoc(teamFilePath(sessionDir));
  if (doc === null) return undefined;
  const member = teamMembers(doc).find((entry) => entry.name === name && entry.agentNumber !== undefined);
  return member?.agentNumber;
}

/** To opis dostarczenia pojedynczej wiadomości: adresat, kierunek, kanał dostarczenia i opcjonalna ścieżka. */
interface Delivery {
  to: string;
  direction: MessageDirection;
  via: "agent-mailbox" | "session-inbox" | "remote";
  path?: string;
}

/** Dostarcza jedną wiadomość zależnie od rodzaju adresata; zwraca opis dostarczenia. */
async function deliverOne(context: ToolContext, runtime: AgentsRuntime, teamSettings: TeamSettings, sender: Sender, raw: string, text: string, input: Record<string, unknown>, nowMs: number): Promise<Delivery> {
  const recipient = classifyRecipient(raw);
  const direction = directionFor(sender, recipient.kind);
  const sessionDir = context.session.dir;
  const envelope: InboxMessage = { id: String(nowMs) + "-" + recipient.value, from: sender.name, to: recipient.value, text, ts: nowMs, direction };
  if (recipient.kind === "number") {
    runtime.store.load(recipient.number!, nowMs);
    runtime.store.appendMessage(recipient.number!, sender.name, text, nowMs);
    return { to: recipient.value, direction, via: "agent-mailbox" };
  }
  if (recipient.kind === "named") {
    const number = rosterNumber(sessionDir, recipient.value);
    if (number !== undefined) {
      runtime.store.appendMessage(number, sender.name, text, nowMs);
      return { to: recipient.value, direction, via: "agent-mailbox" };
    }
    return { to: recipient.value, direction, via: "session-inbox", path: writeSessionInbox(sessionDir, recipient.value, envelope) };
  }
  if (recipient.kind === "session") {
    if (!teamSettings.REMOTE_SESSION) throw new ToolError("permission", "Remote session addressing is disabled.", "Enable DANACO_CODE_CLI_TEAM_REMOTE_SESSION and allow the tool.");
    await requirePermission(context, "SendMessage", "network", input, recipient.value);
    const resolution = resolveSessionAddress(recipient.value, () => undefined);
    if ("reason" in resolution) throw new ToolError("not_found", "Session " + recipient.value + " is not reachable: " + resolution.reason + ".");
    return { to: recipient.value, direction, via: "remote", path: writeSessionInbox(sessionDir, recipient.value, envelope) };
  }
  return { to: recipient.value, direction, via: "session-inbox", path: writeSessionInbox(sessionDir, recipient.value, envelope) };
}

/**
 * Buduje model widoku dostarczeń wiadomości z nadawcą oraz pozycjami poszczególnych dostarczeń.
 *
 * @param from Nazwa nadawcy.
 * @param deliveries Lista opisów dostarczeń.
 * @returns Model widoku dostarczeń wiadomości.
 */
function deliveryView(from: string, deliveries: Delivery[]): ReturnType<typeof viewModel> {
  const entries: KeyValueEntry[] = [{ key: "from", value: from }];
  for (const item of deliveries) entries.push({ key: item.to, value: item.direction + " via " + item.via });
  return viewModel(withId(keyValue(entries), "send-message"));
}

/** Wykonuje `SendMessage`: ustala nadawcę i adresatów, pyta bramkę uprawnień, a następnie dostarcza wiadomość każdemu adresatowi. */
async function runSendMessage(input: Record<string, unknown>, context: ToolContext): Promise<ToolResult> {
  const runtime = runtimeOf(context);
  const teamSettings = readTeamSettings(context.env);
  const sender = callerIdentity(context.env);
  assertNoImpersonation(sender);
  const text = textArgument(input, "text", true, 1, runtime.settings.MESSAGE_MAX_CHARS);
  const notifyWhenIdle = booleanArgument(input, "notify_when_idle", false) === true;
  const targets = expandRecipients(input, teamSettings.BROADCAST_MAX);
  await requirePermission(context, "SendMessage", "write", input);
  const nowMs = context.clock.now();
  const deliveries: Delivery[] = [];
  for (const raw of targets) deliveries.push(await deliverOne(context, runtime, teamSettings, sender, raw, text, input, nowMs));
  const broadcast = deliveries.length > 1;
  const summary = (broadcast ? "Sent to " + String(deliveries.length) + " recipients" : "Sent to " + deliveries[0]!.to) + (notifyWhenIdle ? " (notify when idle)." : ".");
  return { view: deliveryView(sender.name, deliveries), data: { from: sender.name, broadcast, notifyWhenIdle, deliveries }, text: summary };
}

/** Definicja narzędzia `SendMessage`; granice długości wiadomości i liczby adresatów broadcastu przekazuje wywołujący. */
function sendMessageTool(messageMax: number, broadcastMax: number): ToolDefinition {
  return {
    name: "SendMessage",
    title: "Message between agents",
    description: "Sends a message in any direction (main↔agent, agent↔agent, agent→lead). Address by name, agent number or session id; reserved names main, team-lead, user and system are protected. Set recipients to broadcast to several addresses in one call.\n\n# Instructions\n- Use to for one recipient or recipients for a broadcast (up to the configured limit).\n- A background agent receives it at its nearest step; the main session, the lead and named peers receive it in the session inbox.\n- notify_when_idle asks for a TeammateIdle notice when the recipient goes idle.\n\nAddressing a remote session requires the remote-session permission.\n\nExample: to \"3\", text \"Apply variant B and report.\"",
    inputSchema: flatSchema({
      to: { type: "string", minLength: 1, description: "One recipient: an agent number, a reserved name (main, team-lead), an agent name or a session id. Default: none (required unless recipients is given)." },
      recipients: { type: "array", items: { type: "string", minLength: 1 }, description: "Several recipients for a broadcast (up to " + String(broadcastMax) + "); mutually exclusive with to." },
      text: { type: "string", minLength: 1, maxLength: messageMax, description: "Message content. Default: none (required)." },
      notify_when_idle: { type: "boolean", description: "Ask for a notice when the recipient becomes idle. Default: false." },
    }, ["text"]),
    sideEffects: "write",
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    run: runSendMessage,
  };
}

export { sendMessageTool, runSendMessage, callerIdentity, classifyRecipient, directionFor, expandRecipients, assertNoImpersonation, rosterNumber, safeTarget };
export type { Sender, Recipient, Delivery, SenderRole, RecipientKind };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
