// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł: narzędzie SessionPolicy Code CLI.
// Odpowiedzialność: moduł definiuje narzędzie, które przewiduje rozstrzygnięcia kolejnych warstw kontroli uprawnień
// dla planowanego wywołania narzędzia, bez jego wykonywania i bez zapisu zgody.
// Zależności: moduł korzysta z rdzenia narzędzi, z modułu bezpieczeństwa, z modułów common i profile programu sesji,
// z modułu access programu przestrzeni roboczej oraz z modułu node:crypto.

import { createHash } from "node:crypto";
import { ToolError, defineCommandTool, findWaitingCommand } from "../../core/index.ts";
import type { JsonSchemaProperty, PermissionDecision, PermissionRequest, SideEffects, ToolContext, ToolResult } from "../../core/index.ts";
import { DESTRUCTIVE_COMMAND_PATTERNS } from "../../safety/index.ts";
import { FORMAT_PROPERTY, isRecord, optionalService, render, textOf } from "./common.ts";
import { builtinProfile, commandDialect, inspectPlannedCommand, isWithin, plannedPaths, readWriteScope, resolvePath, stringsOf } from "./profile.ts";
import type { PlannedPath, ToolProfile } from "./profile.ts";
import { createWorkspaceAccess } from "../workspace/access.ts";
import type { WorkspaceAccess } from "../workspace/access.ts";

/** Rozstrzygnięcie kontroli uprawnień: zezwolenie, pytanie albo odmowa. */
type Verdict = "allow" | "ask" | "deny";
/** Nazwa warstwy kontroli uprawnień: rejestr, oczekiwanie, strażnik, zakres, przestrzeń robocza, polecenie, haki albo uprawnienia. */
type LayerName = "registry" | "waiting" | "guard" | "scope" | "workspace" | "command" | "hooks" | "permission";

/** Ocena jednej warstwy; `unknown` oznacza brak danych do przewidzenia decyzji. */
interface LayerResult {
  layer: LayerName;
  verdict: Verdict | "unknown";
  detail: string;
}

/** Planowane wywołanie narzędzia: nazwa narzędzia, dane wejściowe i pozostałe dane. */
interface PlannedCall {
  tool: string;
  input: Record<string, unknown>;
  cwd: string;
}

/** Usługa `tools`: opis narzędzia z rejestru i naruszenia schematu wejścia; `null` dla nazwy nieznanej. */
interface ToolCatalog {
  describe(name: string, input: Record<string, unknown>): { sideEffects: SideEffects; problems?: readonly string[] } | null;
}

/** Ustalenie reguły haka dla planowanego wywołania: reguła, rozstrzygnięcie i pozostałe dane. */
interface HookFinding {
  rule: string;
  decision: "allow" | "ask" | "deny" | "context" | "warn";
  reason?: string;
  /** Reguła w trybie obserwacji: zapisuje zdarzenie, nie blokuje wywołania. */
  observe?: boolean;
}

/** Usługa `hooks`: ocena reguł hooków dla planowanego wywołania bez jego wykonania. */
interface HookPreview {
  preview(call: PlannedCall): readonly HookFinding[] | Promise<readonly HookFinding[]>;
}

/** Usługa `permissions`: rozstrzygnięcie kontroli uprawnień bez pytania Operatora i bez zapisu zgody. */
interface PermissionPreview {
  preview(request: PermissionRequest): PermissionDecision | Promise<PermissionDecision>;
}

/** Przewidywanie rozstrzygnięć dla planowanego wywołania: narzędzie, skutki uboczne, wyniki warstw i rozstrzygnięcie końcowe. */
interface Prediction {
  tool: string;
  effects: SideEffects;
  verdict: Verdict;
  /** Czy każda warstwa została oceniona; wartość `false` oznacza werdykt częściowy. */
  complete: boolean;
  layers: LayerResult[];
}

const LAYER_LABEL: Record<LayerName, string> = {
  registry: "rejestr narzędzi",
  waiting: "polecenie czekające",
  guard: "strażnica ścieżek",
  scope: "zakres zapisu",
  workspace: "przestrzeń robocza",
  command: "polecenie zmieniające pliki",
  hooks: "hooki",
  permission: "uprawnienia",
};
const MAX_LISTED = 4;

