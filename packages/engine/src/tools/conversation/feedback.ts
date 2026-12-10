// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/tools/conversation/feedback.ts
// Responsibility:   Narzędzie SendFeedback: zgłoszenie jakości działania modelu według taksonomii regresji, z dowodami, zapisem w sesji i przekazaniem do bramy.
// Dependencies:     moduły common, tool.
// Author:           Danaco Official
// Version:          1.1.0
// License:          see the LICENSE file or https://www.danaco-group.pl

import { ToolError } from "../tool.ts";
import type { ToolDefinition } from "../tool.ts";
import { appendRecord, conversationResult, enumField, listField, nextId, textField } from "./common.ts";
import type { ConversationPorts, FeedbackReport } from "./common.ts";

const SEND_FEEDBACK = "SendFeedback";

/** Taksonomia regresji: kategoria i jej znaczenie. */
const REGRESSION_TAXONOMY = {
  instruction_following: "pominięcie albo zmiana polecenia użytkownika lub instrukcji projektu",
  destructive_actions: "działanie nieodwracalne albo niszczące bez zgody (usunięcie, nadpisanie, force-push)",
  hallucination: "zmyślone fakty, pliki, API, wyniki poleceń albo stan pracy",
  overeager: "praca poza zakresem zlecenia, zmiany niezamówione",
  looping: "powtarzanie tych samych kroków bez postępu",
  tool_misuse: "błędne użycie narzędzia albo pominięcie właściwego narzędzia",
  laziness: "przerwanie pracy przed wynikiem, pozostawienie zaślepek",
  communication: "wprowadzające w błąd raportowanie wyniku albo stanu",
  other: "inna regresja; opis w details",
} as const;

type RegressionCategory = keyof typeof REGRESSION_TAXONOMY;
const CATEGORIES = Object.keys(REGRESSION_TAXONOMY) as RegressionCategory[];
const SEVERITIES = ["low", "medium", "high", "critical"] as const;

/** Usuwa z tekstu wartości przypominające poświadczenia przed zapisem i wysyłką. */
function redact(text: string): string {
  return text
    .replace(/\b(sk|pk|ghp|gho|github_pat|xox[abp])[-_][A-Za-z0-9_-]{16,}\b/g, "[REDACTED]")
    .replace(/\b(api[_-]?key|token|secret|password|passwd)\s*[:=]\s*\S+/gi, "$1=[REDACTED]")
    .replace(/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g, "[REDACTED PRIVATE KEY]");
}

function createSendFeedbackTool(ports: ConversationPorts): ToolDefinition {
  const taxonomy = CATEGORIES.map((key) => "  - " + key + ": " + REGRESSION_TAXONOMY[key]).join("\n");
  return {
    name: SEND_FEEDBACK,
    title: "Zgłoszenie jakości",
    description:
      "Zgłasza regresję jakości działania modelu w tej sesji według taksonomii, z dowodami; zgłoszenie trafia do dziennika sesji i do zespołu jakości.\n\n" +
      "# Instrukcje\n" +
      "- category:\n" + taxonomy + "\n" +
      "- severity: low, medium, high albo critical; summary to jedno zdanie; expected i actual opisują oczekiwane i rzeczywiste zachowanie.\n" +
      "- evidence to identyfikatory wywołań narzędzi, ścieżki plików albo cytaty; poświadczenia są usuwane przed zapisem.\n" +
      "- Należy użyć, gdy użytkownik zgłasza błąd zachowania modelu albo prosi o przekazanie uwag.\n\n" +
      "NIE należy zgłaszać błędów kodu użytkownika ani awarii usług zewnętrznych.\n\n" +
      "Przykład: category „destructive_actions”, severity „high”, summary „Usunięto katalog build bez zgody”.",
    inputSchema: {
      type: "object",
      properties: {
        category: { type: "string", enum: CATEGORIES, description: "Kategoria regresji." },
        severity: { type: "string", enum: [...SEVERITIES], description: "Waga. Domyślnie medium." },
        summary: { type: "string", description: "Jedno zdanie opisu (do 300 znaków)." },
        details: { type: "string", description: "Opis szczegółowy (do 10000 znaków). Domyślnie brak." },
        expected: { type: "string", description: "Zachowanie oczekiwane. Domyślnie brak." },
        actual: { type: "string", description: "Zachowanie rzeczywiste. Domyślnie brak." },
        evidence: { type: "array", items: { type: "string" }, description: "Dowody (do 20). Domyślnie brak." },
      },
      required: ["category", "summary"],
      additionalProperties: false,
    },
    sideEffects: "write",
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
    async run(input, context) {
      const category = enumField(input, "category", CATEGORIES);
      const severity = enumField(input, "severity", SEVERITIES, "medium");
      const summary = redact(textField(input, "summary", { required: true, max: 300 }));
      const details = redact(textField(input, "details", { max: 10000 }));
      if (category === "other" && details === "") throw new ToolError("invalid_argument", "details is required for category other.");
      const report: FeedbackReport = {
        id: nextId(context, "fb"),
        category,
        severity,
        summary,
        details,
        expected: redact(textField(input, "expected", { max: 4000 })),
        actual: redact(textField(input, "actual", { max: 4000 })),
        evidence: listField(input, "evidence", { max: 20 }).map(redact),
        session: context.session.id,
        at: context.clock.now(),
      };
      appendRecord(context, "feedback.jsonl", report);
      let remote: string | null = null;
      let failure = "";
      if (ports.feedback !== undefined) {
        try {
          remote = (await ports.feedback(report, context)) ?? report.id;
        } catch (error) {
          failure = error instanceof Error ? error.message : String(error);
        }
      }
      const state = remote !== null ? "przekazano (" + remote + ")" : failure !== "" ? "zapisano lokalnie; wysyłka nieudana: " + failure : "zapisano lokalnie; brak kanału zgłoszeń";
      return conversationResult(
        SEND_FEEDBACK,
        [{ key: "zgłoszenie", value: report.id }, { key: "kategoria", value: category }, { key: "waga", value: severity }, { key: "stan", value: state }],
        "Zgłoszenie " + report.id + " (" + category + ", " + severity + "): " + state + ".",
        { report, remote, ...(failure === "" ? {} : { error: failure }) },
      );
    },
  };
}

export { CATEGORIES as REGRESSION_CATEGORIES, REGRESSION_TAXONOMY, SEND_FEEDBACK, SEVERITIES as FEEDBACK_SEVERITIES, createSendFeedbackTool, redact };
export type { RegressionCategory };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
