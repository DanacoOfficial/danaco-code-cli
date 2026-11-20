// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// -----------------------------------------------------------------------------
// Moduł: gate (sektor uprawnień Danaco Code).
// Odpowiedzialność: moduł stanowi bramkę uprawnień, która wyznacza jedno rozstrzygnięcie na
//   podstawie polityki, listy serwerów MCP, reguł, zakresu katalogów, trybu, wpisów listy
//   bezwarunkowego zezwolenia, klasyfikatora oraz hooka; wątpliwość kończy się pytaniem albo odmową.
// Zależności: moduł korzysta z funkcji i typów pozostałych modułów sektora uprawnień, obejmujących
//   walidację poleceń, klasyfikator, konstruktory rozstrzygnięć, obsługę MCP, tryby, dopasowanie
//   reguł, ścieżki poleceń, propozycje, aktualizacje oraz typy wspólne.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { validateForAcceptEdits, isReadOnlyCommand } from "./command.ts";
import type { SafetyClassifier, SafetyVerdict } from "./classifier.ts";
import { allow, ask, deny, modeReason, reason, ruleReason } from "./decision.ts";
import type { AskOptions, PermissionDecision, PermissionReason } from "./decision.ts";
import { checkMcpServers, mcpEffectiveMode, mcpServerCandidates, mcpServerOf, parseMcpToolName } from "./mcp.ts";
import { bypassActive, effectiveMode } from "./modes.ts";
import type { ModeConstraints, PermissionMode } from "./modes.ts";
import { commandFacts, hostOf, matchRules, matchToolName } from "./rule-match.ts";
import { anchorPath, isProtectedPath, shellBase, shellOperands } from "./shell-paths.ts";
import type { ShellOperand } from "./shell-paths.ts";
import { suggestFor } from "./suggestions.ts";
import type { SuggestionSettings } from "./suggestions.ts";
import { applyUpdates, restrictiveOnly } from "./updates.ts";
import type {
  AcceptEditsOptions,
  AutoModeController,
  ClassifierContext,
  CommandAnalysis,
  CommandAnalyzer,
  DirectoryScope,
  HookPermissionOutcome,
  MatchEnvironment,
  McpServerPolicy,
  PermissionHookPort,
  PermissionPolicy,
  PermissionRequest,
  PermissionRule,
  PermissionSuggestion,
  PermissionUpdate,
  RuleVerdict,
  ScopePolicy,
  ScopeVerdict,
  SubjectCommand,
  SubjectPath,
  SuggestionFacts,
  ToolPathFacts,
  ToolPathResolver,
  UpdateTargets,
} from "./types.ts";

/**
 * Kontekst bramki uprawnień. Pola `mode` i `rules` mogą być polami żywymi, odczytywanymi przy każdym
 * żądaniu, a pozostałe pola dostarczają politykę, listy, zbiory narzędzi, funkcje rozwiązywania oraz
 * cele aktualizacji wykorzystywane w ocenie żądania.
 */
interface GateContext {
  mode: PermissionMode;
  isBypassAvailable: boolean;
  forRemoteExecution: boolean;
  rules: readonly PermissionRule[];
  alwaysAllow: readonly string[];
  editTools: ReadonlySet<string>;
  classifier: SafetyClassifier;
  policy: PermissionPolicy;
  scopePolicy: ScopePolicy;
  scope: DirectoryScope;
  toolPaths: ToolPathResolver;
  analyzer: CommandAnalyzer;
  matchEnvironment: MatchEnvironment;
  mcp: McpServerPolicy;
  autoMode: AutoModeController;
  classifierScope: "auto" | "all";
  shellTools: ReadonlySet<string>;
  shellCwdFields: readonly string[];
  commandWrappers: ReadonlySet<string>;
  protectedPaths: ReadonlySet<string>;
  toolAliases: ReadonlyMap<string, string>;
  planAllowedTools: ReadonlySet<string>;
  acceptEdits: AcceptEditsOptions;
  suggestions: SuggestionSettings;
  promptAvailable: boolean;
  hook?: PermissionHookPort;
  classifierContext?: () => ClassifierContext;
  updateTargets?: UpdateTargets;
}

