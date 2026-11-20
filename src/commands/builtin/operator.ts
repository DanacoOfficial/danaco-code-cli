// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Polecenia Operatora: kolejka promptów, okna asystentów, punkty kontrolne, ponowne wykonanie tury, przestrzeń robocza,
// załączniki, głos i agent debugowania. Każde zleca hostowi wywołanie narzędzia z rolą Operatora.

import type { Command, CommandResult } from "../types.ts";

/** Parametr pozycyjny: `nazwa`, `nazwa:int` albo `nazwa:list`; ostatni parametr tekstowy przyjmuje resztę wiersza. */
type Actions = Readonly<Record<string, readonly string[]>>;

interface Spec {
  name: string;
  tool: string;
  description: string;
  /** Polecenie narzędzia przy pustym argumencie. */
  fallback: string;
  actions: Actions;
  /** Okno asystenta bocznego, do którego należy polecenie. */
  window?: string;
  /** Stałe polecenie narzędzia: cały argument to parametry. */
  fixed?: string;
}

const GUARD_ACTIONS: Actions = {
  status: [],
  open: [],
  close: [],
  mode: ["mode", "autonomy"],
  trigger: ["trigger", "every_min:int"],
  assess: ["question"],
  tell: ["content"],
  approve: ["intervention_id"],
  dismiss: ["intervention_id", "reason"],
  interventions: ["scope"],
  ledger: ["scope"],
  ledger_confirm: ["agreement_id"],
  ledger_revoke: ["agreement_id", "reason"],
  events: ["after:int"],
};

const SPECS: readonly Spec[] = [
  {
    name: "queue",
    tool: "PromptQuery",
    description: "Kolejka promptów: dodaje, pokazuje i porządkuje pozycje wydawane po jednej na turę.",
    fallback: "list",
    actions: {
      count: [],
      list: ["scope"],
      show: ["item"],
      add: ["content"],
      edit: ["item", "content"],
      move: ["item", "position:int"],
      first: ["item"],
      last: ["item"],
      swap: ["item", "other"],
      order: ["items:list"],
      remove: ["item"],
      skip: ["item"],
      requeue: ["item"],
      clear: ["scope"],
      pause: [],
      resume: [],
    },
  },
  {
    name: "subprom",
    tool: "SubpromAssist",
    window: "subprom",
    description: "Okno asystenta promptu: redakcja polecenia i wysyłka do kolejki albo agenta.",
    fallback: "status",
    actions: {
      status: [],
      open: [],
      close: [],
      compose: ["content"],
      revise: ["remarks"],
      edit: ["content"],
      approve: ["target", "position:int"],
      reject: ["reason"],
      answer: ["answer"],
      list: ["scope"],
      show: ["proposal_id", "version:int"],
      events: ["after:int"],
    },
  },
  { name: "subcor", tool: "SubcorAssist", window: "subcor", description: "Okno koordynatora: tryb, sposób uruchamiania ocen, interwencje i rejestr ustaleń.", fallback: "status", actions: { ...GUARD_ACTIONS, process: [], review: [] } },
  {
    name: "subver",
    tool: "SubverAssist",
    window: "subver",
    description: "Okno weryfikatora: tryb, sposób uruchamiania ocen, werdykty i dowody.",
    fallback: "status",
    actions: { ...GUARD_ACTIONS, verdicts: ["outcome"], evidence: ["turn:int"], recheck: ["ticket"] },
  },
  {
    name: "checkpoint",
    tool: "SessionCheckpoint",
    description: "Punkty kontrolne: tworzy, pokazuje, porównuje i przywraca stan plików.",
    fallback: "list",
    actions: {
      create: ["label"],
      list: ["limit:int"],
      show: ["checkpoint_id"],
      diff: ["checkpoint_id", "against"],
      restore: ["checkpoint_id", "plan_id"],
      pin: ["checkpoint_id"],
      label: ["checkpoint_id", "label"],
      remove: ["checkpoint_ids:list"],
      settings: ["mode"],
    },
  },
  { name: "retry", tool: "SessionRewind", description: "Powtórz inaczej: ponawia ostatnią turę ze wskazówką; „run <plan>” wykonuje podgląd.", fallback: "retry", fixed: "retry", actions: { run: ["plan_id"], retry: ["hint"] } },
  {
    name: "rewind-change",
    tool: "SessionRewind",
    description: "Wraca do wskazanej tury ze zmienioną treścią polecenia; „run <plan>” wykonuje podgląd.",
    fallback: "list",
    fixed: "change",
    actions: { run: ["plan_id"], list: [], change: ["turn:int", "message"] },
  },
  {
    name: "workspace",
    tool: "SessionWorkspace",
    description: "Przestrzeń robocza: korzenie repozytoriów, tryb zapisu i stan.",
    fallback: "list",
    actions: { add: ["path", "alias", "mode"], remove: ["alias"], list: [], status: [], set: ["alias", "mode"], resolve: ["address"], diff: [], checkpoint: ["label"] },
  },
  {
    name: "attach",
    tool: "SessionAttach",
    description: "Załączniki: przekazuje agentowi pliki, pokazuje i usuwa załączone.",
    fallback: "list",
    actions: { add: ["paths:list"], list: [], show: ["attachment_id"], remove: ["attachment_ids:list"], export: ["attachment_id", "target"] },
  },
  {
    name: "voice",
    tool: "MediaVoice",
    description: "Głos: dyktowanie, odczyt odpowiedzi, rozmowa i zatrzymanie.",
    fallback: "status",
    actions: { listen: ["file_path"], speak: ["text"], talk: ["file_path"], stop: ["session_id"], status: [], voices: [] },
  },
  {
    name: "debug",
    tool: "AgentDebug",
    description: "Agent debugowania z blokadą końca tury do pełnego pokrycia odczytu.",
    fallback: "list",
    actions: { start: ["repository", "goal"], status: ["run_id"], coverage: ["run_id"], findings: ["run_id"], stop: ["run_id", "reason"], list: [] },
  },
];

