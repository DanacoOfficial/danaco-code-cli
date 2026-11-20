// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Narzędzia EnterWorktree i ExitWorktree: tworzenie i wejście w odizolowane drzewo robocze git oraz
// wyjście z niego (zachowaj albo usuń). Narzędzia walidują wejście i zlecają operację portowi
// sterownika drzew roboczych, który wstrzykuje integrator; bez portu zwracają błąd niedostępności.

import { keyValue, panel, viewModel } from "../../view/index.ts";
import type { KeyValueEntry, ViewNode } from "../../view/index.ts";
import { ToolError } from "../tool.ts";
import type { JsonSchemaObject, ToolContext, ToolDefinition, ToolResult } from "../tool.ts";

const ENTER_WORKTREE = "EnterWorktree";
const EXIT_WORKTREE = "ExitWorktree";

/** Działanie przy wyjściu: zachowanie albo usunięcie drzewa i gałęzi. */
type ExitAction = "keep" | "remove";

const EXIT_ACTIONS: readonly ExitAction[] = ["keep", "remove"];

/** Żądanie wejścia: nowa nazwa albo ścieżka istniejącego drzewa (wzajemnie wykluczające). */
interface EnterRequest {
  readonly name?: string;
  readonly path?: string;
}

/** Żądanie wyjścia: działanie i zgoda na porzucenie zmian. */
interface ExitRequest {
  readonly action: ExitAction;
  readonly discardChanges: boolean;
}

/** Wynik operacji drzewa roboczego z portu sterownika. */
interface WorktreeResult {
  readonly ok: boolean;
  readonly message: string;
  readonly path?: string;
  readonly branch?: string;
  readonly tmuxSession?: string;
  readonly needsConfirmation?: boolean;
  readonly changes?: readonly string[];
}

/** Port sterownika drzew roboczych: wejście i wyjście. */
interface WorktreeController {
  enterWorktree(request: EnterRequest, context: ToolContext): Promise<WorktreeResult>;
  exitWorktree(request: ExitRequest, context: ToolContext): Promise<WorktreeResult>;
}

/** Zależności narzędzi; `controller` wstrzykuje integrator. */
interface WorktreeToolsDeps {
  controller?: WorktreeController;
}

/** Wzorzec nazwy drzewa: segmenty po „/” złożone z liter, cyfr, kropek, podkreśleń i myślników. */
const NAME_PATTERN = /^[A-Za-z0-9._-]+(\/[A-Za-z0-9._-]+)*$/;
/** Największa długość nazwy drzewa zgodna z referencją. */
const NAME_MAX = 64;

const ENTER_DESCRIPTION = `Tworzy odizolowane drzewo robocze git na nowej gałęzi i przełącza sesję do niego, albo wchodzi w istniejące drzewo.

# Instrukcje
- name nadaje nazwę nowemu drzewu (segmenty po „/” z liter, cyfr, kropek, podkreśleń i myślników; do ${NAME_MAX} znaków); bez name i path nazwa jest losowa.
- path wchodzi w istniejące drzewo zamiast tworzyć nowe; name i path wykluczają się wzajemnie.
- Z drzewa wychodzi się narzędziem ExitWorktree (zachowaj albo usuń).

NIE należy używać do zwykłej zmiany gałęzi; do tego służą polecenia git. Narzędzia należy użyć wyłącznie, gdy wprost zażądano pracy w drzewie roboczym.

Przykład: name „fix-login”.`;

const EXIT_DESCRIPTION = `Wychodzi z drzewa roboczego utworzonego przez EnterWorktree i wraca do pierwotnego katalogu roboczego.

# Instrukcje
- action „keep” zostawia drzewo i gałąź na dysku; „remove” usuwa drzewo i jego gałąź.
- discard_changes jest wymagane (true) przy „remove”, gdy drzewo ma niezatwierdzone pliki albo rewizje spoza gałęzi pierwotnej; inaczej usunięcie jest odrzucane z listą zmian.
- Wywołane poza sesją z drzewem nie robi nic.

NIE należy usuwać drzewa z niezapisaną pracą bez potwierdzenia użytkownika.

Przykład: action „keep”.`;

/** Schemat wejścia EnterWorktree. */
const ENTER_SCHEMA: JsonSchemaObject = {
  type: "object",
  properties: {
    name: { type: "string", maxLength: NAME_MAX, description: "Nazwa nowego drzewa roboczego; wyklucza path. Domyślnie losowa." },
    path: { type: "string", description: "Ścieżka istniejącego drzewa do wejścia; wyklucza name. Domyślnie brak." },
  },
  additionalProperties: false,
};

/** Schemat wejścia ExitWorktree. */
const EXIT_SCHEMA: JsonSchemaObject = {
  type: "object",
  properties: {
    action: { type: "string", enum: [...EXIT_ACTIONS], description: "„keep” zostawia drzewo i gałąź; „remove” usuwa oba." },
    discard_changes: { type: "boolean", description: "Wymagane true przy „remove”, gdy drzewo ma niezapisane zmiany. Domyślnie false." },
  },
  required: ["action"],
  additionalProperties: false,
};

/** Przycięty napis albo pusty napis dla braku wartości. */
function textOf(value: unknown): string {
  return value === undefined || value === null ? "" : String(value).trim();
}