/** Fakty polecenia powłoki; `dynamic` to nazwa polecenia z rozwinięcia, `veiled` ścieżka o celu ukrytym za rozwinięciem powłoki. */
interface ShellFacts {
  commands: readonly SubjectCommand[];
  complete: boolean;
  targets: readonly SubjectPath[];
  operands: readonly ShellOperand[];
  dynamic: boolean;
  veiled: boolean;
}

interface ScopeFindings {
  denied: ScopeVerdict | undefined;
  firm: ScopeVerdict | undefined;
  soft: ScopeVerdict | undefined;
  unresolved: boolean;
}

/** Fakty żądania ustalone raz na początku oceny. */
interface Facts {
  request: PermissionRequest;
  context: GateContext;
  server: string | undefined;
  rules: readonly PermissionRule[];
  mode: PermissionMode;
  fault: boolean;
  shell: ShellFacts | undefined;
  parsedShell: boolean;
  paths: ToolPathFacts | undefined;
  host: string | undefined;
  verdict: RuleVerdict | undefined;
  pathVerdict: RuleVerdict | undefined;
  scope: ScopeFindings;
}

/** Pytanie czekające na rozstrzygnięcie według trybu, hooka i polityki; `firm` to pytanie twarde, `floor` podłoga trybu plan. */
interface Pending {
  why: PermissionReason;
  firm: boolean;
  floor?: boolean;
  blockedPath?: string;
  checkIncomplete?: boolean;
}

type Outcome = PermissionDecision | Pending;

/** Tryby, które same wydają zgodę; błąd warstwy polityki sprowadza je do trybu default. */
const GRANTING_MODES: ReadonlySet<PermissionMode> = new Set<PermissionMode>(["acceptEdits", "auto", "bypassPermissions"]);

/** Rodziny reguł ścieżek i przedrostek specyfikatora domeny; stałe protokołu. */
const PATH_RULE_FAMILIES: ReadonlySet<string> = new Set(["Edit", "Read"]);
const DOMAIN_PREFIX = "domain:";

const UNREADABLE: CommandAnalysis = { status: "undetermined", commands: [], constructs: [], reason: "command analysis failed" };

/**
 * Wyznacza zestaw ograniczeń trybów na podstawie kontekstu bramki.
 *
 * @param context Kontekst bramki uprawnień.
 * @returns Zestaw ograniczeń trybów.
 */
function constraintsOf(context: GateContext): ModeConstraints {
  return {
    bypassDisabled: context.policy.bypassDisabled,
    bypassAvailable: context.isBypassAvailable,
    forRemoteExecution: context.forRemoteExecution,
    autoDisabled: context.policy.autoDisabled,
    classifierEnabled: context.classifier.enabled === true,
  };
}

/** Zawężenie trybu dla serwera MCP, potem kontrola dostępności. */
function gateMode(context: GateContext, server: string | undefined): PermissionMode {
  const narrowed = mcpEffectiveMode(context.mode, server, context.mcp.modeOverrides);
  const mode = effectiveMode(narrowed, constraintsOf(context));
  return context.policy.policyFault && GRANTING_MODES.has(mode) ? "default" : mode;
}

function analyze(command: string, analyzer: CommandAnalyzer): CommandAnalysis {
  try {
    return analyzer.analyze(command);
  } catch {
    return UNREADABLE;
  }
}

/** Reguła zapisana pod nazwą zgodności obowiązuje także narzędzie o nazwie własnej. */
function canonicalRules(context: GateContext): readonly PermissionRule[] {
  const rules = context.rules;
  const aliases = context.toolAliases;
  if (!rules.some((rule) => aliases.has(rule.tool))) return rules;
  return rules.flatMap((rule) => {
    const tool = aliases.get(rule.tool);
    return tool === undefined ? [rule] : [rule, { ...rule, tool }];
  });
}

