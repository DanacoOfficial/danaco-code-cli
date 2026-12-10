// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/tools/host/requests.ts
// Responsibility:   Narzędzia próśb do hosta: Poll (migawka prac w tle i nowych wpisów skrzynki bez czekania), OfferChromeSetup (oferta konfiguracji rozszerzenia przeglądarki) i request_computer (prośba o dostęp do komputera).
// Dependencies:     moduły tool, tools/conversation/common; biblioteka standardowa (node:fs, node:path).
// Author:           Danaco Official
// Version:          1.1.0
// License:          see the LICENSE file or https://www.danaco-group.pl

import { ToolError } from "../tool.ts";
import type { ToolContext, ToolDefinition } from "../tool.ts";
import { appendRecord, conversationResult, readRecords, readState, textField, writeState } from "../conversation/common.ts";
import type { InboxEntry } from "../conversation/common.ts";

const POLL = "Poll";
const OFFER_CHROME_SETUP = "OfferChromeSetup";
const REQUEST_COMPUTER = "request_computer";

/** Praca w tle widoczna dla Poll. */
interface PollWork {
  id: string;
  tool: string;
  state: string;
  startedAt?: number;
}

/** Wynik oferty konfiguracji przeglądarki. */
type ChromeOffer = "accepted" | "declined" | "shown";

/** Wynik prośby o dostęp do komputera. */
interface ComputerGrant {
  granted: boolean;
  note?: string;
}

/** Porty hosta próśb. Każdy jest opcjonalny; bez portu narzędzie zapisuje prośbę i mówi, że host jej nie obsłużył. */
interface HostRequestPorts {
  /** Prace w tle sesji. */
  works?(): PollWork[];
  /** Pokazuje użytkownikowi ofertę konfiguracji rozszerzenia przeglądarki. */
  offerChromeSetup?(reason: string, context: ToolContext): Promise<ChromeOffer>;
  /** Prosi użytkownika o dostęp do komputera dla zadania. */
  requestComputer?(task: string, context: ToolContext): Promise<ComputerGrant>;
}

function createPollTool(ports: HostRequestPorts): ToolDefinition {
  return {
    name: POLL,
    title: "Migawka stanu",
    description:
      "Zwraca natychmiast migawkę: prace w tle sesji i nowe wpisy skrzynki odbiorczej od poprzedniego Poll.\n\n" +
      "# Instrukcje\n" +
      "- Narzędzie nie czeka; brak zmian daje wynik pusty.\n" +
      "- Nowe wpisy (powiadomienia, wiadomości, wyzwalacze) są wypisane z treścią; kolejny Poll zwraca tylko późniejsze.\n" +
      "- Szczegóły pracy w tle zwraca jej własne narzędzie; zatrzymuje ją TaskStop.\n\n" +
      "NIE należy wywoływać w pętli bez pracy między wywołaniami.\n\n" +
      "Przykład: bez parametrów.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    sideEffects: "read",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    async run(_input, context) {
      const works = ports.works?.() ?? [];
      const seen = readState<{ at: number; ids: string[] }>(context, "poll.json", { at: 0, ids: [] });
      const entries = readRecords<InboxEntry>(context, "inbox.jsonl").filter((entry) => !seen.ids.includes(entry.id));
      writeState(context, "poll.json", { at: context.clock.now(), ids: [...seen.ids, ...entries.map((entry) => entry.id)].slice(-1000) });
      const lines = [
        works.length === 0 ? "Prace w tle: brak." : "Prace w tle (" + String(works.length) + "): " + works.map((work) => work.id + " " + work.tool + " " + work.state).join(", "),
        entries.length === 0 ? "Nowe wpisy skrzynki: brak." : "Nowe wpisy skrzynki (" + String(entries.length) + "):\n" + entries.map((entry) => "- [" + entry.kind + "] " + entry.from + ": " + (entry.title === "" ? "" : entry.title + " — ") + entry.text).join("\n"),
      ];
      return conversationResult(POLL, [{ key: "prace", value: String(works.length) }, { key: "nowe wpisy", value: String(entries.length) }], lines.join("\n"), { works, inbox: entries });
    },
  };
}

