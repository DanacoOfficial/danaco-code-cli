// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: tree (składowa orkiestracji programu agents narzędzi natywnych Danaco Code).
// Odpowiedzialność: moduł przekształca surowe drzewo przebiegu w specyfikację węzłów agentów,
//   wachlarzy, potoków i paneli, kontroluje pola i identyfikatory węzłów, wykrywa kolizje zakresów
//   zapisu agentów równoległych oraz składa drzewo z listy zadań.
// Zależności: funkcja kontroli nakładania zakresów zapisu i typ żądania agenta z modułu `ports`.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { scopesOverlap } from "./ports.ts";
import type { AgentRequest } from "./ports.ts";

/** Rodzaj węzła drzewa przebiegu: agent, wachlarz zadań równoległych, potok kroków albo panel sędziów. */
type NodeKind = "agent" | "fanout" | "pipeline" | "panel";

/** Specyfikacja węzła agenta: identyfikator węzła i żądanie uruchomienia agenta. */
interface AgentSpec {
  kind: "agent";
  id: string;
  request: AgentRequest;
}

/** Specyfikacja węzła rozgałęzienia: identyfikator i węzły potomne. */
interface FanoutSpec {
  kind: "fanout";
  id: string;
  children: NodeSpec[];
  maxParallel: number;
  minSuccess: number;
}

/** Specyfikacja węzła potoku: identyfikator i kroki wykonywane kolejno. */
interface PipelineSpec {
  kind: "pipeline";
  id: string;
  steps: NodeSpec[];
}

/** Specyfikacja węzła panelu: identyfikator i agenci oceniający. */
interface PanelSpec {
  kind: "panel";
  id: string;
  judges: AgentSpec[];
  quorum: number;
  earlyStop: boolean;
}

/** Specyfikacja dowolnego węzła drzewa przebiegu. */
type NodeSpec = AgentSpec | FanoutSpec | PipelineSpec | PanelSpec;

/** Rozpoznane drzewo przebiegu: węzeł korzenia, wszystkie węzły, węzły agentów oraz wykryte naruszenia. */
interface ParsedTree {
  root: NodeSpec | null;
  nodes: NodeSpec[];
  agents: AgentSpec[];
  problems: string[];
}

/** Granice drzewa przebiegu ustalone przez Operatora: najwyższa liczba agentów i największa głębokość. */
interface TreeLimits {
  maxAgents: number;
  maxDepth: number;
}

type FieldKind = "text" | "integer" | "number" | "boolean" | "texts";
/** Surowy, niezwalidowany węzeł opisu przepływu. */
type RawNode = Record<string, unknown>;

/** Dopuszczalne typy agentów w opisie przepływu. */
const AGENT_TYPES = ["ogolny", "orkiestrator", "planowanie", "rozpoznanie", "weryfikator", "wykonawca"];
/** Dopuszczalne role agentów w opisie przepływu. */
const AGENT_ROLES = ["researcher", "executor", "controller", "debugger"];
/** Dopuszczalne poziomy wysiłku agentów w opisie przepływu. */
const AGENT_EFFORTS = ["low", "medium", "high", "xhigh", "max"];
const ID_PATTERN = /^[a-z][a-z0-9_-]{0,31}$/;

/** Dopuszczalne pola węzła agenta w opisie przepływu wraz z rodzajem wartości. */
const AGENT_FIELDS: Record<string, FieldKind> = {
  task: "text",
  description: "text",
  type: "text",
  role: "text",
  model: "text",
  effort: "text",
  directory: "text",
  max_turns: "integer",
  budget_usd: "number",
  write_scope: "texts",
  worktree: "boolean",
};

const ALLOWED_VALUES: Record<string, string[]> = { type: AGENT_TYPES, role: AGENT_ROLES, effort: AGENT_EFFORTS };

const NODE_KEYS: Record<NodeKind, string[]> = {
  agent: ["kind", "id", ...Object.keys(AGENT_FIELDS)],
  fanout: ["kind", "id", "children", "max_parallel", "min_success"],
  pipeline: ["kind", "id", "steps"],
  panel: ["kind", "id", "judges", "quorum", "early_stop"],
};