/** Ścieżki względne polecenia są liczone od katalogu z pola żądania, a bez niego od katalogu sesji. */
function shellFacts(request: PermissionRequest, context: GateContext): ShellFacts | undefined {
  const command = request.command;
  if (command === undefined) return undefined;
  if (!context.shellTools.has(request.tool)) {
    return { commands: [{ text: command, allowEligible: false }], complete: false, targets: [], operands: [], dynamic: false, veiled: false };
  }
  const analysis = analyze(command, context.analyzer);
  const reader = { analyze: (text: string) => (text === command ? analysis : analyze(text, context.analyzer)) };
  const facts = commandFacts(command, reader, context.commandWrappers);
  const base = shellBase(request.input, context.shellCwdFields);
  const redirects = analysis.commands.flatMap((simple) => simple.redirects).filter((redirect) => redirect.kind === "file");
  const operands = shellOperands(analysis, base);
  return {
    commands: facts.commands,
    complete: facts.commandsComplete,
    targets: redirects.map((redirect) => ({ path: anchorPath(redirect.target, base), access: redirect.access ?? "write" })),
    operands,
    dynamic: analysis.commands.some((simple) => simple.name === "" && !simple.literal),
    veiled: operands.some((operand) => operand.hidden && operand.pathLike),
  };
}

/** Adres bez schematu dostaje schemat domyślny, aby reguły domen widziały host. */
function requestHost(request: PermissionRequest): string | undefined {
  const direct = hostOf(request.content);
  if (direct !== undefined || request.sideEffects !== "network" || request.content === undefined) return direct;
  return hostOf(`https://${request.content}`);
}

function canonical(path: string, context: GateContext): string {
  const resolver = context.matchEnvironment.resolver;
  const resolved = resolver.canonicalize(path);
  return resolved.ok ? resolved.value : resolver.normalize(path);
}

function pathRestrictive(rules: readonly PermissionRule[]): PermissionRule[] {
  return rules.filter((rule) => rule.effect !== "allow" && rule.content !== undefined && PATH_RULE_FAMILIES.has(rule.tool));
}

/**
 * Reguły odmowy i pytania rodzin Read i Edit ze specyfikatorem wobec ścieżek polecenia powłoki; zezwoleń ten przebieg nie wydaje.
 * Argument jest sprawdzany jako odczyt i jako zapis, bo znaczenie argumentów polecenia nie jest znane.
 */
function shellPathVerdict(facts: Pick<Facts, "request" | "context" | "rules">, shell: ShellFacts, own: ToolPathFacts | undefined): RuleVerdict | undefined {
  const { request, context } = facts;
  const rules = pathRestrictive(facts.rules);
  if (rules.length === 0) return undefined;
  const located = shell.operands.filter((operand) => !operand.hidden).map((operand) => canonical(operand.path, context));
  const paths: SubjectPath[] = [
    ...(own?.paths ?? []),
    ...shell.targets.map((target) => ({ path: canonical(target.path, context), access: target.access })),
    ...located.flatMap((path): SubjectPath[] => [{ path, access: "read" }, { path, access: "write" }]),
  ];
  return paths.length === 0 ? undefined : matchRules(rules, { tool: request.tool, commands: [], paths }, context.matchEnvironment);
}

/** Przy blokadzie odczytu sprawdzany jest każdy argument, bez niej argument wyglądający jak ścieżka o ustalonym celu. */
function operandVerdicts(context: GateContext, shell: ShellFacts): ScopeVerdict[] {
  const strict = context.scopePolicy.blockReads;
  const safeTargets = context.acceptEdits.safeRedirectTargets;
  const checked = shell.operands.filter((operand) => safeTargets?.has(operand.raw) !== true && (strict || (operand.pathLike && !operand.hidden)));
  return checked.map((operand) => context.scope.check(operand.path, "read", "shell"));
}