function createOfferChromeSetupTool(ports: HostRequestPorts): ToolDefinition {
  return {
    name: OFFER_CHROME_SETUP,
    title: "Oferta rozszerzenia przeglądarki",
    description:
      "Proponuje użytkownikowi skonfigurowanie rozszerzenia przeglądarki, gdy zadanie wymaga sterowania przeglądarką użytkownika.\n\n" +
      "# Instrukcje\n" +
      "- reason to jedno zdanie wyjaśniające, po co rozszerzenie jest potrzebne.\n" +
      "- Wynik accepted oznacza, że użytkownik rozpoczął konfigurację; declined oznacza odmowę; shown oznacza, że oferta została pokazana bez odpowiedzi.\n" +
      "- Host bez interfejsu nie pokazuje oferty; wynik opisuje wtedy, że oferta nie została pokazana.\n\n" +
      "NIE należy ponawiać oferty po odmowie w tej samej sesji.\n\n" +
      "Przykład: reason „Zadanie wymaga wypełnienia formularza w przeglądarce.”.",
    inputSchema: { type: "object", properties: { reason: { type: "string", description: "Powód oferty (jedno zdanie)." } }, additionalProperties: false },
    sideEffects: "write",
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    async run(input, context) {
      const reason = textField(input, "reason", { max: 500 });
      const previous = readRecords<{ result: string }>(context, "chrome-offers.jsonl");
      if (previous.some((offer) => offer.result === "declined")) throw new ToolError("declined", "The user already declined the browser extension in this session.", "Do not offer it again.");
      const result: ChromeOffer | "not_shown" = ports.offerChromeSetup === undefined ? "not_shown" : await ports.offerChromeSetup(reason, context);
      appendRecord(context, "chrome-offers.jsonl", { at: context.clock.now(), reason, result });
      const text = result === "not_shown" ? "Oferta nie została pokazana: host nie ma interfejsu do konfiguracji rozszerzenia. Poinformuj użytkownika w odpowiedzi." : "Oferta konfiguracji rozszerzenia przeglądarki: " + result + ".";
      return conversationResult(OFFER_CHROME_SETUP, [{ key: "wynik", value: result }], text, { result, reason });
    },
  };
}

function createRequestComputerTool(ports: HostRequestPorts): ToolDefinition {
  return {
    name: REQUEST_COMPUTER,
    title: "Prośba o dostęp do komputera",
    description:
      "Prosi użytkownika o dostęp do komputera (ekran, mysz, klawiatura) dla opisanego zadania.\n\n" +
      "# Instrukcje\n" +
      "- task opisuje, co ma być zrobione na komputerze; podaj go zawsze.\n" +
      "- Wynik granted=true oznacza zgodę; granted=false odmowę albo brak obsługi hosta (note podaje powód).\n\n" +
      "NIE należy ponawiać prośby po odmowie bez nowej okoliczności.\n\n" +
      "Przykład: task „Otworzyć arkusz kalkulacyjny i skopiować tabelę wyników.”.",
    inputSchema: { type: "object", properties: { task: { type: "string", description: "Opis zadania na komputerze." } }, additionalProperties: false },
    sideEffects: "write",
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    async run(input, context) {
      const raw = input["task"];
      const task = typeof raw === "string" ? raw.trim() : raw === undefined ? "" : JSON.stringify(raw);
      if (task === "") throw new ToolError("invalid_argument", "task is required.");
      const grant: ComputerGrant = ports.requestComputer === undefined ? { granted: false, note: "The host has no computer access to grant." } : await ports.requestComputer(task, context);
      appendRecord(context, "computer-requests.jsonl", { at: context.clock.now(), task, granted: grant.granted, note: grant.note });
      return conversationResult(REQUEST_COMPUTER, [{ key: "zgoda", value: grant.granted ? "tak" : "nie" }], grant.granted ? "Zgoda na dostęp do komputera." + (grant.note === undefined ? "" : " " + grant.note) : "Brak dostępu do komputera" + (grant.note === undefined ? "." : ": " + grant.note), { ...grant, task });
    },
  };
}

/** Narzędzia próśb do hosta. */
function hostRequestTools(ports: HostRequestPorts): ToolDefinition[] {
  return [createPollTool(ports), createOfferChromeSetupTool(ports), createRequestComputerTool(ports)];
}

export { hostRequestTools };
export type { ChromeOffer, ComputerGrant, HostRequestPorts, PollWork };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
