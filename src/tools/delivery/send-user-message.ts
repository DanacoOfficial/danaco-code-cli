// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
/**
 * ============================================================================
 *  Danaco Code — narzędzie SendUserMessage
 * ----------------------------------------------------------------------------
 *  Moduł:          delivery/send-user-message
 *  Odpowiedzialność:
 *                  Udostępnia narzędzie, za pomocą którego agent przekazuje
 *                  użytkownikowi sformatowaną wiadomość. Narzędzie waliduje
 *                  treść wobec limitu z konfiguracji DANACO_*, buduje widok
 *                  wiadomości z opcjonalnym tytułem i poziomem ważności oraz
 *                  zwraca tekst potwierdzenia dla modelu.
 *  Zależności:     tool (ToolDefinition, ToolError), view (budowniczowie
 *                  widoków), delivery/config.
 *  Autor:          Danaco Official — Danaco Agent
 *  Wersja:         1.1.0
 *  Licencja:       własnościowa (© Danaco Holding Group Sp. z o.o.)
 * ============================================================================
 */

import { markdown, panel, viewModel } from "../../view/index.ts";
import type { ViewNode } from "../../view/index.ts";
import { ToolError } from "../tool.ts";
import type { JsonSchemaObject, ToolContext, ToolDefinition, ToolResult } from "../tool.ts";
import { resolveDeliveryConfig } from "./config.ts";

/** Nazwa narzędzia wysyłającego wiadomość do użytkownika. */
const SEND_USER_MESSAGE = "SendUserMessage";

/** Poziom ważności wiadomości, odwzorowany na oznaczenie widoku. */
type MessageSeverity = "info" | "notice" | "warning" | "success";

/** Format treści wiadomości: Markdown albo zwykły tekst. */
type MessageFormat = "markdown" | "plain";

/** Dopuszczalne poziomy ważności wiadomości. */
const MESSAGE_SEVERITIES: readonly MessageSeverity[] = ["info", "notice", "warning", "success"];

/** Dopuszczalne formaty treści wiadomości. */
const MESSAGE_FORMATS: readonly MessageFormat[] = ["markdown", "plain"];

/** Największa dozwolona długość tytułu wiadomości w znakach. */
const TITLE_MAX = 120;

/** Domyślny tytuł widoku, gdy wywołanie nie określa tytułu. */
const DEFAULT_TITLE = "Wiadomość";

/** Opis narzędzia przekazywany modelowi. */
const SEND_USER_MESSAGE_DESCRIPTION = `Przekazuje użytkownikowi sformatowaną wiadomość, która zostaje wyświetlona w interfejsie Code CLI.

# Instrukcje
- message zawiera treść wiadomości; domyślnym formatem jest Markdown, a format plain wyświetla treść bez formatowania.
- title jest opcjonalnym tytułem do ${TITLE_MAX} znaków.
- severity (info, notice, warning, success) określa wyróżnienie wiadomości w interfejsie.
- Długość treści jest ograniczona wartością zmiennej DANACO_DELIVERY_MAX_MESSAGE_CHARS.

Narzędzie służy do przekazania użytkownikowi wyniku lub informacji wymagającej jego uwagi; nie zastępuje odpowiedzi końcowej.`;

/** Schemat wejścia narzędzia SendUserMessage. */
const SEND_USER_MESSAGE_SCHEMA: JsonSchemaObject = {
  type: "object",
  properties: {
    message: { type: "string", minLength: 1, description: "Treść wiadomości dla użytkownika." },
    title: { type: "string", maxLength: TITLE_MAX, description: "Tytuł wiadomości. Domyślnie „" + DEFAULT_TITLE + "”." },
    severity: { type: "string", enum: [...MESSAGE_SEVERITIES], description: "Poziom ważności: info, notice, warning albo success. Domyślnie info." },
    format: { type: "string", enum: [...MESSAGE_FORMATS], description: "Format treści: markdown albo plain. Domyślnie markdown." },
  },
  required: ["message"],
  additionalProperties: false,
};

/** Wiadomość po walidacji wejścia. */
interface ParsedMessage {
  /** Treść wiadomości po przycięciu białych znaków. */
  readonly message: string;
  /** Tytuł wiadomości. */
  readonly title: string;
  /** Poziom ważności. */
  readonly severity: MessageSeverity;
  /** Format treści. */
  readonly format: MessageFormat;
}

/**
 * Wybiera z listy dopuszczalnych wartości tę, którą podano w wejściu.
 *
 * @param value    Wartość z wejścia.
 * @param allowed  Lista dopuszczalnych wartości.
 * @param fallback Wartość stosowana przy braku wartości w wejściu.
 * @param field    Nazwa pola używana w komunikacie błędu.
 * @returns        Wybrana wartość.
 * @throws ToolError z kodem `invalid_argument`, gdy wartość nie należy do listy.
 */