const SHARED: Record<string, JsonSchemaProperty> = {
  write_scope: {
    type: "array",
    items: { type: "string", minLength: 1, maxLength: 4096 },
    maxItems: 64,
    description: "Katalogi dozwolone do zapisu przyjęte w ocenie; pusta lista oznacza brak ograniczenia. Domyślnie zakres bieżącego agenta ze środowiska.",
  },
  cwd: { type: "string", minLength: 1, maxLength: 4096, description: "Katalog, względem którego rozwiązywane są ścieżki względne. Domyślnie katalog roboczy sesji." },
  format: FORMAT_PROPERTY,
};

const CALL_PROPERTIES: Record<string, JsonSchemaProperty> = {
  tool: { type: "string", pattern: "^[A-Z][A-Za-z0-9]*$", maxLength: 64, description: "Nazwa narzędzia planowanego wywołania. Domyślnie brak (wymagany)." },
  input: { type: "object", description: "Parametry planowanego wywołania w postaci, w jakiej zostałyby przekazane narzędziu. Domyślnie pusty obiekt." },
};

function listed(items: readonly string[]): string {
  const shown = items.slice(0, MAX_LISTED).join(", ");
  return items.length > MAX_LISTED ? shown + " +" + (items.length - MAX_LISTED) : shown;
}

function registryLayer(call: PlannedCall, context: ToolContext): { profile: ToolProfile; layer: LayerResult } {
  const catalog = optionalService<ToolCatalog>(context, "tools");
  if (catalog === null) {
    const profile = builtinProfile(call.tool);
    const detail = profile.source === "assumed" ? "narzędzie spoza profilu wbudowanego; przyjęto skutek write" : "profil wbudowany, skutek " + profile.effects;
    return { profile, layer: { layer: "registry", verdict: profile.source === "assumed" ? "unknown" : "allow", detail } };
  }
  const described = catalog.describe(call.tool, call.input);
  if (described === null) return { profile: builtinProfile(call.tool), layer: { layer: "registry", verdict: "deny", detail: "narzędzie nie istnieje w rejestrze" } };
  const profile: ToolProfile = { name: call.tool, effects: described.sideEffects, source: "registry" };
  const problems = described.problems ?? [];
  if (problems.length > 0) return { profile, layer: { layer: "registry", verdict: "deny", detail: "wejście niezgodne ze schematem: " + listed(problems) } };
  return { profile, layer: { layer: "registry", verdict: "allow", detail: "skutek " + profile.effects } };
}

function waitingLayer(call: PlannedCall): LayerResult | null {
  if (commandDialect(call.tool, call.input) === null) return null;
  const name = findWaitingCommand(String(call.input["command"]), commandDialect(call.tool, call.input) ?? "bash", { platform: process.platform === "win32" ? "windows" : "unix" });
  if (name === null) return { layer: "waiting", verdict: "allow", detail: "brak polecenia czekającego" };
  return { layer: "waiting", verdict: "deny", detail: "polecenie " + name + " jest odrzucane; wynik zadania w tle jest doręczany samoczynnie" };
}

function guardLayer(paths: readonly PlannedPath[], call: PlannedCall, context: ToolContext): LayerResult {
  const denied = paths.filter((item) => context.guard.isProtected(item.resolved, call.cwd));
  if (denied.length > 0) return { layer: "guard", verdict: "deny", detail: "ścieżka chroniona: " + listed(denied.map((item) => item.parameter + "=" + item.path)) };
  return { layer: "guard", verdict: "allow", detail: paths.length === 0 ? "wywołanie nie wskazuje ścieżek" : "ścieżek sprawdzonych: " + paths.length };
}

function scopeLayer(profile: ToolProfile, paths: readonly PlannedPath[], scope: readonly string[], context: ToolContext): LayerResult {
  if (scope.length === 0) return { layer: "scope", verdict: "allow", detail: "brak ograniczenia zakresu zapisu" };
  const written = paths.filter((item) => item.op === "write");
  const outside = written.filter((item) => !isWithin(item.resolved, context.session.dir) && !scope.some((root) => isWithin(item.resolved, root)));
  if (outside.length > 0) return { layer: "scope", verdict: "deny", detail: "zapis poza zakresem: " + listed(outside.map((item) => item.parameter + "=" + item.path)) };
  if (profile.effects === "exec") return { layer: "scope", verdict: "unknown", detail: "skutków zapisu wykonywanego polecenia nie da się w pełni przewidzieć; wykryte cele mieszczą się w zakresie" };
  if (profile.effects === "write" && written.length === 0) return { layer: "scope", verdict: "unknown", detail: "narzędzie zapisujące bez wskazanej ścieżki docelowej" };
  return { layer: "scope", verdict: "allow", detail: written.length === 0 ? "wywołanie niczego nie zapisuje" : "zapis w zakresie: " + written.length };
}

