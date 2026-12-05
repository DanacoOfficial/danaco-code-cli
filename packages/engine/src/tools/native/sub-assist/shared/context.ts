// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/tools/native/sub-assist/shared/context.ts
// Responsibility:   Moduł context.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import type { ToolContext } from "../../core/index.ts";
import { SERVICES } from "./settings.ts";
import type { AssistSettings } from "./settings.ts";

interface MainMessage {
  role: "operator" | "agent" | "tool" | "system";
  text: string;
}

interface MainTask {
  id: string;
  subject: string;
  state: string;
}

/** Kontekst sesji głównej dostarczany przez Code CLI. */
interface MainSessionContext {
  /** Bieżąca rozmowa agenta głównego z Operatorem, od najstarszej wiadomości. */
  conversation: MainMessage[];
  cwd: string;
  tasks: MainTask[];
  /** Instrukcje projektu w brzmieniu, w jakim otrzymuje je agent główny. */
  instructions: string;
}

interface MainContextProvider {
  snapshot(): MainSessionContext | Promise<MainSessionContext>;
}

interface RenderedContext {
  text: string;
  connected: boolean;
  messages: number;
  omitted: number;
}

interface Kept {
  kept: string[];
  omitted: number;
}

const CUT_MARK = "[…pominięto początek…]\n";

/** Zachowuje najnowsze pozycje mieszczące się w budżecie; najnowsza zbyt długa traci początek. */
function keepNewest(items: readonly string[], budget: number): Kept {
  const kept: string[] = [];
  let used = 0;
  for (let index = items.length - 1; index >= 0; index -= 1) {
    const item = items[index] ?? "";
    if (used + item.length > budget) {
      if (kept.length > 0 || budget <= 0) return { kept, omitted: index + 1 };
      return { kept: [CUT_MARK + item.slice(item.length - budget)], omitted: index };
    }
    kept.unshift(item);
    used += item.length;
  }
  return { kept, omitted: 0 };
}

function cutTail(text: string, budget: number): string {
  return text.length <= budget ? text : text.slice(0, budget) + "\n[…pominięto " + (text.length - budget) + " zn. końca…]";
}

function emptyContext(cwd: string): MainSessionContext {
  return { conversation: [], cwd, tasks: [], instructions: "" };
}

function normalized(raw: Partial<MainSessionContext>, cwd: string): MainSessionContext {
  return {
    conversation: Array.isArray(raw.conversation) ? raw.conversation.filter((item) => typeof item?.text === "string") : [],
    cwd: typeof raw.cwd === "string" && raw.cwd !== "" ? raw.cwd : cwd,
    tasks: Array.isArray(raw.tasks) ? raw.tasks : [],
    instructions: typeof raw.instructions === "string" ? raw.instructions : "",
  };
}

/** Pobiera aktualny kontekst sesji głównej; bez podłączonego dostawcy zwraca kontekst pusty. */
async function readMainContext(context: ToolContext): Promise<{ snapshot: MainSessionContext; connected: boolean }> {
  let provider: MainContextProvider;
  try {
    provider = context.service<MainContextProvider>(SERVICES.mainContext);
  } catch {
    return { snapshot: emptyContext(context.cwd), connected: false };
  }
  return { snapshot: normalized(await provider.snapshot(), context.cwd), connected: true };
}

/**
 * Treść pochodząca od agenta głównego albo z wyniku narzędzia zapisana tak, aby nie dało się jej pomylić ze strukturą
 * żądania: znaki `<` i `>` jako encje, a nawias kwadratowy na początku wiersza (etykieta roli albo decyzji Operatora)
 * jako encja. Znaczniki bloków i etykiety w żądaniu pochodzą wtedy wyłącznie z kodu narzędzia.
 */
function inertText(text: string): string {
  return text.replace(/&(?=(?:lt|gt|#91);)/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/^([ \t]*)\[/gm, "$1&#91;");
}

function taskLines(tasks: readonly MainTask[]): string {
  return tasks.map((task) => "- [" + inertText(String(task.state)) + "] " + inertText(String(task.id)) + ": " + inertText(String(task.subject))).join("\n");
}

/** Składa blok kontekstu: instrukcje, katalog i zadania w całości, rozmowa od najnowszych w granicach budżetu. */
function renderMainContext(snapshot: MainSessionContext, connected: boolean, settings: AssistSettings): RenderedContext {
  const instructions = cutTail(inertText(snapshot.instructions.trim()), settings.instructionsChars);
  const tasks = cutTail(taskLines(snapshot.tasks), Math.floor(settings.mainContextChars / 4));
  const lines = snapshot.conversation.map((message) => "[" + inertText(String(message.role)).replace(/[\]\s]/g, "_") + "]\n" + inertText(message.text.trim()));
  const budget = Math.max(settings.mainContextChars - instructions.length - tasks.length, 0);
  const { kept, omitted } = keepNewest(lines, budget);
  const text = [
    '<kontekst_sesji_glownej podlaczony="' + (connected ? "tak" : "nie") + '">',
    "<katalog_roboczy>" + inertText(snapshot.cwd) + "</katalog_roboczy>",
    "<instrukcje_projektu>\n" + instructions + "\n</instrukcje_projektu>",
    "<stan_zadan>\n" + tasks + "\n</stan_zadan>",
    '<rozmowa wiadomosci="' + kept.length + '" pominieto_starszych="' + omitted + '">\n' + kept.join("\n\n") + "\n</rozmowa>",
    "</kontekst_sesji_glownej>",
  ].join("\n");
  return { text, connected, messages: kept.length, omitted };
}

export { keepNewest, cutTail, inertText, readMainContext, renderMainContext };
export type { MainMessage, MainTask, MainSessionContext, MainContextProvider, RenderedContext, Kept };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