function pick<T extends string>(value: unknown, allowed: readonly T[], fallback: T, field: string): T {
  if (value === undefined) return fallback;
  const found = allowed.find((item) => item === value);
  if (found === undefined) throw new ToolError("invalid_argument", field + " must be one of " + allowed.join(", ") + ".");
  return found;
}

/**
 * Waliduje wejście narzędzia i składa wiadomość.
 *
 * @param input    Wejście wywołania.
 * @param maxChars Największa dozwolona liczba znaków treści.
 * @returns        Wiadomość po walidacji.
 * @throws ToolError z kodem `invalid_argument`, gdy treść jest pusta, za długa albo pole ma niedozwoloną wartość.
 */
function parseMessage(input: Record<string, unknown>, maxChars: number): ParsedMessage {
  const rawMessage = input["message"];
  if (typeof rawMessage !== "string" || rawMessage.trim() === "") throw new ToolError("invalid_argument", "message must be a non-empty string.");
  const message = rawMessage.trim();
  if (message.length > maxChars)
    throw new ToolError("invalid_argument", "message has " + message.length + " characters; the limit is " + maxChars + ".", "Shorten the message or raise DANACO_DELIVERY_MAX_MESSAGE_CHARS.");
  const rawTitle = input["title"];
  if (rawTitle !== undefined && typeof rawTitle !== "string") throw new ToolError("invalid_argument", "title must be a string.");
  const title = (rawTitle ?? "").trim().slice(0, TITLE_MAX);
  return {
    message,
    title: title === "" ? DEFAULT_TITLE : title,
    severity: pick(input["severity"], MESSAGE_SEVERITIES, "info", "severity"),
    format: pick(input["format"], MESSAGE_FORMATS, "markdown", "format"),
  };
}

/**
 * Buduje widok wiadomości: panel z tytułem i oznaczeniem ważności, zawierający treść w wybranym formacie.
 *
 * @param parsed Wiadomość po walidacji.
 * @returns      Węzeł widoku do wyświetlenia w interfejsie.
 */
function messageView(parsed: ParsedMessage): ViewNode {
  const base = parsed.format === "plain" ? panel(parsed.title, parsed.message) : { ...panel(parsed.title), children: [markdown(parsed.message)] };
  return parsed.severity === "info" ? base : { ...base, severity: parsed.severity };
}

/**
 * Tworzy definicję narzędzia SendUserMessage. Narzędzie nie zmienia plików ani stanu zewnętrznego,
 * dlatego kontrola uprawnień rozstrzyga o nim przed wywołaniem.
 *
 * @returns Definicja narzędzia gotowa do rejestracji.
 */
function createSendUserMessageTool(): ToolDefinition {
  return {
    name: SEND_USER_MESSAGE,
    title: "Wiadomość dla użytkownika",
    description: SEND_USER_MESSAGE_DESCRIPTION,
    inputSchema: SEND_USER_MESSAGE_SCHEMA,
    sideEffects: "read",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    async run(input, context: ToolContext): Promise<ToolResult> {
      const config = resolveDeliveryConfig(context.env, context.cwd, context.session.dir);
      const parsed = parseMessage(input, config.maxMessageChars);
      const data = { delivered: true, characters: parsed.message.length, format: parsed.format, severity: parsed.severity };
      return {
        view: viewModel(messageView(parsed)),
        data,
        text: SEND_USER_MESSAGE + ": delivered a message of " + parsed.message.length + " characters.",
      };
    },
  };
}

export { SEND_USER_MESSAGE, SEND_USER_MESSAGE_DESCRIPTION, SEND_USER_MESSAGE_SCHEMA, MESSAGE_FORMATS, MESSAGE_SEVERITIES, createSendUserMessageTool, parseMessage };
export type { MessageFormat, MessageSeverity, ParsedMessage };

/**
 * ============================================================================
 *  (c) 2026 Danaco Official [Danaco Holding Group Sp. z o.o.].
 *  Wszelkie prawa zastrzeżone. Oprogramowanie własnościowe i poufne.
 *  Wsparcie: support@danaco-group.pl
 *  Danaco Code 1.1.0 — koniec pliku.
 * ============================================================================
 */

// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe produktu Danaco Code udostępniane na warunkach licencji własnościowej;
// redystrybucja oraz modyfikacja bez pisemnej zgody podmiotu uprawnionego są zabronione.
// Wsparcie: support@danaco-group.pl.
// Koniec pliku.
