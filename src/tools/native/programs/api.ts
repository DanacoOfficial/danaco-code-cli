// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0

import type { ToolContext } from "../core/index.ts";
import { openCatalog } from "./catalog.ts";
import { cardEtag, compactCard, missingCards, readMarks, writeMarks } from "./cards.ts";
import { readProgramsSettings } from "./settings.ts";

/** Wąski interfejs programu `programs` dla innych programów (usługa `programs`): stan odczytu kart w sesji. */
interface ProgramsCards {
  /** Programy polecenia wymagające karty, której w tej sesji nie odczytano. */
  missing(command: string, context: ToolContext): string[];
  /** Karty skrócone wskazanych programów; zapisuje je jako odczytane. */
  deliver(names: readonly string[], context: ToolContext): string;
}

function catalogOf(context: ToolContext) {
  return openCatalog(readProgramsSettings(context.env, context.session.area("programs")));
}

const programsCards: ProgramsCards = {
  missing(command, context) {
    return missingCards(catalogOf(context), command, readMarks(context));
  },
  deliver(names, context) {
    const catalog = catalogOf(context);
    const read = new Map<string, string>();
    const cards: string[] = [];
    for (const requested of names) {
      const name = catalog.resolveName(requested);
      const entry = catalog.entries.get(name);
      if (entry === undefined) continue;
      const etag = cardEtag(entry, catalog.skills.get(catalog.entrySkill(name) ?? "") ?? null);
      read.set(name, etag);
      cards.push(compactCard(entry, etag));
    }
    writeMarks(context, read);
    return cards.join("\n\n");
  },
};

export { programsCards };
export type { ProgramsCards };
