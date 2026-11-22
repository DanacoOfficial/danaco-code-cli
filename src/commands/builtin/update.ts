// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł: wbudowane polecenie update wiersza poleceń „/” Danaco Code.
// Odpowiedzialność: moduł udostępnia polecenie sprawdzające dostępność nowszej wersji Code CLI oraz
// instalujące ją z weryfikacją sumy SHA-256 i podpisu manifestu wydania; polecenie deleguje pracę do
// sektora samoaktualizacji i przedstawia wynik lub przyczynę niepowodzenia w postaci tekstu.
// Zależności: moduł korzysta z funkcji checkForUpdate i runUpdate oraz z klasy UpdateError sektora
// samoaktualizacji, a także z typów Command i CommandResult modułu typów poleceń.

import { UpdateError, checkForUpdate, runUpdate } from "../../update/index.ts";
import type { UpdateOptions } from "../../update/index.ts";
import type { Command, CommandResult } from "../types.ts";

/** Komunikat opisujący poprawną składnię wywołania polecenia update. */
const USAGE = "Użycie: /update [check]";

/**
 * Wykonuje polecenie update. Argument `check` ogranicza działanie do sprawdzenia dostępności
 * nowszej wersji, a brak argumentu sprawdza dostępność i instaluje nowszą wersję.
 *
 * @param args Argument polecenia: pusty albo `check`.
 * @param currentVersion Wersja bieżąca zgłoszona przez migawkę stanu sesji; pusta wartość oznacza wersję wbudowaną.
 * @param options Opcje przekazywane do sektora samoaktualizacji, w szczególności wstrzykiwane zależności.
 * @returns Obietnica rozwiązywana wynikiem polecenia z tekstem dla użytkownika; błąd sektora
 *   samoaktualizacji jest przedstawiany jako komunikat z kodem błędu.
 */
async function runUpdateCommand(args: string, currentVersion: string, options: UpdateOptions = {}): Promise<CommandResult> {
  const action = args.trim().toLowerCase();
  if (action !== "" && action !== "check") return { text: USAGE };
  const resolved: UpdateOptions = currentVersion === "" ? options : { ...options, currentVersion };
  try {
    if (action === "check") {
      const check = await checkForUpdate(resolved);
      if (!check.available) return { text: `Zainstalowana wersja ${check.currentVersion} jest aktualna (kanał ${check.channel}).` };
      return { text: `Dostępna jest wersja ${check.latestVersion} (zainstalowana: ${check.currentVersion}). Polecenie /update instaluje nową wersję.` };
    }
    const result = await runUpdate(resolved);
    if (result.status === "up-to-date") return { text: `Zainstalowana wersja ${result.currentVersion} jest aktualna.` };
    return {
      text: `Zainstalowano wersję ${result.latestVersion}. Poprzednia wersja znajduje się w pliku ${result.backupPath ?? ""}. Uruchom Code CLI ponownie, aby korzystać z nowej wersji.`,
    };
  } catch (error) {
    if (error instanceof UpdateError) return { text: `Aktualizacja nie powiodła się (${error.code}): ${error.message}` };
    throw error;
  }
}

/** Polecenie sprawdzające dostępność i instalujące nowszą wersję Code CLI. */
const update: Command = {
  name: "update",
  aliases: [],
  description: "Sprawdza dostępność nowszej wersji Code CLI i instaluje ją po weryfikacji sumy SHA-256 i podpisu.",
  argumentHint: "[check]",
  kind: "local",
  run: (args, context) => runUpdateCommand(args, context.danacoVersion),
};

/**
 * Zwraca zestaw wbudowanych poleceń samoaktualizacji.
 *
 * @returns Lista definicji poleceń zawierająca polecenie update.
 */
function updateCommands(): Command[] {
  return [update];
}

export { updateCommands, runUpdateCommand };

// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe produktu Danaco Code udostępniane na warunkach licencji własnościowej;
// redystrybucja oraz modyfikacja bez pisemnej zgody podmiotu uprawnionego są zabronione.
// Wsparcie: support@danaco-group.pl.
// Koniec pliku.
