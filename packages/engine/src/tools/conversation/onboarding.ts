// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/tools/conversation/onboarding.ts
// Responsibility:   Narzędzia wdrożenia użytkownika: ShowOnboardingRolePicker (wybór roli zapisany w profilu) i ShareOnboardingGuide (przewodnik Markdown dla roli).
// Dependencies:     moduły common, tool; biblioteka standardowa (node:fs, node:path).
// Author:           Danaco Official
// Version:          1.1.0
// License:          see the LICENSE file or https://www.danaco-group.pl

import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { ToolError } from "../tool.ts";
import type { ToolDefinition } from "../tool.ts";
import { appendRecord, areaDir, conversationResult, nextId, readState, textField, writeState } from "./common.ts";
import type { ConversationPorts, OnboardingRole, OutgoingMessage } from "./common.ts";

const SHOW_ONBOARDING_ROLE_PICKER = "ShowOnboardingRolePicker";
const SHARE_ONBOARDING_GUIDE = "ShareOnboardingGuide";

/** Role domyślne wyboru. */
const DEFAULT_ROLES: readonly OnboardingRole[] = [
  { id: "developer", label: "Programista", description: "Pisanie i przegląd kodu, testy, refaktoryzacja." },
  { id: "devops", label: "DevOps", description: "Wdrożenia, infrastruktura, CI, diagnostyka serwerów." },
  { id: "data", label: "Analityk danych", description: "Zapytania, notatniki, raporty i wizualizacje." },
  { id: "designer", label: "Projektant", description: "Interfejsy, grafika, makiety i dokumentacja wizualna." },
  { id: "manager", label: "Kierownik projektu", description: "Plan, zadania, przeglądy postępu i raporty." },
  { id: "other", label: "Inna", description: "Rola spoza wykazu." },
];

/** Profil wdrożenia zapisany w sesji. */
interface OnboardingProfile {
  role: string | null;
  label: string;
  at: number;
}

function parseRoles(raw: unknown): OnboardingRole[] {
  if (raw === undefined || raw === null) return [...DEFAULT_ROLES];
  if (!Array.isArray(raw) || raw.length < 2 || raw.length > 11) throw new ToolError("invalid_argument", "roles must be an array of 2 to 11 items.");
  const roles = raw.map((entry, index): OnboardingRole => {
    if (typeof entry !== "object" || entry === null) throw new ToolError("invalid_argument", "roles[" + String(index) + "] must be an object.");
    const value = entry as Record<string, unknown>;
    const id = textField(value, "id", { required: true, max: 40 });
    if (!/^[a-z0-9_-]+$/.test(id)) throw new ToolError("invalid_argument", "roles[" + String(index) + "].id must match [a-z0-9_-]+.");
    return { id, label: textField(value, "label", { required: true, max: 60 }), description: textField(value, "description", { max: 300 }) };
  });
  if (new Set(roles.map((role) => role.id)).size !== roles.length) throw new ToolError("invalid_argument", "roles must have unique ids.");
  return roles;
}

function createRolePickerTool(ports: ConversationPorts): ToolDefinition {
  return {
    name: SHOW_ONBOARDING_ROLE_PICKER,
    title: "Wybór roli użytkownika",
    description:
      "Pokazuje nowemu użytkownikowi wybór roli i zapisuje wybraną rolę w profilu sesji, aby dobrać przewodnik i sposób pracy.\n\n" +
      "# Instrukcje\n" +
      "- Bez roles pokazuje role domyślne: developer, devops, data, designer, manager, other.\n" +
      "- roles to od 2 do 11 pozycji {id, label, description}; id w postaci [a-z0-9_-]+.\n" +
      "- Wynik podaje wybraną rolę albo rezygnację; rola zapisana wcześniej jest zwracana bez ponownego pytania, chyba że force równe true.\n\n" +
      "NIE należy używać poza pierwszym kontaktem użytkownika z narzędziem albo bez jego prośby.\n\n" +
      "Przykład: bez parametrów.",
    inputSchema: {
      type: "object",
      properties: {
        roles: {
          type: "array",
          description: "Role do wyboru. Domyślnie wykaz wbudowany.",
          items: {
            type: "object",
            properties: { id: { type: "string" }, label: { type: "string" }, description: { type: "string" } },
            required: ["id", "label"],
            additionalProperties: false,
          },
        },
        force: { type: "boolean", description: "Pyta ponownie mimo zapisanej roli. Domyślnie false." },
      },
      additionalProperties: false,
    },
    sideEffects: "write",
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    async run(input, context) {
      const roles = parseRoles(input["roles"]);
      const saved = readState<OnboardingProfile | null>(context, "onboarding.json", null);
      if (saved !== null && saved.role !== null && input["force"] !== true)
        return conversationResult(SHOW_ONBOARDING_ROLE_PICKER, [{ key: "rola", value: saved.label }], "Rola zapisana wcześniej: " + saved.label + " (" + saved.role + ").", { profile: saved, asked: false });
      if (ports.pickRole === undefined) throw new ToolError("unavailable", "The role picker is not available in this session.", "Ask the user about the role with AskUserQuestion.");
      const choice = await ports.pickRole(roles, context);
      const role = choice === null ? undefined : roles.find((item) => item.id === choice);
      if (choice !== null && role === undefined) throw new ToolError("invalid_state", "The host returned an unknown role: " + choice + ".");
      const profile: OnboardingProfile = { role: role?.id ?? null, label: role?.label ?? "", at: context.clock.now() };
      writeState(context, "onboarding.json", profile);
      const text = role === undefined ? "Użytkownik zrezygnował z wyboru roli." : "Wybrana rola: " + role.label + " (" + role.id + ").";
      return conversationResult(SHOW_ONBOARDING_ROLE_PICKER, [{ key: "rola", value: role?.label ?? "brak" }], text, { profile, asked: true });
    },
  };
}

