// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Polecenie /cache: panel cache promptu z dziennika sesji, wiersz statusu, wyjaśnienie
// unieważnienia, symulacja polityk i nazwa aktywnego planisty znaczników.

import { cachePanelModel, cachePanelText } from "../../view/cache-panel.ts";
import type { CacheSection } from "../../view/cache-panel.ts";
import type { Command, CommandContext, CommandResult } from "../types.ts";

const USAGE = "Użycie: /cache [status | markers | explain | simulate | planner]";

const SECTIONS: Readonly<Record<string, readonly CacheSection[]>> = {
  "": ["status", "markers", "invalidation", "simulation"],
  markers: ["markers"],
  explain: ["invalidation"],
  simulate: ["simulation"],
};

function runCache(args: string, context: CommandContext, now: number): CommandResult {
  const inspection = context.cache;
  if (inspection === undefined) return { text: "Dane cache promptu są niedostępne w tej sesji." };
  const action = args.trim().toLowerCase();
  if (action === "status") return { text: inspection.status.statusLine };
  if (action === "planner")
    return { text: "Planista znaczników: " + inspection.status.planner + ". Zmienna DANACO_CACHE_PLANNER (prototype albo allocator) wybiera planistę od następnej sesji." };
  const sections = SECTIONS[action];
  if (sections === undefined) return { text: USAGE };
  const panel = inspection.panel();
  return { text: cachePanelText(panel, now, sections), view: cachePanelModel(panel, now) };
}

const cache: Command = {
  name: "cache",
  aliases: [],
  description: "Pokazuje panel cache promptu: trafienia, znaczniki ostatniego żądania, unieważnienie i symulację polityk.",
  argumentHint: "[status | markers | explain | simulate | planner]",
  kind: "local",
  run: (args, context) => runCache(args, context, Date.now()),
};

function cacheCommands(): Command[] {
  return [cache];
}

export { cacheCommands, runCache };