/** Ścieżki narzędzia, cele przekierowań i argumenty polecenia powłoki. */
function scopeFindings(context: GateContext, paths: ToolPathFacts | undefined, shell: ShellFacts | undefined): ScopeFindings {
  const verdicts = (paths?.paths ?? []).map((entry) => context.scope.check(entry.path, entry.access, "tool"));
  const safeTargets = context.acceptEdits.safeRedirectTargets;
  for (const target of shell?.targets ?? []) {
    if (safeTargets?.has(target.path) !== true) verdicts.push(context.scope.check(target.path, target.access, "shell"));
  }
  if (shell !== undefined) verdicts.push(...operandVerdicts(context, shell));
  return {
    denied: verdicts.find((verdict) => verdict.outcome === "deny"),
    firm: verdicts.find((verdict) => verdict.outcome === "ask" && verdict.firm),
    soft: verdicts.find((verdict) => verdict.outcome === "ask" && !verdict.firm),
    unresolved: paths?.unresolved === true,
  };
}

/** Tryb, fakty żądania i werdykt reguł. */
function gatherFacts(request: PermissionRequest, context: GateContext, server: string | undefined): Facts {
  const rules = canonicalRules(context);
  const shell = shellFacts(request, context);
  const parsedShell = shell !== undefined && context.shellTools.has(request.tool);
  const paths = context.toolPaths.resolve(request);
  const host = requestHost(request);
  const subject = {
    tool: request.tool,
    ...(shell !== undefined ? { commands: shell.commands, commandsComplete: shell.complete } : {}),
    ...(paths !== undefined && !parsedShell ? { paths: paths.paths } : {}),
    ...(host !== undefined ? { host } : {}),
    ...(request.content !== undefined ? { content: request.content } : {}),
  };
  return {
    request,
    context,
    server,
    rules,
    mode: gateMode(context, server),
    fault: context.policy.policyFault,
    shell,
    parsedShell,
    paths,
    host,
    verdict: matchRules(rules, subject, context.matchEnvironment),
    pathVerdict: parsedShell && shell !== undefined ? shellPathVerdict({ request, context, rules }, shell, paths) : undefined,
    scope: scopeFindings(context, paths, shell),
  };
}

function hard(why: PermissionReason, extra: Partial<Pending> = {}): Pending {
  return { why, firm: true, ...extra };
}

/** Serwer spoza listy dozwolonych albo z listy zabronionych; nazwa niejednoznaczna musi przejść listy w każdym odczytaniu. */
function refuseServer(request: PermissionRequest, context: GateContext): PermissionDecision | undefined {
  const access = checkMcpServers(mcpServerCandidates(request), context.mcp);
  return access.allowed ? undefined : deny(reason("mcp", access.reason));
}

/** Odmowa z reguły, także z reguły ścieżek wobec polecenia powłoki. */
function denyByRule(facts: Facts): PermissionDecision | undefined {
  const hit = [facts.verdict, facts.pathVerdict].find((verdict) => verdict?.effect === "deny");
  return hit === undefined ? undefined : deny(ruleReason(hit.rule, "denied by a permission rule"));
}

/** Odmowa z blokady zakresu katalogów. */
function scopeDenial(facts: Facts): PermissionDecision | undefined {
  const denied = facts.scope.denied;
  return denied === undefined ? undefined : deny(reason("scope", denied.reason ?? "path is blocked"), { blockedPath: denied.path });
}

/** Pytanie twarde o ścieżkę; stoi za podłogą trybu plan, aby hook nie zniósł jej tą drogą. */
function scopeQuestion(facts: Facts): Pending | undefined {
  const firm = facts.scope.firm;
  return firm === undefined ? undefined : hard(reason("scope", firm.reason ?? "path needs confirmation"), { blockedPath: firm.path });
}

/** Lista nazw wbudowanych nie obejmuje narzędzia serwera MCP o takiej samej nazwie. */
function listed(names: ReadonlySet<string>, facts: Facts): boolean {
  return facts.server === undefined && names.has(facts.request.tool);
}

/** Polecenie powłoki z własnymi polami plików nie korzysta ze zgód liczonych dla katalogu sesji. */
function shellCommand(facts: Facts): string | undefined {
  const own = facts.paths?.paths.length ?? 0;
  return facts.parsedShell && own === 0 ? facts.request.command : undefined;
}

