// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: definitions (sektor narzędzi natywnych Danaco Code).
// Odpowiedzialność: moduł prowadzi stan załadowania definicji narzędzi w sesji oraz składa zdarzenia
//   doręczenia definicji. Utrwala pełną definicję narzędzia w katalogu sesji, przygotowuje skróconą
//   treść do kontekstu w granicach limitu znaków, prowadzi osobny stan załadowania dla każdej rozmowy
//   oraz ponownie doręcza wskazane definicje po zagęszczeniu kontekstu.
// Zależności: moduł `node:crypto`, typy katalogu narzędzi, kontrakt zegara, typy zdarzeń doręczeń,
//   funkcja kształtowania wyniku oraz magazyn plików sesji.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { createHash } from "node:crypto";
import type { LoadedDefinition, SchemaDocument, ToolCatalog } from "./catalog.ts";
import type { Clock } from "./clock.ts";
import type { DefinitionEvent, DefinitionReason } from "./delivery.ts";
import { shapeResult } from "./result.ts";
import type { SessionStore } from "./session.ts";

/** Obszar katalogu sesji ze stanem załadowania i pełnymi definicjami narzędzi. */
const CATALOG_AREA = "catalog";

interface LoadedEntry {
  at: number;
  by: string;
}

interface LoadedState {
  seq: number;
  tools: Record<string, LoadedEntry>;
}

/** Limity znaków doręczanej definicji: całe zdarzenie oraz część zasadnicza skilla. */
interface DefinitionLimits {
  /** Limit znaków całego zdarzenia. */
  total: number;
  /** Limit znaków części zasadniczej skilla. */
  skill: number;
}

/** Zależności zarządcy definicji: katalog narzędzi, magazyn sesji, zegar, znacznik zlecającego, limity i audyt. */
interface DefinitionHost {
  catalog: ToolCatalog;
  session: SessionStore;
  clock: Clock;
  /** Znacznik zlecającego: stan załadowania jest osobny dla każdej rozmowy Code CLI. */
  origin: string;
  limits: () => DefinitionLimits;
  audit: (event: Record<string, unknown>) => void;
}

/** Żądanie doręczenia definicji: powód, identyfikator zdarzenia, polecenie, opis błędów oraz obecność skilla. */
interface DefinitionRequest {
  reason: DefinitionReason;
  /** Identyfikator zdarzenia; pierwsze wywołanie podaje identyfikator zadania. */
  id?: string;
  command?: string | null;
  problems?: string;
  /** `false` pomija skill: narzędzie było już załadowane, a agent potrzebuje samego schematu. */
  skill?: boolean;
}

const REASONS: Record<DefinitionReason, string> = {
  first_call: "pierwsze wywołanie w sesji",
  invalid_arguments: "wywołanie odrzucone, niczego nie wykonano",
  explicit: "definicja na żądanie, narzędzie nie zostało wykonane",
  compaction: "ponowne doręczenie po kompakcji kontekstu",
};

function stateFile(origin: string): string {
  const key = origin === "" ? "session" : createHash("sha256").update(origin, "utf8").digest("hex").slice(0, 12);
  return CATALOG_AREA + "/loaded-" + key + ".json";
}

function readState(session: SessionStore, file: string): LoadedState {
  try {
    const parsed = JSON.parse(session.read(file) ?? "null") as Partial<LoadedState> | null;
    if (parsed !== null && typeof parsed === "object" && typeof parsed.tools === "object" && parsed.tools !== null) return { seq: Number(parsed.seq) || 0, tools: { ...parsed.tools } };
  } catch {
    return { seq: 0, tools: {} };
  }
  return { seq: 0, tools: {} };
}

function commandLines(schema: SchemaDocument): string {
  if (schema.commands === null) return "";
  const { parameter, entries } = schema.commands;
  const fallback = schema.commands.default === null ? "wymagany" : "domyślnie " + schema.commands.default;
  const lines = Object.entries(entries).map(([name, entry]) => "- " + name + ": " + entry.description + "; wymagane: " + (entry.required.join(", ") || "brak") + "; parametry: " + (entry.parameters.join(", ") || "brak"));
  return "Polecenia (parametr " + parameter + ", " + fallback + "):\n" + lines.join("\n") + "\n";
}