function typed(kind: string | undefined, value: string): unknown {
  if (kind === "int") return Number.parseInt(value, 10);
  if (kind === "list") return value.split(/\s+/).filter((item) => item !== "");
  return value;
}

/** Każdy parametr poza ostatnim przyjmuje jedno słowo; brakujące parametry są pomijane, a brak zgłasza narzędzie. */
function bind(fields: readonly string[], rest: string): Record<string, unknown> {
  const input: Record<string, unknown> = {};
  let remaining = rest.trim();
  fields.forEach((field, index) => {
    if (remaining === "") return;
    const [name = "", kind] = field.split(":");
    const cut = index === fields.length - 1 ? -1 : remaining.search(/\s/);
    const value = cut === -1 ? remaining : remaining.slice(0, cut);
    remaining = cut === -1 ? "" : remaining.slice(cut).trim();
    const parsed = typed(kind, value);
    if (typeof parsed !== "number" || Number.isFinite(parsed)) input[name] = parsed;
  });
  return input;
}

function split(args: string): { head: string; rest: string } {
  const trimmed = args.trim();
  const cut = trimmed.search(/\s/);
  return cut === -1 ? { head: trimmed, rest: "" } : { head: trimmed.slice(0, cut), rest: trimmed.slice(cut + 1) };
}

/** Nazwa polecenia narzędzia: pierwsze słowo argumentu, a w poleceniu stałym słowo `run` albo polecenie stałe. */
function resolve(spec: Spec, args: string): { verb: string; rest: string } | undefined {
  const { head, rest } = split(args);
  if (head === "") return { verb: spec.fallback, rest: "" };
  if (Object.hasOwn(spec.actions, head) && (spec.fixed === undefined || head === "run" || head === "list")) return { verb: head, rest };
  return spec.fixed === undefined ? undefined : { verb: spec.fixed, rest: args };
}

function run(spec: Spec, args: string): CommandResult {
  const resolved = resolve(spec, args);
  if (resolved === undefined) return { text: "Polecenia /" + spec.name + ": " + Object.keys(spec.actions).join(", ") + "." };
  const action = resolved.verb === "run" ? (spec.fixed ?? "run") : resolved.verb;
  const input = { action, ...bind(spec.actions[resolved.verb] ?? [], resolved.rest) };
  return { text: "", effect: { kind: "operatorTool", tool: spec.tool, input, ...(spec.window === undefined ? {} : { window: spec.window }) } };
}

function hint(spec: Spec): string {
  return spec.fixed === undefined ? "<" + Object.keys(spec.actions).join("|") + "> […]" : "<" + (spec.actions[spec.fixed] ?? []).map((field) => field.split(":")[0]).join("> <") + "> | run <plan>";
}

function operatorCommands(): Command[] {
  return SPECS.map((spec) => ({ name: spec.name, aliases: [], description: spec.description, argumentHint: hint(spec), kind: "local", run: (args) => run(spec, args) }));
}

export { operatorCommands };