/** Sekcja przewodnika podana przez model. */
interface GuideSection {
  heading: string;
  body: string;
}

function parseSections(raw: unknown): GuideSection[] {
  if (!Array.isArray(raw) || raw.length === 0 || raw.length > 20) throw new ToolError("invalid_argument", "sections must be an array of 1 to 20 items.");
  return raw.map((entry, index) => {
    if (typeof entry !== "object" || entry === null) throw new ToolError("invalid_argument", "sections[" + String(index) + "] must be an object.");
    const value = entry as Record<string, unknown>;
    return { heading: textField(value, "heading", { required: true, max: 120 }), body: textField(value, "body", { required: true, max: 8000 }) };
  });
}

function slug(text: string): string {
  return text.toLowerCase().normalize("NFKD").replace(/\p{M}/gu, "").replace(/ł/g, "l").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 60) || "guide";
}

function createShareGuideTool(ports: ConversationPorts): ToolDefinition {
  return {
    name: SHARE_ONBOARDING_GUIDE,
    title: "Przewodnik dla użytkownika",
    description:
      "Składa przewodnik wdrożenia (Markdown) z sekcji przygotowanych przez model, zapisuje go w katalogu sesji i przekazuje użytkownikowi.\n\n" +
      "# Instrukcje\n" +
      "- title to tytuł; sections to od 1 do 20 sekcji {heading, body}; body w Markdown.\n" +
      "- role dopasowuje przewodnik do roli; domyślnie rola z ShowOnboardingRolePicker.\n" +
      "- Treść ma opisywać rzeczywiste polecenia, pliki i narzędzia projektu; nie należy podawać funkcji niesprawdzonych.\n\n" +
      "NIE należy używać do dokumentacji projektu zapisywanej w repozytorium; do tego służą narzędzia zapisu plików.\n\n" +
      "Przykład: title „Pierwsze kroki”, sections [{ heading „Uruchomienie”, body „danaco-code w katalogu projektu.” }].",
    inputSchema: {
      type: "object",
      properties: {
        title: { type: "string", description: "Tytuł przewodnika (do 120 znaków)." },
        sections: {
          type: "array",
          description: "Sekcje przewodnika.",
          items: { type: "object", properties: { heading: { type: "string" }, body: { type: "string" } }, required: ["heading", "body"], additionalProperties: false },
        },
        role: { type: "string", description: "Rola odbiorcy. Domyślnie rola zapisana w profilu." },
      },
      required: ["title", "sections"],
      additionalProperties: false,
    },
    sideEffects: "write",
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    async run(input, context) {
      const title = textField(input, "title", { required: true, max: 120 });
      const sections = parseSections(input["sections"]);
      const role = textField(input, "role", { max: 60 }) || readState<OnboardingProfile | null>(context, "onboarding.json", null)?.role || "";
      const body = ["# " + title, ...(role === "" ? [] : ["", "Rola: " + role]), ...sections.flatMap((section) => ["", "## " + section.heading, "", section.body])].join("\n") + "\n";
      const dir = join(areaDir(context), "guides");
      mkdirSync(dir, { recursive: true });
      const path = join(dir, slug(title) + ".md");
      writeFileSync(path, body);
      let delivered = false;
      if (ports.deliver !== undefined) {
        const message: OutgoingMessage = { id: nextId(context, "out"), kind: "file", recipient: "user", text: title, files: [path], proactive: true, at: context.clock.now() };
        appendRecord(context, "outbox.jsonl", message);
        await ports.deliver(message, context);
        delivered = true;
      }
      const state = delivered ? "przekazano użytkownikowi" : "zapisano w sesji";
      return conversationResult(SHARE_ONBOARDING_GUIDE, [{ key: "plik", value: path }, { key: "sekcje", value: String(sections.length) }, { key: "stan", value: state }], "Przewodnik „" + title + "”: " + state + " (" + path + ").", { path, role, sections: sections.length, delivered }, body);
    },
  };
}

export { DEFAULT_ROLES, SHARE_ONBOARDING_GUIDE, SHOW_ONBOARDING_ROLE_PICKER, createRolePickerTool, createShareGuideTool };
export type { OnboardingProfile };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
