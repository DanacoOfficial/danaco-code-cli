// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
/**
 * ============================================================================
 *  Danaco Code — narzędzia SendFile i SendUserFile
 * ----------------------------------------------------------------------------
 *  Moduł:          delivery/send-file
 *  Odpowiedzialność:
 *                  Udostępnia narzędzia dostarczające użytkownikowi plik.
 *                  SendFile dostarcza plik z opcjonalnym opisem, a SendUserFile
 *                  dodatkowo przekazuje towarzyszącą wiadomość. Oba narzędzia
 *                  stosują wspólną procedurę: weryfikację polityki dostępu,
 *                  uzyskanie zgody, dostarczenie przez transport oraz budowę
 *                  widoku i potwierdzenia.
 *  Zależności:     tool (ToolDefinition, ToolError), view (budowniczowie
 *                  widoków), delivery/config, delivery/policy,
 *                  delivery/transport.
 *  Autor:          Danaco Official — Danaco Agent
 *  Wersja:         1.1.0
 *  Licencja:       własnościowa (© Danaco Holding Group Sp. z o.o.)
 * ============================================================================
 */

import { keyValue, markdown, panel, viewModel } from "../../view/index.ts";
import type { KeyValueEntry, ViewNode } from "../../view/index.ts";
import { ToolError } from "../tool.ts";
import type { JsonSchemaObject, ToolContext, ToolDefinition, ToolResult } from "../tool.ts";
import { resolveDeliveryConfig } from "./config.ts";
import { deliveredName, resolveDeliverable } from "./policy.ts";
import { selectTransport } from "./transport.ts";
import type { DeliveryReceipt, FileTransport, RemoteUploader } from "./transport.ts";

/** Nazwa narzędzia dostarczającego plik. */
const SEND_FILE = "SendFile";

/** Nazwa narzędzia dostarczającego plik wraz z wiadomością dla użytkownika. */
const SEND_USER_FILE = "SendUserFile";

/** Największa dozwolona długość opisu pliku i wiadomości towarzyszącej w znakach. */
const TEXT_MAX = 2000;

/** Zależności narzędzi dostarczania plików; wartości nieustawione są wyznaczane z konfiguracji. */
interface SendFileDeps {
  /** Transport wstrzyknięty przez hosta; ma pierwszeństwo przed wyborem według trybu konfiguracji. */
  readonly transport?: FileTransport;
  /** Odbiorca zdalny używany, gdy konfiguracja wskazuje tryb `remote`, a transport nie został wstrzyknięty. */
  readonly uploader?: RemoteUploader;
}

/** Opis narzędzia SendFile przekazywany modelowi. */
const SEND_FILE_DESCRIPTION = `Dostarcza użytkownikowi plik z dozwolonego katalogu.

# Instrukcje
- path wskazuje plik istniejący w jednym z katalogów wymienionych w zmiennej DANACO_DELIVERY_DIRS (domyślnie katalog roboczy); ścieżka może być bezwzględna albo względna wobec katalogu roboczego.
- name jest opcjonalną nazwą, pod którą plik zostanie dostarczony; składowe ścieżki są odrzucane.
- description jest opcjonalnym opisem zawartości pliku.
- Rozmiar pliku jest ograniczony wartością zmiennej DANACO_DELIVERY_MAX_BYTES.
- Dostarczenie wymaga zgody; sposób przekazania zależy od trybu DANACO_DELIVERY_MODE (local albo remote).`;

/** Opis narzędzia SendUserFile przekazywany modelowi. */
const SEND_USER_FILE_DESCRIPTION = `Dostarcza użytkownikowi plik z dozwolonego katalogu razem z wiadomością towarzyszącą.

# Instrukcje
- file_path wskazuje plik istniejący w jednym z katalogów wymienionych w zmiennej DANACO_DELIVERY_DIRS (domyślnie katalog roboczy).
- message jest wiadomością wyświetlaną użytkownikowi obok pliku; domyślnym formatem jest Markdown.
- name jest opcjonalną nazwą, pod którą plik zostanie dostarczony.
- Zasady rozmiaru, zgody i trybu transportu są takie same jak w narzędziu SendFile.`;

/** Schemat wejścia narzędzia SendFile. */
const SEND_FILE_SCHEMA: JsonSchemaObject = {
  type: "object",
  properties: {
    path: { type: "string", minLength: 1, description: "Ścieżka pliku do dostarczenia, bezwzględna albo względna wobec katalogu roboczego." },
    name: { type: "string", maxLength: 255, description: "Nazwa pliku u odbiorcy. Domyślnie nazwa pliku źródłowego." },
    description: { type: "string", maxLength: TEXT_MAX, description: "Opis zawartości pliku. Domyślnie brak." },
  },
  required: ["path"],
  additionalProperties: false,
};