function changesState(facts: Facts): boolean {
  if (facts.request.sideEffects === "read") return false;
  const command = shellCommand(facts);
  return command === undefined || !isReadOnlyCommand(command, facts.context.acceptEdits);
}

/** W trybie plan żądanie zmieniające stan dostaje pytanie twarde bez sugestii. */
function planFloor(facts: Facts): Pending | undefined {
  if (facts.mode !== "plan" || !changesState(facts) || listed(facts.context.planAllowedTools, facts)) return undefined;
  return hard(modeReason("plan", `Cannot call ${facts.request.tool} while in plan mode`), { floor: true });
}

function restricted(facts: Facts, domain: boolean): boolean {
  const tool = facts.request.tool;
  return facts.rules.some(
    (rule) => rule.effect !== "allow" && rule.content?.startsWith(DOMAIN_PREFIX) === domain && matchToolName(rule.tool, tool),
  );
}

/** Fakty, których nie da się ustalić, przy regułach odmowy albo pytania, które od nich zależą. */
function unreadable(facts: Facts): Pending | undefined {
  const { request, shell } = facts;
  if (request.mcpServer !== undefined && parseMcpToolName(request.tool) === undefined)
    return hard(reason("mcp", "the tool of an MCP server does not carry an MCP tool name"));
  const vague = facts.parsedShell && shell !== undefined && (!shell.complete || shell.dynamic);
  if (vague && restricted(facts, false))
    return hard(reason("safetyCheck", "the command could not be fully parsed and command rules restrict this tool"));
  if (request.sideEffects === "network" && facts.host === undefined && restricted(facts, true))
    return hard(reason("safetyCheck", "the request host could not be determined and domain rules restrict this tool"));
  return undefined;
}

/** Zapis do ścieżki chronionej pyta operatora przed regułą zezwolenia, trybem acceptEdits i skrótami trybu auto. */
function protectedWrite(facts: Facts): Pending | undefined {
  const { context } = facts;
  const targets = (facts.shell?.targets ?? []).map((target) => ({ path: canonical(target.path, context), access: target.access }));
  const written = [...(facts.paths?.paths ?? []), ...targets].filter((entry) => entry.access === "write");
  const hit = written.find((entry) => isProtectedPath(entry.path, context.protectedPaths));
  if (hit === undefined) return undefined;
  return hard(reason("safetyCheck", "the path is a protected file or lies in a protected directory"), { blockedPath: hit.path });
}

/** Reguły ścieżek nie widzą celu za rozwinięciem powłoki, więc taka ścieżka odbiera zgody z reguł i trybów. */
function veiledPathQuestion(facts: Facts): Pending | undefined {
  if (!facts.parsedShell || facts.shell?.veiled !== true || pathRestrictive(facts.rules).length === 0) return undefined;
  return hard(reason("safetyCheck", "an argument hides its target behind shell expansion and path rules restrict this command"));
}

/** Ścieżka polecenia powłoki poza zakresem albo nieustalona pyta przed regułą zezwolenia polecenia. */
function shellScopeQuestion(facts: Facts): Pending | undefined {
  const { soft, unresolved } = facts.scope;
  return facts.parsedShell && (soft !== undefined || unresolved) ? softAsk(facts) : undefined;
}

/** Wpis always-allow stoi za regułą pytania; błąd polityki i reguły wyłącznie zarządzane go wyłączają. */
function alwaysAllowed(facts: Facts): PermissionDecision | undefined {
  const { context, request } = facts;
  if (facts.fault || context.policy.managedRulesOnly) return undefined;
  const matched = context.alwaysAllow.some((pattern) => matchToolName(pattern, request.tool));
  return matched ? allow(reason("rule", "matched an always-allow entry")) : undefined;
}

/** Reguła pytania, także z reguły ścieżek wobec polecenia powłoki. */
function askByRule(facts: Facts): Pending | undefined {
  const hit = [facts.verdict, facts.pathVerdict].find((verdict) => verdict?.effect === "ask");
  return hit === undefined ? undefined : hard(ruleReason(hit.rule, "a permission rule requires confirmation"));
}

