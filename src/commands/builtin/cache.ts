// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł: wbudowane polecenie cache wiersza poleceń „/” Danaco Code.
// Odpowiedzialność: moduł udostępnia polecenie przedstawiające panel cache promptu z dziennika
// sesji, obejmujący wiersz statusu, wyjaśnienie unieważnienia, symulację polityk oraz nazwę
// aktywnego planisty znaczników; polecenie buduje tekst oraz model widoku z danych inspekcji
// cache dostępnych w migawce stanu.
// Zależności: moduł korzysta z funkcji budujących model i tekst panelu cache oraz typu CacheSection
// modułu widoku panelu cache, a także z typów Command, CommandContext i CommandResult modułu typów
// poleceń.

import { cachePanelModel, cachePanelText } from "../../view/cache-panel.ts";
import type { CacheSection } from "../../view/cache-panel.ts";
import type { Command, CommandContext, CommandResult } from "../types.ts";

/** Komunikat opisujący poprawną składnię wywołania polecenia cache. */
const USAGE = "Użycie: /cache [status | markers | explain | simulate | planner]";

/** Odwzorowanie argumentu polecenia na zestaw sekcji panelu cache prezentowanych w odpowiedzi. */
const SECTIONS: Readonly<Record<string, readonly CacheSection[]>> = {
  "": ["status", "markers", "invalidation", "simulation"],
  markers: ["markers"],
  explain: ["invalidation"],
  simulate: ["simulation"],
};

/**
 * Wykonuje polecenie cache dla przekazanego argumentu i migawki stanu, budując tekst oraz, dla
 * sekcji panelu, model widoku. Argument `status` zwraca wiersz statusu, argument `planner` nazwę
 * aktywnego planisty znaczników, a argumenty odwzorowane na sekcje panelu zwracają jego tekst i
 * model; nierozpoznany argument zwraca komunikat o składni.
 *
 * @param args Argument polecenia wskazujący żądaną sekcję albo czynność.
 * @param context Migawka stanu sesji zawierająca opcjonalne dane inspekcji cache.
 * @param now Bieżący znacznik czasu wykorzystywany przy renderowaniu panelu.
 * @returns Wynik polecenia z tekstem oraz, dla sekcji panelu, modelem widoku; przy braku danych
 *   inspekcji cache zwraca komunikat o niedostępności.
 */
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

/** Polecenie przedstawiające panel cache promptu: trafienia, znaczniki ostatniego żądania,
 * unieważnienie, symulację polityk oraz nazwę aktywnego planisty znaczników. */
const cache: Command = {
  name: "cache",
  aliases: [],
  description: "Pokazuje panel cache promptu: trafienia, znaczniki ostatniego żądania, unieważnienie i symulację polityk.",
  argumentHint: "[status | markers | explain | simulate | planner]",
  kind: "local",
  run: (args, context) => runCache(args, context, Date.now()),
};

/**
 * Zwraca zestaw wbudowanych poleceń cache.
 *
 * @returns Lista definicji poleceń cache zawierająca polecenie panelu cache promptu.
 */
function cacheCommands(): Command[] {
  return [cache];
}

export { cacheCommands, runCache };

// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe produktu Danaco Code udostępniane na warunkach licencji własnościowej;
// redystrybucja oraz modyfikacja bez pisemnej zgody podmiotu uprawnionego są zabronione.
// Wsparcie: support@danaco-group.pl.
// Koniec pliku.