/** Schemat wejścia narzędzia SendUserFile. */
const SEND_USER_FILE_SCHEMA: JsonSchemaObject = {
  type: "object",
  properties: {
    file_path: { type: "string", minLength: 1, description: "Ścieżka pliku do dostarczenia, bezwzględna albo względna wobec katalogu roboczego." },
    message: { type: "string", minLength: 1, maxLength: TEXT_MAX, description: "Wiadomość dla użytkownika wyświetlana obok pliku." },
    name: { type: "string", maxLength: 255, description: "Nazwa pliku u odbiorcy. Domyślnie nazwa pliku źródłowego." },
  },
  required: ["file_path", "message"],
  additionalProperties: false,
};

/** Wywołanie dostarczenia pliku po walidacji wejścia. */
interface FileRequest {
  /** Ścieżka pliku podana przez wywołującego. */
  readonly path: string;
  /** Nazwa żądana u odbiorcy; brak oznacza nazwę źródłową. */
  readonly name?: string;
  /** Opis pliku albo wiadomość towarzysząca. */
  readonly note?: string;
}

/**
 * Odczytuje z wejścia pole tekstowe.
 *
 * @param input    Wejście wywołania.
 * @param field    Nazwa pola.
 * @param required Określa, czy pole jest wymagane.
 * @returns        Przycięta wartość pola; `undefined`, gdy pole opcjonalne jest nieobecne albo puste.
 * @throws ToolError z kodem `invalid_argument`, gdy pole ma niepoprawny typ, przekracza limit długości albo brakuje pola wymaganego.
 */
function textField(input: Record<string, unknown>, field: string, required: boolean): string | undefined {
  const value = input[field];
  if (value === undefined) {
    if (required) throw new ToolError("invalid_argument", field + " is required.");
    return undefined;
  }
  if (typeof value !== "string") throw new ToolError("invalid_argument", field + " must be a string.");
  const text = value.trim();
  if (text === "" && required) throw new ToolError("invalid_argument", field + " must be a non-empty string.");
  if (text.length > TEXT_MAX) throw new ToolError("invalid_argument", field + " must have at most " + TEXT_MAX + " characters.");
  return text === "" ? undefined : text;
}

/**
 * Formatuje rozmiar w bajtach do postaci czytelnej dla użytkownika.
 *
 * @param bytes Rozmiar w bajtach.
 * @returns     Rozmiar z jednostką B, KiB albo MiB.
 */
function formatSize(bytes: number): string {
  if (bytes < 1024) return bytes + " B";
  if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + " KiB";
  return (bytes / (1024 * 1024)).toFixed(1) + " MiB";
}

/**
 * Buduje widok potwierdzenia dostarczenia pliku.
 *
 * @param title   Tytuł widoku.
 * @param name    Nazwa pliku u odbiorcy.
 * @param receipt Potwierdzenie transportu.
 * @param note    Opis pliku albo wiadomość towarzysząca.
 * @param isMessage Określa, czy notatka jest wiadomością (wyświetlaną jako Markdown) czy opisem pliku.
 * @returns       Węzeł widoku do wyświetlenia w interfejsie.
 */
function deliveryView(title: string, name: string, receipt: DeliveryReceipt, note: string | undefined, isMessage: boolean): ViewNode {
  const entries: KeyValueEntry[] = [
    { key: "plik", value: name },
    { key: "rozmiar", value: formatSize(receipt.bytes) },
    { key: "tryb", value: receipt.mode },
    { key: "lokalizacja", value: receipt.location },
  ];
  if (note !== undefined && !isMessage) entries.push({ key: "opis", value: note });
  const children: ViewNode[] = [keyValue(entries)];
  if (note !== undefined && isMessage) children.unshift(markdown(note));
  return { ...panel(title), severity: "success", children };
}

/**
 * Wykonuje wspólną procedurę dostarczenia pliku: polityka dostępu, zgoda, transport, widok.
 *
 * @param tool    Nazwa narzędzia wykonującego dostarczenie.
 * @param request Wywołanie po walidacji wejścia.
 * @param context Kontekst wywołania narzędzia.
 * @param deps    Zależności narzędzia.
 * @param message Określa, czy notatka jest wiadomością towarzyszącą.
 * @returns       Wynik narzędzia z widokiem, danymi i tekstem potwierdzenia.
 * @throws ToolError z kodem polityki dostępu, `permission`, `aborted`, `transport_unavailable` albo `delivery_failed`.
 */