/** Składa żądanie wejścia, sprawdzając wykluczanie name/path i wzorzec nazwy. */
function parseEnter(input: Record<string, unknown>): EnterRequest {
  const name = textOf(input["name"]);
  const path = textOf(input["path"]);
  if (name !== "" && path !== "") throw new ToolError("invalid_argument", "name and path are mutually exclusive.");
  if (name !== "") {
    if (name.length > NAME_MAX) throw new ToolError("invalid_argument", "name may have up to " + NAME_MAX + " characters.");
    if (!NAME_PATTERN.test(name)) throw new ToolError("invalid_argument", "name may contain only letters, digits, dots, underscores and dashes in \"/\"-separated segments.");
    return { name };
  }
  if (path !== "") return { path };
  return {};
}

/** Składa żądanie wyjścia z działaniem i flagą porzucenia zmian. */
function parseExit(input: Record<string, unknown>): ExitRequest {
  const action = input["action"];
  if (action !== "keep" && action !== "remove") throw new ToolError("invalid_argument", "action must be \"keep\" or \"remove\".");
  const discard = input["discard_changes"];
  if (discard !== undefined && typeof discard !== "boolean") throw new ToolError("invalid_argument", "discard_changes must be a boolean.");
  return { action, discardChanges: discard === true };
}

/** Pyta bramkę o zgodę; odmowa i pytanie bez zgody kończą się błędem narzędzia. */
async function requirePermission(context: ToolContext, name: string, input: Record<string, unknown>, target: string): Promise<void> {
  const decision = await context.permission({ tool: name, sideEffects: "exec", input, target });
  if (decision.behavior === "deny") throw new ToolError("permission_denied", decision.reason ?? "Permission denied for " + name + ".");
  if (decision.behavior === "ask") throw new ToolError("permission_required", decision.reason ?? "Operator approval is required for " + name + ".", "Ask the operator to approve the action.");
}

/** Buduje widok wyniku operacji drzewa roboczego. */
function resultView(title: string, result: WorktreeResult): ViewNode {
  const entries: KeyValueEntry[] = [{ key: "message", value: result.message }];
  if (result.path !== undefined) entries.push({ key: "path", value: result.path });
  if (result.branch !== undefined) entries.push({ key: "branch", value: result.branch });
  if (result.tmuxSession !== undefined) entries.push({ key: "tmuxSession", value: result.tmuxSession });
  return { ...panel(title), children: [keyValue(entries)] };
}

/** Zwraca wynik narzędzia; odrzucenie z powodu zmian oddaje jako błąd z listą zmian. */
function worktreeResult(name: string, result: WorktreeResult): ToolResult {
  if (!result.ok) {
    const detail = result.needsConfirmation === true && result.changes !== undefined && result.changes.length > 0 ? " Uncommitted changes: " + result.changes.join(", ") + "." : "";
    throw new ToolError(result.needsConfirmation === true ? "confirmation_required" : "invalid_state", result.message + detail);
  }
  const data = { message: result.message, path: result.path ?? null, branch: result.branch ?? null };
  return { view: viewModel(resultView(name, result)), data, text: name + ": " + result.message };
}

/** Zgłasza błąd braku sterownika drzew roboczych. */
function requireController(deps: WorktreeToolsDeps): WorktreeController {
  if (deps.controller === undefined) throw new ToolError("unavailable", "Worktree operations are not available in this session.");
  return deps.controller;
}

/** Tworzy definicję narzędzia EnterWorktree. */
function createEnterWorktreeTool(deps: WorktreeToolsDeps = {}): ToolDefinition {
  return {
    name: ENTER_WORKTREE,
    title: "Wejście w drzewo robocze",
    description: ENTER_DESCRIPTION,
    inputSchema: ENTER_SCHEMA,
    sideEffects: "exec",
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    async run(input, context): Promise<ToolResult> {
      const request = parseEnter(input);
      const controller = requireController(deps);
      await requirePermission(context, ENTER_WORKTREE, input, request.path ?? request.name ?? "new");
      return worktreeResult(ENTER_WORKTREE, await controller.enterWorktree(request, context));
    },
  };
}

/** Tworzy definicję narzędzia ExitWorktree. */
function createExitWorktreeTool(deps: WorktreeToolsDeps = {}): ToolDefinition {
  return {
    name: EXIT_WORKTREE,
    title: "Wyjście z drzewa roboczego",
    description: EXIT_DESCRIPTION,
    inputSchema: EXIT_SCHEMA,
    sideEffects: "exec",
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false },
    async run(input, context): Promise<ToolResult> {
      const request = parseExit(input);
      const controller = requireController(deps);
      await requirePermission(context, EXIT_WORKTREE, input, request.action);
      return worktreeResult(EXIT_WORKTREE, await controller.exitWorktree(request, context));
    },
  };
}

const WORKTREE_TOOLS: readonly ToolDefinition[] = [createEnterWorktreeTool(), createExitWorktreeTool()];

export { ENTER_WORKTREE, EXIT_WORKTREE, ENTER_DESCRIPTION, EXIT_DESCRIPTION, ENTER_SCHEMA, EXIT_SCHEMA, EXIT_ACTIONS, createEnterWorktreeTool, createExitWorktreeTool, parseEnter, parseExit, WORKTREE_TOOLS };
export type { ExitAction, EnterRequest, ExitRequest, WorktreeResult, WorktreeController, WorktreeToolsDeps };
