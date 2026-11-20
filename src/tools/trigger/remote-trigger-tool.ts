// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
/**
 * Moduł: trigger/remote-trigger-tool
 *
 * Odpowiedzialność: moduł definiuje narzędzie RemoteTrigger, które umożliwia operatorowi tworzenie
 * wyzwalaczy webhook, wyświetlanie ich listy, usuwanie oraz odczyt dziennika uruchomień. Narzędzie
 * deleguje stan do magazynu wyzwalaczy i zwraca wyniki w postaci modelu widoku oraz danych strukturalnych.
 *
 * Zależności: tools/tool (ToolDefinition, ToolError, ToolContext, JsonSchemaObject), view (panel, keyValue, table,
 * viewModel), trigger/keys (resolveTriggerConfig), trigger/store (TriggerStore).
 *
 * Autor: Danaco Official — Danaco Agent
 * Wersja: 1.1.0
 * Licencja: Licencja własnościowa Danaco Official; szczegóły w pliku LICENSE produktu.
 */

import { keyValue, panel, table, viewModel } from "../../view/index.ts";
import type { ViewNode } from "../../view/index.ts";
import { ToolError } from "../tool.ts";
import type { JsonSchemaObject, ToolContext, ToolDefinition, ToolResult } from "../tool.ts";
import { resolveTriggerConfig } from "./keys.ts";
import type { TriggerConfig } from "./keys.ts";
import type { RunLogEntry, TriggerDefinition, TriggerStore } from "./store.ts";

/** Nazwa narzędzia w rejestrze. */
const REMOTE_TRIGGER = "RemoteTrigger";

/** Dopuszczalne działania narzędzia. */
const ACTIONS = ["create", "list", "delete", "log"] as const;

/** Działanie wykonywane przez narzędzie. */
type TriggerAction = (typeof ACTIONS)[number];

/** Domyślna liczba wpisów dziennika zwracanych przez działanie `log`. */
const DEFAULT_LOG_ENTRIES = 20;

/** Schemat wejścia narzędzia RemoteTrigger. */
const INPUT_SCHEMA: JsonSchemaObject = {
  type: "object",
  properties: {
    action: { type: "string", enum: ACTIONS, description: "Operation to perform: create, list, delete or log." },
    name: { type: "string", description: "Unique trigger name (create). Letters, digits, dot, underscore and hyphen, up to 64 characters." },
    prompt: { type: "string", description: "Instruction executed whenever the webhook is called (create)." },
    description: { type: "string", description: "Optional description of the trigger purpose (create)." },
    id: { type: "string", description: "Trigger identifier (delete, log)." },
    limit: { type: "integer", minimum: 1, description: "Maximum number of run log entries returned (log); the default is " + DEFAULT_LOG_ENTRIES + "." },
  },
  required: ["action"],
  additionalProperties: false,
};

/**
 * Buduje adres webhooka wyzwalacza.
 *
 * Gdy skonfigurowano zewnętrzny adres bazowy (DANACO_TRIGGER_PUBLIC_URL), jest on użyty wprost;
 * w przeciwnym razie adres jest wyprowadzany z adresu i portu nasłuchu.
 *
 * @param config Konfiguracja podsystemu wyzwalaczy.
 * @param id Identyfikator wyzwalacza.
 * @returns Pełny adres, na który nadawca kieruje żądania POST.
 */
function webhookUrl(config: TriggerConfig, id: string): string {
  const host = config.listenAddress.includes(":") ? "[" + config.listenAddress + "]" : config.listenAddress;
  const base = config.publicUrl ?? "http://" + host + ":" + config.listenPort;
  return base + config.listenPath + "/" + id;
}

/** Odczytuje wymagane pole tekstowe albo zgłasza błąd `invalid_argument`. */
function requireText(input: Record<string, unknown>, field: string, action: TriggerAction): string {
  const value = input[field];
  if (typeof value !== "string" || value.trim() === "") throw new ToolError("invalid_argument", "field " + field + " is required for action " + action);
  return value;
}

/** Wymaga zgody bramki uprawnień na działanie modyfikujące stan. */
async function requirePermission(context: ToolContext, input: Record<string, unknown>, target: string): Promise<void> {
  const decision = await context.permission({ tool: REMOTE_TRIGGER, sideEffects: "network", input, target });
  if (decision.behavior === "deny") throw new ToolError("permission_denied", decision.reason ?? "Permission denied for " + REMOTE_TRIGGER + ".");
  if (decision.behavior === "ask")
    throw new ToolError("permission_required", decision.reason ?? "Operator approval is required for " + REMOTE_TRIGGER + ".", "Ask the operator to approve the action.");
}

/** Formatuje chwilę w milisekundach epoki jako tekst ISO 8601 albo kreskę dla braku wartości. */
function formatTime(value: number | undefined): string {
  return value === undefined ? "-" : new Date(value).toISOString();
}

/** Buduje wynik z panelu o podanym tytule i węzłach potomnych. */
function resultOf(title: string, children: ViewNode[], data: unknown, text: string): ToolResult {
  return { view: viewModel({ ...panel(REMOTE_TRIGGER + ": " + title), children }), data, text };
}