/** Tryb bypass. */
function bypass(facts: Facts): PermissionDecision | undefined {
  const { context, mode } = facts;
  if (facts.fault || !bypassActive(mode, context.isBypassAvailable, context.forRemoteExecution)) return undefined;
  return allow(modeReason("bypassPermissions", "bypassPermissions skips the permission gate"));
}

async function classify(facts: Facts): Promise<SafetyVerdict | undefined> {
  try {
    return await facts.context.classifier.classify(facts.request, facts.context.classifierContext?.());
  } catch {
    return undefined;
  }
}

/** Kontrola bezpieczeństwa poza trybem auto; sama nie zezwala. */
async function safetyCheck(facts: Facts): Promise<Outcome | undefined> {
  const { context } = facts;
  if (context.classifier.enabled !== true || context.classifierScope !== "all" || facts.mode === "auto") return undefined;
  const verdict = await classify(facts);
  if (verdict === undefined || verdict.incomplete === true)
    return hard(reason("safetyCheck", verdict?.reason ?? "the safety check could not complete"), { checkIncomplete: true });
  if (verdict.approvable === true) return undefined;
  const why = reason("safetyCheck", verdict.reason ?? "blocked by the safety check");
  return verdict.suggestions !== undefined ? deny(why, { suggestions: verdict.suggestions }) : deny(why);
}

/** Reguła zezwolenia. */
function allowByRule(facts: Facts): PermissionDecision | undefined {
  const verdict = facts.verdict;
  if (facts.fault || verdict?.effect !== "allow") return undefined;
  return allow(ruleReason(verdict.rule, "allowed by a permission rule"));
}

/** Warunek trybu acceptEdits: narzędzie edycji ze ścieżką zapisu w zakresie albo bezpieczne polecenie powłoki. */
function acceptEditsWouldAllow(facts: Facts): boolean {
  const { context, paths, scope } = facts;
  if (listed(context.editTools, facts)) {
    const writes = paths?.paths.some((entry) => entry.access === "write") === true;
    return writes && !scope.unresolved && scope.soft === undefined;
  }
  const command = shellCommand(facts);
  return command !== undefined && validateForAcceptEdits(command, context.acceptEdits) === "allow";
}

/** Tryb acceptEdits. */
function acceptEdits(facts: Facts): PermissionDecision | undefined {
  if (facts.fault || facts.mode !== "acceptEdits" || !acceptEditsWouldAllow(facts)) return undefined;
  const detail = facts.parsedShell ? "acceptEdits auto-accepts a safe command" : "acceptEdits auto-accepts edit tools";
  return allow(modeReason("acceptEdits", detail));
}

/** Odczyt w zakresie katalogów; nie dotyczy narzędzi serwerów MCP. */
function readInScope(facts: Facts): PermissionDecision | undefined {
  const { request, context, paths, scope } = facts;
  if (facts.fault || facts.server !== undefined || request.sideEffects !== "read") return undefined;
  if (scope.soft !== undefined || scope.unresolved) return undefined;
  if (paths === undefined && context.scopePolicy.blockReads) return undefined;
  return allow(reason("default", "read inside the working directories"));
}

function softAsk(facts: Facts): Pending {
  const { soft, unresolved } = facts.scope;
  if (soft !== undefined) return { why: reason("scope", soft.reason ?? "path is outside the working directories"), firm: false, blockedPath: soft.path };
  if (unresolved) return { why: reason("scope", "the target path could not be determined"), firm: false };
  return { why: reason("default", "confirmation required by default"), firm: false };
}

function suggestionsFor(facts: Facts, pending: Pending): PermissionSuggestion[] {
  const { context, shell, paths, host } = facts;
  const known: SuggestionFacts = { mode: facts.mode, cwd: context.matchEnvironment.cwd };
  if (facts.parsedShell && shell !== undefined) Object.assign(known, { commands: shell.commands, commandsComplete: shell.complete });
  if (paths !== undefined) known.paths = paths.paths;
  if (pending.blockedPath !== undefined) known.outsidePath = pending.blockedPath;
  if (host !== undefined) known.host = host;
  return suggestFor(facts.request, known, context.suggestions);
}