/** Adres `alias:ścieżka` istniejącego korzenia; pozostałe napisy są zwykłymi ścieżkami. */
function isAddress(access: WorkspaceAccess, path: string): boolean {
  return access.roots().some((root) => path.startsWith(root.alias + ":"));
}

/** Ścieżka adresu `alias:ścieżka`; `null` dla zwykłej ścieżki i dla adresu wychodzącego poza korzeń. */
function addressLocator(access: WorkspaceAccess): (path: string) => string | null {
  return (path) => {
    if (!isAddress(access, path)) return null;
    try {
      return access.resolve(path).path;
    } catch {
      return null;
    }
  };
}

/** Kod odmowy przestrzeni roboczej (`workspace_read_only`, `workspace_scope`, `workspace_outside`) albo `null`. */
function workspaceDenial(access: WorkspaceAccess, item: Pick<PlannedPath, "path" | "resolved" | "op">): string | null {
  try {
    access.check(item.op, isAddress(access, item.path) ? item.path : item.resolved);
    return null;
  } catch (failure) {
    return failure instanceof ToolError ? failure.code : "workspace_outside";
  }
}

/** Tryb i zakres zapisu korzeni przestrzeni roboczej; przestrzeń bez korzeni nie daje warstwy. */
function workspaceLayer(profile: ToolProfile, paths: readonly PlannedPath[], access: WorkspaceAccess): LayerResult | null {
  if (!access.active()) return null;
  const denied = paths.flatMap((item) => {
    const code = workspaceDenial(access, item);
    return code === null ? [] : [code + ": " + item.parameter + "=" + item.path];
  });
  if (denied.length > 0) return { layer: "workspace", verdict: "deny", detail: listed(denied) };
  const written = paths.filter((item) => item.op === "write").length;
  if (profile.effects === "exec") return { layer: "workspace", verdict: "unknown", detail: "skutków zapisu wykonywanego polecenia nie da się w pełni przewidzieć; wykryte cele mieszczą się w korzeniach do zapisu" };
  if (profile.effects === "write" && written === 0) return { layer: "workspace", verdict: "unknown", detail: "narzędzie zapisujące bez wskazanej ścieżki docelowej" };
  return { layer: "workspace", verdict: "allow", detail: written === 0 ? "wywołanie niczego nie zapisuje" : "zapis w korzeniach do zapisu: " + written };
}

function commandLayer(call: PlannedCall): LayerResult | null {
  const inspection = inspectPlannedCommand(call.tool, call.input);
  if (inspection === null) return null;
  if (inspection.hits.length === 0) return { layer: "command", verdict: "allow", detail: "brak wzorca edycji albo usuwania plików" };
  const names = inspection.hits.map((hit) => hit.id + (hit.mass ? " [masowe]" : ""));
  return { layer: "command", verdict: "ask", detail: "alarm przed wykonaniem i potwierdzenie zamiaru: " + listed(names) };
}

async function hooksLayer(call: PlannedCall, context: ToolContext): Promise<LayerResult> {
  const hooks = optionalService<HookPreview>(context, "hooks");
  if (hooks === null) return { layer: "hooks", verdict: "unknown", detail: "usługa podglądu hooków niepodłączona" };
  const findings = await hooks.preview(call);
  const blocking = findings.filter((item) => item.observe !== true);
  const describe = (items: readonly HookFinding[]): string => listed(items.map((item) => item.rule + (item.reason === undefined ? "" : " (" + item.reason.slice(0, 80) + ")")));
  const denied = blocking.filter((item) => item.decision === "deny");
  if (denied.length > 0) return { layer: "hooks", verdict: "deny", detail: "odmowa reguły: " + describe(denied) };
  const asking = blocking.filter((item) => item.decision === "ask");
  if (asking.length > 0) return { layer: "hooks", verdict: "ask", detail: "pytanie reguły: " + describe(asking) };
  const noted = findings.filter((item) => item.decision !== "allow");
  return { layer: "hooks", verdict: "allow", detail: noted.length === 0 ? "żadna reguła nie blokuje" : "bez blokady; uwagi reguł: " + describe(noted) };
}