async function runCreate(store: TriggerStore, input: Record<string, unknown>, context: ToolContext): Promise<ToolResult> {
  const name = requireText(input, "name", "create");
  const prompt = requireText(input, "prompt", "create");
  await requirePermission(context, input, name);
  const description = typeof input["description"] === "string" ? input["description"] : undefined;
  const created = store.create(description === undefined ? { name, prompt } : { name, prompt, description });
  if (!created.ok) throw created.error;
  const url = webhookUrl(resolveTriggerConfig(context.env), created.value.trigger.id);
  const data = { trigger: created.value.trigger, url, secret: created.value.secret };
  const entries = [
    { key: "id", value: created.value.trigger.id },
    { key: "name", value: name },
    { key: "url", value: url },
    { key: "secret", value: created.value.secret, severity: "notice" as const },
  ];
  const text = "Trigger " + name + " created. Id: " + data.trigger.id + ". POST to " + url + " with the secret " + data.secret + " in the x-danaco-trigger-secret header. The secret is shown only once.";
  return resultOf("created", [keyValue(entries)], data, text);
}

function runList(store: TriggerStore): ToolResult {
  const triggers: TriggerDefinition[] = store.list();
  const rows = triggers.map((trigger) => [trigger.id, trigger.name, trigger.fireCount, formatTime(trigger.lastFiredAt)]);
  const columns = [
    { key: "id", label: "Id" },
    { key: "name", label: "Name" },
    { key: "fires", label: "Fires", align: "right" as const },
    { key: "last", label: "Last fired" },
  ];
  const text = triggers.length === 0 ? "No triggers are defined." : triggers.map((trigger) => trigger.id + " " + trigger.name + " fires=" + trigger.fireCount).join("\n");
  return resultOf("list", [table(columns, rows)], { triggers }, text);
}

async function runDelete(store: TriggerStore, input: Record<string, unknown>, context: ToolContext): Promise<ToolResult> {
  const id = requireText(input, "id", "delete");
  await requirePermission(context, input, id);
  if (!store.remove(id)) throw new ToolError("not_found", "trigger " + id + " does not exist");
  return resultOf("deleted", [keyValue([{ key: "id", value: id }])], { id, deleted: true }, "Trigger " + id + " deleted.");
}

function runLog(store: TriggerStore, input: Record<string, unknown>): ToolResult {
  const id = requireText(input, "id", "log");
  const limit = typeof input["limit"] === "number" ? input["limit"] : DEFAULT_LOG_ENTRIES;
  const entries = store.log(id, limit);
  if (!entries.ok) throw entries.error;
  const rows = entries.value.map((entry: RunLogEntry) => [entry.id, formatTime(entry.receivedAt), entry.outcome, entry.detail, entry.payloadBytes]);
  const columns = [
    { key: "id", label: "Run" },
    { key: "received", label: "Received" },
    { key: "outcome", label: "Outcome" },
    { key: "detail", label: "Detail" },
    { key: "bytes", label: "Bytes", align: "right" as const },
  ];
  const text = entries.value.length === 0 ? "The run log is empty." : entries.value.map((entry) => formatTime(entry.receivedAt) + " " + entry.outcome + " " + entry.detail).join("\n");
  return resultOf("log " + id, [table(columns, rows)], { id, entries: entries.value }, text);
}

/**
 * Tworzy definicję narzędzia RemoteTrigger powiązaną z magazynem wyzwalaczy.
 *
 * Działanie `create` zwraca sekret w postaci jawnej tylko w wyniku tego wywołania. Działania `create`
 * i `delete` wymagają zgody bramki uprawnień (efekt uboczny `network`), a działania `list` i `log` jedynie
 * odczytują stan. Błędy walidacji i magazynu są zgłaszane jako {@link ToolError} z kodami
 * `invalid_argument`, `duplicate_name`, `limit_reached` i `not_found`, a odmowa zgody jako
 * `permission_denied` albo `permission_required`.
 *
 * @param store Magazyn wyzwalaczy, na którym operuje narzędzie.
 * @returns Definicja narzędzia gotowa do rejestracji w rejestrze narzędzi.
 */
function createRemoteTriggerTool(store: TriggerStore): ToolDefinition {
  return {
    name: REMOTE_TRIGGER,
    title: "Remote trigger",
    description:
      "Manage webhook triggers. Action create registers a trigger and returns its URL and a one-time secret; list shows triggers; delete removes a trigger; log shows the run log of a trigger.",
    inputSchema: INPUT_SCHEMA,
    sideEffects: "network",
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true },
    async run(input, context): Promise<ToolResult> {
      const action = input["action"] as TriggerAction;
      switch (action) {
        case "create":
          return runCreate(store, input, context);
        case "list":
          return runList(store);
        case "delete":
          return runDelete(store, input, context);
        case "log":
          return runLog(store, input);
      }
    },
  };
}

export { ACTIONS, REMOTE_TRIGGER, createRemoteTriggerTool, webhookUrl };
export type { TriggerAction };

/*
 * Copyright (c) 2026 Danaco Official (Danaco Holding Group Sp. z o.o.). Wszelkie prawa zastrzeżone.
 * Oprogramowanie objęte licencją własnościową; kopiowanie, modyfikowanie i rozpowszechnianie
 * bez pisemnej zgody Danaco Official jest zabronione.
 * Wsparcie: support@danaco-group.pl
 * Koniec pliku: trigger/remote-trigger-tool
 */

// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe produktu Danaco Code udostępniane na warunkach licencji własnościowej;
// redystrybucja oraz modyfikacja bez pisemnej zgody podmiotu uprawnionego są zabronione.
// Wsparcie: support@danaco-group.pl.
// Koniec pliku.