const LIST_KEY: Record<Exclude<NodeKind, "agent">, string> = { fanout: "children", pipeline: "steps", panel: "judges" };

/**
 * Rozstrzyga, czy wartość jest zwykłym obiektem, a więc ani tablicą, ani wartością `null`.
 *
 * @param value Sprawdzana wartość.
 * @returns `true`, gdy wartość jest surowym węzłem opisu przepływu.
 */
function isRecord(value: unknown): value is RawNode {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isText(value: unknown): boolean {
  return typeof value === "string" && value.trim() !== "";
}

const FIELD_CHECKS: Record<FieldKind, (value: unknown) => boolean> = {
  text: isText,
  integer: (value) => typeof value === "number" && Number.isInteger(value) && value >= 1,
  number: (value) => typeof value === "number" && Number.isFinite(value) && value >= 0,
  boolean: (value) => typeof value === "boolean",
  texts: (value) => Array.isArray(value) && value.length > 0 && value.every(isText),
};

function fieldMatches(value: unknown, kind: FieldKind): boolean {
  return FIELD_CHECKS[kind](value);
}

const FIELD_LABEL: Record<FieldKind, string> = {
  text: "niepusty napis",
  integer: "liczba całkowita od 1",
  number: "liczba nieujemna",
  boolean: "wartość logiczna",
  texts: "niepusta lista napisów",
};

function inferKind(raw: RawNode): NodeKind | null {
  const declared = raw["kind"];
  if (declared === "agent" || declared === "fanout" || declared === "pipeline" || declared === "panel") return declared;
  if (declared !== undefined) return null;
  if ("task" in raw) return "agent";
  if ("children" in raw) return "fanout";
  if ("steps" in raw) return "pipeline";
  return "judges" in raw ? "panel" : null;
}

/**
 * Przekształca surowe drzewo przebiegu z wywołania na specyfikację węzłów, gromadząc wszystkie
 * naruszenia naraz wraz z węzłami i węzłami agentów.
 */
class TreeParser {
  readonly problems: string[] = [];
  readonly nodes: NodeSpec[] = [];
  readonly agents: AgentSpec[] = [];
  readonly #ids = new Set<string>();
  readonly #defaults: RawNode;
  readonly #limits: TreeLimits;
  #counter = 0;

  constructor(defaults: RawNode, limits: TreeLimits) {
    this.#defaults = Object.fromEntries(Object.entries(defaults).filter(([name]) => name !== "task"));
    this.#limits = limits;
    for (const name of Object.keys(defaults))
      if (name === "task" || !(name in AGENT_FIELDS)) this.problems.push("defaults." + name + ": nieznane pole");
  }

  #identifier(raw: RawNode, path: string): string {
    const given = raw["id"];
    if (given === undefined) {
      do this.#counter += 1;
      while (this.#ids.has("n" + this.#counter));
      this.#ids.add("n" + this.#counter);
      return "n" + this.#counter;
    }
    if (typeof given !== "string" || !ID_PATTERN.test(given)) this.problems.push(path + ".id: mała litera, potem małe litery, cyfry, _ albo - (do 32 zn.)");
    else if (this.#ids.has(given)) this.problems.push(path + ".id: powtórzony identyfikator " + given);
    const id = String(given);
    this.#ids.add(id);
    return id;
  }

  #agentRequest(raw: RawNode, path: string): AgentRequest {
    const merged: RawNode = { ...this.#defaults, ...raw };
    const fields: RawNode = {};
    for (const [name, kind] of Object.entries(AGENT_FIELDS)) {
      const value = merged[name];
      if (value === undefined) continue;
      const allowed = ALLOWED_VALUES[name];
      if (!fieldMatches(value, kind)) this.problems.push(path + "." + name + ": oczekiwano: " + FIELD_LABEL[kind]);
      else if (allowed !== undefined && !allowed.includes(String(value))) this.problems.push(path + "." + name + ": dozwolone: " + allowed.join(", "));
      else fields[name] = value;
    }
    if (merged["task"] === undefined) this.problems.push(path + ".task: wymagane");
    for (const scope of (fields["write_scope"] as string[] | undefined) ?? [])
      if (!scope.startsWith("/")) this.problems.push(path + ".write_scope: ścieżka bezwzględna zamiast " + scope);
    return { task: "", ...fields } as AgentRequest;
  }

  #agent(raw: RawNode, path: string): AgentSpec {
    const spec: AgentSpec = { kind: "agent", id: this.#identifier(raw, path), request: this.#agentRequest(raw, path) };
    this.nodes.push(spec);
    this.agents.push(spec);
    if (this.agents.length === this.#limits.maxAgents + 1) this.problems.push("drzewo: więcej niż " + this.#limits.maxAgents + " agentów (limit Operatora)");
    return spec;
  }

  #members(raw: RawNode, kind: Exclude<NodeKind, "agent">, path: string, depth: number): NodeSpec[] {
    const key = LIST_KEY[kind];
    const list = raw[key];
    if (!Array.isArray(list) || list.length === 0) {
      this.problems.push(path + "." + key + ": wymagana niepusta lista węzłów");
      return [];
    }
    const members: NodeSpec[] = [];
    list.forEach((item, index) => {
      const member = this.node(item, path + "." + key + "[" + index + "]", depth + 1);
      if (member !== null) members.push(member);
    });
    return members;
  }

  #count(raw: RawNode, name: string, path: string, fallback: number, top: number): number {
    const value = raw[name];
    if (value === undefined) return fallback;
    if (typeof value === "number" && Number.isInteger(value) && value >= 1 && value <= top) return value;
    this.problems.push(path + "." + name + ": liczba całkowita od 1 do " + top);
    return fallback;
  }

  #group(raw: RawNode, kind: Exclude<NodeKind, "agent">, path: string, depth: number): NodeSpec {
    const id = this.#identifier(raw, path);
    const position = this.nodes.length;
    const members = this.#members(raw, kind, path, depth);
    const size = Math.max(members.length, 1);
    let spec: NodeSpec;
    if (kind === "pipeline") spec = { kind, id, steps: members };
    else if (kind === "fanout") spec = { kind, id, children: members, maxParallel: this.#count(raw, "max_parallel", path, 0, 64), minSuccess: this.#count(raw, "min_success", path, size, size) };
    else {
      const judges = members.filter((member): member is AgentSpec => member.kind === "agent");
      if (judges.length !== members.length) this.problems.push(path + ".judges: sędzią może być wyłącznie węzeł agenta");
      const earlyStop = raw["early_stop"];
      if (earlyStop !== undefined && typeof earlyStop !== "boolean") this.problems.push(path + ".early_stop: oczekiwano: wartość logiczna");
      spec = { kind, id, judges, quorum: this.#count(raw, "quorum", path, Math.floor(size / 2) + 1, size), earlyStop: earlyStop !== false };
    }
    this.nodes.splice(position, 0, spec);
    return spec;
  }

  /**
   * Przekształca pojedynczy surowy węzeł na jego specyfikację, rozpoznając rodzaj i kontrolując pola.
   *
   * @param value Surowy węzeł w postaci obiektu albo napisu z zadaniem agenta.
   * @param path Ścieżka węzła używana w opisach naruszeń.
   * @param depth Głębokość węzła w drzewie.
   * @returns Specyfikacja węzła albo wartość `null`, gdy węzła nie da się rozpoznać.
   */
  node(value: unknown, path: string, depth: number): NodeSpec | null {
    const raw: unknown = typeof value === "string" ? { task: value } : value;
    if (!isRecord(raw)) {
      this.problems.push(path + ": oczekiwano obiektu węzła albo napisu z zadaniem agenta");
      return null;
    }
    const kind = inferKind(raw);
    if (kind === null) {
      this.problems.push(path + ".kind: dozwolone: agent, fanout, pipeline, panel");
      return null;
    }
    if (depth > this.#limits.maxDepth) {
      this.problems.push(path + ": głębokość drzewa ponad " + this.#limits.maxDepth);
      return null;
    }
    for (const name of Object.keys(raw)) if (!NODE_KEYS[kind].includes(name)) this.problems.push(path + "." + name + ": nieznane pole węzła " + kind);
    return kind === "agent" ? this.#agent(raw, path) : this.#group(raw, kind, path, depth);
  }
}

/**
 * Zbiera rekurencyjnie wszystkich agentów zawartych w węźle.
 *
 * @param node Węzeł opisu przepływu.
 * @returns Tablica specyfikacji agentów.
 */
function agentsUnder(node: NodeSpec): AgentSpec[] {
  if (node.kind === "agent") return [node];
  return membersOf(node).flatMap(agentsUnder);
}

/**
 * Zwraca bezpośrednich członków węzła złożonego: kroki potoku, węzły potomne rozgałęzienia albo sędziów panelu.
 *
 * @param node Węzeł opisu przepływu.
 * @returns Tablica członków; pusta dla węzła agenta.
 */
function membersOf(node: NodeSpec): NodeSpec[] {
  if (node.kind === "agent") return [];
  if (node.kind === "pipeline") return node.steps;
  return node.kind === "fanout" ? node.children : node.judges;
}

function overlapping(left: AgentSpec, right: AgentSpec): boolean {
  const first = left.request.write_scope ?? [];
  const second = right.request.write_scope ?? [];
  return first.some((one) => second.some((other) => scopesOverlap(one, other)));
}

/**
 * Wyznacza wykaz par agentów pracujących równolegle, których zakresy zapisu nakładają się.
 *
 * @param node Węzeł drzewa przebiegu badany wraz z węzłami podrzędnymi.
 * @returns Lista opisów kolizji zakresów zapisu; lista pusta, gdy kolizji nie ma.
 */
function scopeConflicts(node: NodeSpec): string[] {
  const members = membersOf(node);
  const nested = members.flatMap(scopeConflicts);
  if (node.kind === "agent" || node.kind === "pipeline") return nested;
  const groups = members.map(agentsUnder);
  const found: string[] = [];
  groups.forEach((group, index) => {
    for (const later of groups.slice(index + 1))
      for (const left of group) for (const right of later) if (overlapping(left, right)) found.push("kolizja zakresu zapisu agentów równoległych: " + left.id + " i " + right.id);
  });
  return [...found, ...nested];
}

/**
 * Rozpoznaje drzewo przebiegu z surowej postaci, stosując wartości domyślne i granice oraz zbierając
 * naruszenia wraz z kolizjami zakresów zapisu.
 *
 * @param tree Surowe drzewo przebiegu z wywołania.
 * @param defaults Wartości domyślne pól agentów.
 * @param limits Granice drzewa przebiegu.
 * @returns Rozpoznane drzewo przebiegu wraz z wykrytymi naruszeniami.
 */
function parseTree(tree: unknown, defaults: RawNode, limits: TreeLimits): ParsedTree {
  const parser = new TreeParser(defaults, limits);
  const root = parser.node(tree, "tree", 1);
  if (root !== null) parser.problems.push(...scopeConflicts(root));
  return { root, nodes: parser.nodes, agents: parser.agents, problems: parser.problems };
}

/**
 * Składa surowe drzewo z listy zadań w postaci wachlarza, potoku albo panelu sędziów.
 *
 * @param shape Kształt drzewa wyznaczający rodzaj węzła grupującego.
 * @param tasks Lista zadań agentów.
 * @returns Surowe drzewo przebiegu złożone z podanych zadań.
 */
function treeFromShape(shape: string, tasks: string[]): RawNode {
  return { [LIST_KEY[shape as Exclude<NodeKind, "agent">]]: tasks };
}

export { AGENT_FIELDS, AGENT_TYPES, AGENT_ROLES, AGENT_EFFORTS, parseTree, treeFromShape, membersOf, agentsUnder, scopeConflicts, isRecord };
export type { NodeKind, AgentSpec, FanoutSpec, PipelineSpec, PanelSpec, NodeSpec, ParsedTree, TreeLimits, RawNode };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