function askOptions(facts: Facts, pending: Pending, forward: boolean): AskOptions {
  const options: AskOptions = {};
  const suggested = pending.firm ? [] : suggestionsFor(facts, pending);
  if (pending.firm) options.suppressAlwaysAllowRule = true;
  if (suggested.length > 0) options.permissionSuggestions = suggested;
  if (pending.checkIncomplete === true) options.checkIncomplete = true;
  if (pending.blockedPath !== undefined) options.blockedPath = pending.blockedPath;
  if (forward) options.forwardToParent = true;
  return options;
}

/** Przebieg trybu auto dla pytania miękkiego albo domyślnego. */
async function autoOutcome(facts: Facts, pending: Pending): Promise<Outcome> {
  const { context, request } = facts;
  const shortcut = { acceptEditsWouldAllow: acceptEditsWouldAllow(facts) };
  const decided = await context.autoMode.decide(request, shortcut, context.classifierContext?.());
  if (decided.outcome === "allow") return allow(modeReason("auto", decided.reason));
  if (decided.outcome === "deny") {
    const why = reason("safetyCheck", decided.reason);
    return decided.hints !== undefined ? deny(why, { suggestions: decided.hints }) : deny(why);
  }
  return decided.checkIncomplete === true ? { ...pending, checkIncomplete: true } : pending;
}

async function hookAnswer(
  hook: PermissionHookPort,
  request: PermissionRequest,
  suggestions: readonly PermissionSuggestion[] | undefined,
): Promise<HookPermissionOutcome | undefined> {
  try {
    const outcome = await hook(request, undefined, suggestions);
    return outcome?.behavior === "allow" || outcome?.behavior === "deny" ? outcome : undefined;
  } catch {
    return undefined;
  }
}

function applyHookUpdates(context: GateContext, updates: readonly PermissionUpdate[]): boolean {
  if (updates.length === 0) return true;
  if (context.updateTargets === undefined) return false;
  const constraints = { modes: constraintsOf(context), managedRulesOnly: context.policy.managedRulesOnly, origin: "hook" as const };
  return applyUpdates(updates, context.updateTargets, constraints).ok;
}

/** Zgoda hooka nie znosi podłogi trybu plan ani błędu polityki, a przy pytaniu twardym nie poszerza reguł. */
async function hookOutcome(facts: Facts, pending: Pending, options: AskOptions): Promise<PermissionDecision | undefined> {
  const { context, request } = facts;
  if (context.hook === undefined) return undefined;
  const answer = await hookAnswer(context.hook, request, options.permissionSuggestions);
  if (answer === undefined) return undefined;
  if (answer.behavior === "deny") return deny(reason("hook", answer.reason));
  const closed = facts.fault || pending.floor === true;
  const offered = answer.updatedPermissions ?? [];
  const updates = closed || pending.firm ? restrictiveOnly(offered) : offered;
  if (!applyHookUpdates(context, updates) || closed) return undefined;
  return allow(reason("hook", answer.reason), answer.updatedInput, updates.length > 0 ? [...updates] : undefined);
}

function refusal(context: GateContext, pending: Pending): PermissionDecision {
  const cause = context.policy.denyInsteadOfPrompting
    ? "permission prompts are disabled by the denyInsteadOfPrompting setting"
    : "no operator is available to approve this call";
  const detail = pending.why.detail === undefined ? cause : `${cause} (${pending.why.detail})`;
  return pending.blockedPath === undefined ? deny(reason("policy", detail)) : deny(reason("policy", detail), { blockedPath: pending.blockedPath });
}