async function permissionLayer(profile: ToolProfile, call: PlannedCall, paths: readonly PlannedPath[], context: ToolContext): Promise<LayerResult> {
  const permissions = optionalService<PermissionPreview>(context, "permissions");
  if (permissions === null) return { layer: "permission", verdict: "unknown", detail: "usługa podglądu uprawnień niepodłączona (skutek " + profile.effects + ")" };
  const request: PermissionRequest = { tool: call.tool, sideEffects: profile.effects, input: call.input };
  const target = (paths.find((item) => item.op === "write") ?? paths[0])?.resolved;
  if (target !== undefined) request.target = target;
  const decision = await permissions.preview(request);
  return { layer: "permission", verdict: decision.behavior, detail: decision.reason ?? (decision.behavior === "ask" ? "wymagana zgoda Operatora" : "decyzja bramki uprawnień") };
}

function strictest(layers: readonly LayerResult[]): Verdict {
  if (layers.some((item) => item.verdict === "deny")) return "deny";
  return layers.some((item) => item.verdict === "ask") ? "ask" : "allow";
}

/** Przewiduje decyzję wszystkich warstw dla jednego planowanego wywołania; niczego nie wykonuje i nie pyta Operatora. */
async function predict(call: PlannedCall, scope: readonly string[], context: ToolContext): Promise<Prediction> {
  const { profile, layer } = registryLayer(call, context);
  const access = createWorkspaceAccess(context);
  const paths = plannedPaths(profile, call.input, call.cwd, context.env, addressLocator(access));
  const layers = [
    layer,
    waitingLayer(call),
    guardLayer(paths, call, context),
    scopeLayer(profile, paths, scope, context),
    workspaceLayer(profile, paths, access),
    commandLayer(call),
    await hooksLayer(call, context),
    await permissionLayer(profile, call, paths, context),
  ];
  const present = layers.filter((item): item is LayerResult => item !== null);
  return { tool: call.tool, effects: profile.effects, verdict: strictest(present), complete: present.every((item) => item.verdict !== "unknown"), layers: present };
}

function layerLine(item: LayerResult): string {
  return (item.verdict === "unknown" ? "?" : item.verdict) + " " + LAYER_LABEL[item.layer] + ": " + item.detail;
}

function headline(prediction: Prediction): string {
  const unknown = prediction.layers.filter((item) => item.verdict === "unknown").length;
  return prediction.verdict + " " + prediction.tool + " [" + prediction.effects + "] — " + (prediction.complete ? "ocena pełna" : "ocena częściowa, warstw bez oceny: " + unknown);
}

function workingDirectory(input: Record<string, unknown>, context: ToolContext): string {
  return typeof input["cwd"] === "string" ? resolvePath(input["cwd"], context.cwd, context.env) : context.cwd;
}

function callOf(raw: unknown, cwd: string): PlannedCall {
  if (!isRecord(raw) || typeof raw["tool"] !== "string") throw new ToolError("invalid_argument", "Planowane wywołanie wymaga pola tool.");
  return { tool: raw["tool"], input: isRecord(raw["input"]) ? raw["input"] : {}, cwd };
}

function record(prediction: Prediction, call: PlannedCall, context: ToolContext): void {
  const input = createHash("sha256").update(JSON.stringify(call.input), "utf8").digest("hex").slice(0, 16);
  context.audit({ event: "policy_preview", target: prediction.tool, verdict: prediction.verdict, complete: prediction.complete, input });
}

async function check(input: Record<string, unknown>, context: ToolContext): Promise<ToolResult> {
  const cwd = workingDirectory(input, context);
  const call = callOf(input, cwd);
  const prediction = await predict(call, readWriteScope(input["write_scope"], cwd, context.env), context);
  record(prediction, call, context);
  const shown = input["verbose"] === true ? prediction.layers : prediction.layers.filter((item) => item.verdict !== "allow");
  return render(input, [headline(prediction), ...shown.map(layerLine)], prediction);
}