/** Pełna definicja zapisywana w katalogu sesji: schemat i cały skill. */
function fullText(definition: LoadedDefinition): string {
  const skill = definition.skill ?? "Skill narzędzia nie ma jeszcze treści w pluginie " + definition.plugin + ".";
  return "# Definicja narzędzia " + definition.tool + "\n\nPlugin: " + definition.plugin + ". Program: " + definition.program + ".\n\n## Schemat wejścia\n\n```json\n" + JSON.stringify(definition.schema, null, 2) + "\n```\n\n" + skill + "\n";
}

function headline(definition: LoadedDefinition, request: DefinitionRequest): string {
  const work = request.reason === "first_call" && request.id !== undefined ? "; wywołanie " + request.id + " zostało przyjęte i jest wykonywane" : "";
  const problems = request.problems === undefined ? "" : "\nBłędy wywołania: " + request.problems;
  return "Definicja narzędzia " + definition.tool + " (plugin " + definition.plugin + "): " + REASONS[request.reason] + work + "." + problems;
}

/** Treść do kontekstu: schemat w całości, część zasadnicza skilla w granicy limitu, reszta pod ścieżką. */
function contextText(definition: LoadedDefinition, request: DefinitionRequest, limits: DefinitionLimits, path: string): string {
  const schema = "Schemat wejścia:\n" + JSON.stringify(definition.schema.input_schema) + "\n" + commandLines(definition.schema);
  let skill = "";
  if (request.skill !== false) skill = definition.essential === "" ? "Skill: brak treści w pluginie.\n" : "Skill, część zasadnicza:\n" + shapeResult(definition.essential, limits.skill, path).text + "\n";
  return headline(definition, request) + "\n" + schema + skill + "Pełna definicja (schemat i cały skill): " + path;
}

/** Stan załadowania definicji w sesji i składanie zdarzeń `definition`. */
class DefinitionLoader {
  readonly #host: DefinitionHost;
  readonly #file: string;
  #state: LoadedState;

  constructor(host: DefinitionHost) {
    this.#host = host;
    this.#file = stateFile(host.origin);
    this.#state = readState(host.session, this.#file);
  }

  /** Rozstrzyga, czy definicja narzędzia jest już załadowana w kontekście bieżącej rozmowy. */
  isLoaded(tool: string): boolean {
    return this.#state.tools[tool] !== undefined;
  }

  /** Narzędzia, których definicja jest w kontekście agenta. */
  loaded(): string[] {
    return Object.keys(this.#state.tools).sort();
  }

  /** Zdarzenie definicji narzędzia; oznacza narzędzie jako załadowane, gdy niesie skill. */
  event(tool: string, request: DefinitionRequest): DefinitionEvent {
    const definition = this.#host.catalog.load(tool);
    const full = fullText(definition);
    let path = "";
    try {
      path = this.#host.session.write(CATALOG_AREA + "/" + tool + ".md", full);
    } catch {
      path = "";
    }
    this.#state.seq += 1;
    const id = request.id ?? "definition-" + this.#state.seq;
    const limits = this.#host.limits();
    const shaped = shapeResult(contextText(definition, { ...request, id }, limits, path), limits.total, path);
    const withSkill = request.skill !== false;
    if (withSkill) this.#state.tools[tool] = { at: this.#host.clock.now(), by: id };
    this.#save();
    this.#host.audit({ event: "definition", tool, reason: request.reason, chars: full.length, delivered: shaped.text.length });
    return {
      type: "definition",
      id,
      tool,
      command: request.command ?? null,
      at: this.#host.clock.now(),
      text: shaped.text,
      plugin: definition.plugin,
      reason: request.reason,
      chars: full.length,
      omitted: Math.max(0, full.length - shaped.text.length),
      definitionPath: path,
      skill: withSkill && definition.skill !== null,
    };
  }

  /** Kompakcja kontekstu: definicje przestają być załadowane, a wskazane wracają od razu. */
  compacted(redeliver: readonly string[]): { reset: string[]; events: DefinitionEvent[] } {
    const reset = this.loaded();
    this.#state.tools = {};
    this.#save();
    const events = [...new Set(redeliver)].map((tool) => this.event(tool, { reason: "compaction" }));
    return { reset, events };
  }

  #save(): void {
    try {
      this.#host.session.write(this.#file, JSON.stringify(this.#state));
    } catch (failure) {
      this.#host.audit({ event: "definition_state_failed", reason: failure instanceof Error ? failure.message : String(failure) });
    }
  }
}

export { CATALOG_AREA, DefinitionLoader };
export type { DefinitionHost, DefinitionLimits, DefinitionRequest };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