/** Rozstrzygnięcie pytania według trybu, hooka i polityki. */
async function resolveAsk(facts: Facts, asked: Pending): Promise<PermissionDecision> {
  const { context, mode } = facts;
  if (mode === "dontAsk") return deny(modeReason("dontAsk", "this call needs approval and dontAsk mode does not prompt"));
  const automatic = mode === "auto" && !asked.firm && !facts.fault;
  const outcome = automatic ? await autoOutcome(facts, asked) : asked;
  if ("behavior" in outcome) return outcome;
  const forward = mode === "bubble";
  const options = askOptions(facts, outcome, forward);
  const hooked = await hookOutcome(facts, outcome, options);
  if (hooked !== undefined) return hooked;
  if (context.policy.denyInsteadOfPrompting || (!forward && !context.promptAvailable)) return refusal(context, outcome);
  return ask(outcome.why, options);
}

/** Odmowy, pytania twarde oraz zgody z wpisu always-allow i trybu bypass; reguła pytania stoi przed wpisem always-allow. */
function earlyOutcome(facts: Facts): Outcome | undefined {
  const refused: Outcome | undefined = denyByRule(facts) ?? scopeDenial(facts) ?? planFloor(facts) ?? scopeQuestion(facts) ?? unreadable(facts);
  const settled: Outcome | undefined = refused ?? askByRule(facts) ?? alwaysAllowed(facts) ?? bypass(facts);
  return settled ?? protectedWrite(facts) ?? veiledPathQuestion(facts);
}

/** Pytanie o ścieżkę polecenia powłoki, potem zgody z reguły, trybu acceptEdits i odczytu w zakresie. */
function lateOutcome(facts: Facts): Outcome {
  return shellScopeQuestion(facts) ?? allowByRule(facts) ?? acceptEdits(facts) ?? readInScope(facts) ?? softAsk(facts);
}

async function decide(request: PermissionRequest, context: GateContext): Promise<PermissionDecision> {
  const refused = refuseServer(request, context);
  if (refused !== undefined) return refused;
  const facts = gatherFacts(request, context, mcpServerOf(request));
  const outcome: Outcome = earlyOutcome(facts) ?? (await safetyCheck(facts)) ?? lateOutcome(facts);
  return "behavior" in outcome ? outcome : resolveAsk(facts, outcome);
}

/** Usterka samej oceny nigdy nie daje zgody: pytanie twarde, a bez możliwości pytania odmowa. */
function failClosed(context: GateContext): PermissionDecision {
  const why = reason("safetyCheck", "the permission check failed");
  const silent = context.promptAvailable !== true || context.policy?.denyInsteadOfPrompting === true || context.mode === "dontAsk";
  return silent ? deny(why) : ask(why, { suppressAlwaysAllowRule: true, checkIncomplete: true });
}

/**
 * Ocenia żądanie uprawnień i wyznacza rozstrzygnięcie bramki. Ocena zachowuje kolejność: serwer MCP,
 * reguły odmowy, blokada zakresu, podłoga trybu planowania, pytanie twarde o ścieżkę, fakty
 * nieustalone, reguły pytania, lista bezwarunkowego zezwolenia, tryb obejścia, ścieżka chroniona,
 * argument ukryty, kontrola bezpieczeństwa, ścieżka polecenia, reguły zezwolenia, tryb akceptacji
 * edycji, odczyt w zakresie oraz pytanie. Usterka samej oceny nigdy nie daje zgody.
 *
 * @param request Żądanie uprawnień poddawane ocenie.
 * @param context Kontekst bramki uprawnień.
 * @returns Rozstrzygnięcie bramki uprawnień.
 */
async function evaluate(request: PermissionRequest, context: GateContext): Promise<PermissionDecision> {
  if (typeof request?.tool !== "string" || request.tool === "") return failClosed(context);
  try {
    return await decide(request, context);
  } catch {
    return failClosed(context);
  }
}

export { evaluate, constraintsOf };
export type { GateContext, PermissionRequest };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------

// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe produktu Danaco Code udostępniane na warunkach licencji własnościowej;
// redystrybucja oraz modyfikacja bez pisemnej zgody podmiotu uprawnionego są zabronione.
// Wsparcie: support@danaco-group.pl.
// Koniec pliku.