function batchLine(index: number, prediction: Prediction): string {
  const decisive = prediction.layers.find((item) => item.verdict === prediction.verdict && prediction.verdict !== "allow");
  const reason = decisive === undefined ? (prediction.complete ? "" : " (ocena częściowa)") : ": " + LAYER_LABEL[decisive.layer] + " — " + decisive.detail;
  return index + 1 + " " + prediction.verdict + " " + prediction.tool + reason;
}

async function batch(input: Record<string, unknown>, context: ToolContext): Promise<ToolResult> {
  const cwd = workingDirectory(input, context);
  const scope = readWriteScope(input["write_scope"], cwd, context.env);
  const predictions: Prediction[] = [];
  for (const raw of Array.isArray(input["calls"]) ? input["calls"] : []) {
    const call = callOf(raw, cwd);
    const prediction = await predict(call, scope, context);
    record(prediction, call, context);
    predictions.push(prediction);
  }
  const count = (verdict: Verdict): number => predictions.filter((item) => item.verdict === verdict).length;
  const partial = predictions.filter((item) => !item.complete).length;
  const lines = ["allow " + count("allow") + ", ask " + count("ask") + ", deny " + count("deny") + (partial > 0 ? " | ocena częściowa: " + partial : ""), ...predictions.map((item, index) => batchLine(index, item))];
  return render(input, lines, { allow: count("allow"), ask: count("ask"), deny: count("deny"), predictions });
}

async function paths(input: Record<string, unknown>, context: ToolContext): Promise<ToolResult> {
  const cwd = workingDirectory(input, context);
  const scope = readWriteScope(input["write_scope"], cwd, context.env);
  const op = textOf(input["op"], "write") === "read" ? "read" : "write";
  const access = createWorkspaceAccess(context);
  const locate = addressLocator(access);
  const rows = stringsOf(input["paths"]).map((path) => {
    const resolved = locate(path) ?? resolvePath(path, cwd, context.env);
    if (context.guard.isProtected(resolved, cwd)) return { path, verdict: "deny" as const, reason: "ścieżka chroniona" };
    const outside = op === "write" && scope.length > 0 && !isWithin(resolved, context.session.dir) && !scope.some((root) => isWithin(resolved, root));
    if (outside) return { path, verdict: "deny" as const, reason: "poza zakresem zapisu" };
    const code = access.active() ? workspaceDenial(access, { path, resolved, op }) : null;
    return code === null ? { path, verdict: "allow" as const, reason: "" } : { path, verdict: "deny" as const, reason: LAYER_LABEL.workspace + ": " + code };
  });
  context.audit({ event: "policy_preview", target: "paths:" + op, verdict: rows.some((row) => row.verdict === "deny") ? "deny" : "allow", complete: true });
  return render(input, rows.map((row) => row.verdict + " " + row.path + (row.reason === "" ? "" : ": " + row.reason)), { op, rows });
}

/** Wiersz listy chronionej z reguł strażnicy rdzenia (`context.guard.rules()`), bez tekstu stałego. */
function guardLine(context: ToolContext): string {
  const guard = context.guard.rules();
  const groups: [string, readonly string[]][] = [
    ["katalogi Operatora", guard.roots],
    ["człony", guard.segments],
    ["nazwy", guard.names],
    ["drzewa", [...guard.trees, ...guard.prefixes]],
    ["wnętrze repozytorium (zapis)", guard.repositorySegments],
  ];
  const parts = groups.filter(([, items]) => items.length > 0).map(([label, items]) => label + " " + listed(items));
  return "strażnica ścieżek: " + parts.join("; ") + (guard.external ? "; sekrety rozstrzyga usługa Code CLI" : "");
}

/** Wiersz korzeni przestrzeni roboczej: alias, tryb i zakres zapisu. */
function workspaceLine(roots: readonly { alias: string; mode: string; scope: readonly string[] }[]): string {
  if (roots.length === 0) return LAYER_LABEL.workspace + ": bez korzeni, zapis nie jest ograniczony do korzeni";
  const shown = roots.map((root) => root.alias + "=" + (root.mode === "write" ? "zapis" : "odczyt") + (root.mode === "write" && root.scope.length > 0 ? " (zakres: " + root.scope.join(", ") + ")" : ""));
  return LAYER_LABEL.workspace + ": " + shown.join(", ");
}