async function performDelivery(tool: string, request: FileRequest, context: ToolContext, deps: SendFileDeps, message: boolean): Promise<ToolResult> {
  const config = resolveDeliveryConfig(context.env, context.cwd, context.session.dir);
  const source = await resolveDeliverable(request.path, config, context.cwd);
  const transport = selectTransport(config, deps.transport, deps.uploader);
  const decision = await context.permission({
    tool,
    sideEffects: "write",
    input: { path: request.path, ...(request.name !== undefined ? { name: request.name } : {}) },
    target: source.path,
  });
  if (decision.behavior !== "allow")
    throw new ToolError(
      "permission",
      (decision.behavior === "deny" ? "Permission denied for " : "Operator confirmation required for ") + tool + (decision.reason ? ": " + decision.reason : "."),
      "Ask the operator to allow this call.",
    );
  if (context.signal.aborted) throw new ToolError("aborted", "Delivery was cancelled before it started.");
  const name = deliveredName(request.name, source.name);
  const receipt = await transport.deliver({
    source,
    name,
    sessionId: context.session.id,
    signal: context.signal,
    ...(!message && request.note !== undefined ? { description: request.note } : {}),
  });
  const data = { delivered: true, name, bytes: receipt.bytes, mode: receipt.mode, location: receipt.location };
  return {
    view: viewModel(deliveryView(tool === SEND_FILE ? "Dostarczono plik" : "Plik dla użytkownika", name, receipt, request.note, message)),
    data,
    text: tool + ": delivered " + name + " (" + receipt.bytes + " bytes) via " + receipt.mode + " transport to " + receipt.location + ".",
  };
}

/**
 * Tworzy definicję narzędzia SendFile. Narzędzie kopiuje albo przekazuje plik, więc samo zgłasza prośbę
 * o zgodę z oznaczeniem skutków zapisu i ścieżką pliku jako celem.
 *
 * @param deps Zależności narzędzia; domyślnie transport wynika z konfiguracji.
 * @returns    Definicja narzędzia gotowa do rejestracji.
 */
function createSendFileTool(deps: SendFileDeps = {}): ToolDefinition {
  return {
    name: SEND_FILE,
    title: "Dostarczenie pliku",
    description: SEND_FILE_DESCRIPTION,
    inputSchema: SEND_FILE_SCHEMA,
    sideEffects: "write",
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    async run(input, context: ToolContext): Promise<ToolResult> {
      const path = textField(input, "path", true);
      const name = textField(input, "name", false);
      const note = textField(input, "description", false);
      return performDelivery(SEND_FILE, { path: path ?? "", ...(name !== undefined ? { name } : {}), ...(note !== undefined ? { note } : {}) }, context, deps, false);
    },
  };
}

/**
 * Tworzy definicję narzędzia SendUserFile. Narzędzie dostarcza plik razem z wiadomością dla użytkownika
 * i stosuje te same zasady dostępu, zgody oraz transportu co SendFile.
 *
 * @param deps Zależności narzędzia; domyślnie transport wynika z konfiguracji.
 * @returns    Definicja narzędzia gotowa do rejestracji.
 */
function createSendUserFileTool(deps: SendFileDeps = {}): ToolDefinition {
  return {
    name: SEND_USER_FILE,
    title: "Plik dla użytkownika",
    description: SEND_USER_FILE_DESCRIPTION,
    inputSchema: SEND_USER_FILE_SCHEMA,
    sideEffects: "write",
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    async run(input, context: ToolContext): Promise<ToolResult> {
      const path = textField(input, "file_path", true);
      const message = textField(input, "message", true);
      const name = textField(input, "name", false);
      return performDelivery(
        SEND_USER_FILE,
        { path: path ?? "", ...(name !== undefined ? { name } : {}), ...(message !== undefined ? { note: message } : {}) },
        context,
        deps,
        true,
      );
    },
  };
}

export { SEND_FILE, SEND_FILE_DESCRIPTION, SEND_FILE_SCHEMA, SEND_USER_FILE, SEND_USER_FILE_DESCRIPTION, SEND_USER_FILE_SCHEMA, createSendFileTool, createSendUserFileTool };
export type { SendFileDeps };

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