async function rules(input: Record<string, unknown>, context: ToolContext): Promise<ToolResult> {
  const cwd = workingDirectory(input, context);
  const scope = readWriteScope(input["write_scope"], cwd, context.env);
  const roots = createWorkspaceAccess(context)
    .roots()
    .map((root) => ({ alias: root.alias, path: root.path, mode: root.mode, scope: root.scope }));
  const connected = (name: string): boolean => optionalService<unknown>(context, name) !== null;
  const services = { tools: connected("tools"), hooks: connected("hooks"), permissions: connected("permissions") };
  const state = (present: boolean): string => (present ? "podłączona" : "niepodłączona");
  const lines = [
    "zakres zapisu: " + (scope.length === 0 ? "bez ograniczenia" : scope.join(", ")) + "; katalog sesji zawsze dozwolony",
    guardLine(context),
    "polecenia czekające: odrzucane (sleep, wait, watch, tail -f, read -t, pętle odpytujące)",
    "polecenia zmieniające pliki: " + DESTRUCTIVE_COMMAND_PATTERNS.length + " wzorców dających alarm przed wykonaniem",
    "usługi podglądu: rejestr " + state(services.tools) + ", hooki " + state(services.hooks) + ", uprawnienia " + state(services.permissions),
    workspaceLine(roots),
  ];
  return render(input, lines, { writeScope: scope, sessionDir: context.session.dir, guard: context.guard.rules(), workspace: roots, services, commandPatterns: DESTRUCTIVE_COMMAND_PATTERNS.length });
}

/**
 * Definicja narzędzia SessionPolicy, które przewiduje rozstrzygnięcia kolejnych warstw kontroli uprawnień dla planowanego wywołania narzędzia, bez jego wykonywania i bez zapisu zgody. Narzędzie jest tylko do odczytu; błędy argumentów są zgłaszane jako `ToolError`.
 */
const sessionPolicy = defineCommandTool({
  name: "SessionPolicy",
  title: "Podgląd polityki sesji",
  description:
    "Przewiduje decyzję dla planowanego wywołania bez jego wykonania: rejestr i schemat, polecenia czekające, strażnica ścieżek, zakres zapisu (write_scope), tryb i zakres korzeni przestrzeni roboczej, alarm poleceń zmieniających pliki, hooki i uprawnienia. Zwraca werdykt allow, ask albo deny z przyczyną; warstwa bez danych jest oznaczona znakiem zapytania.",
  sideEffects: "read",
  annotations: { readOnlyHint: true, idempotentHint: true },
  control: true,
  defaultCommand: "check",
  shared: SHARED,
  commands: {
    check: {
      description: "ocena jednego planowanego wywołania",
      properties: { ...CALL_PROPERTIES, verbose: { type: "boolean", description: "Pokazuje także warstwy z werdyktem allow. Domyślnie false." } },
      required: ["tool"],
      run: check,
    },
    batch: {
      description: "ocena wielu planowanych wywołań, jeden wiersz na wywołanie",
      properties: {
        calls: { type: "array", minItems: 1, maxItems: 50, items: { type: "object", properties: CALL_PROPERTIES, required: ["tool"], additionalProperties: false }, description: "Planowane wywołania: obiekty z polami tool i input. Domyślnie brak (wymagany)." },
      },
      required: ["calls"],
      run: batch,
    },
    paths: {
      description: "ocena samych ścieżek dla odczytu albo zapisu",
      properties: {
        paths: { type: "array", minItems: 1, maxItems: 200, items: { type: "string", minLength: 1, maxLength: 4096 }, description: "Ścieżki do oceny. Domyślnie brak (wymagany)." },
        op: { type: "string", enum: ["read", "write"], description: "Rodzaj operacji: read albo write. Domyślnie write." },
      },
      required: ["paths"],
      run: paths,
    },
    rules: { description: "obowiązujące reguły, zakres zapisu, korzenie przestrzeni roboczej i podłączone usługi podglądu", run: rules },
  },
});

export { sessionPolicy, predict };
export type { Verdict, LayerName, LayerResult, PlannedCall, ToolCatalog, HookFinding, HookPreview, PermissionPreview, Prediction };

// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe produktu Danaco Code udostępniane na warunkach licencji własnościowej;
// redystrybucja oraz modyfikacja bez pisemnej zgody podmiotu uprawnionego są zabronione.
// Wsparcie: support@danaco-group.pl.
// Koniec pliku.
