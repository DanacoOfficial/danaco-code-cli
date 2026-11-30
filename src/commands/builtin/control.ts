// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł: wbudowane polecenia sterujące wiersza poleceń „/” Danaco Code.
// Odpowiedzialność: moduł udostępnia polecenia zmieniające stan sesji, to jest rozpoczęcie nowej
// sesji, kompakcję rozmowy, wybór modelu i trybu uprawnień, wznowienie sesji, otwarcie konfiguracji
// oraz zakończenie pracy; każde polecenie zleca czynność hostowi przez efekt i nie sięga do rdzenia
// Code CLI, ponieważ sposób wykonania zależy od trybu uruchomienia.
// Zależności: moduł korzysta z listy trybów uprawnień i funkcji ich rozpoznawania modułu uprawnień
// oraz z typu Command modułu typów poleceń.

import { EXTERNAL_PERMISSION_MODES, parseExternalMode } from "../../permissions/modes.ts";
import type { Command } from "../types.ts";

/** Polecenie rozpoczynające nową sesję z pustym kontekstem; poprzednia sesja pozostaje na dysku. */
const clear: Command = {
  name: "clear",
  aliases: ["new"],
  description: "Rozpoczyna nową sesję z pustym kontekstem; poprzednia zostaje na dysku.",
  argumentHint: "",
  kind: "local",
  run: () => ({ text: "Rozpoczęto nową sesję.", effect: { kind: "clear" } }),
};

/** Polecenie streszczające bieżącą rozmowę i skracające kontekst; argument wskazuje przedmiot
 * streszczenia. */
const compact: Command = {
  name: "compact",
  aliases: [],
  description: "Streszcza bieżącą rozmowę i skraca kontekst; tekst po poleceniu wskazuje, na czym skupić streszczenie.",
  argumentHint: "[instrukcje streszczenia]",
  kind: "local",
  run: (args) => ({ text: "", effect: { kind: "compact", instructions: args.trim() } }),
};

/** Polecenie przedstawiające model bieżącej sesji oraz zmieniające go po podaniu znanego
 * oznaczenia; nieznane oznaczenie kończy się komunikatem bez zmiany stanu. */
const model: Command = {
  name: "model",
  aliases: [],
  description: "Pokazuje model sesji albo ustawia nowy po podaniu oznaczenia.",
  argumentHint: "[oznaczenie modelu]",
  kind: "local",
  run: (args, ctx) => {
    if (args === "") {
      const list = ctx.models.map((entry) => entry.code + " (" + entry.label + ")").join(", ");
      return { text: "Model: " + (ctx.model || "—") + ". Dostępne: " + (list || "—") + "." };
    }
    const known = ctx.models.some((entry) => entry.code === args);
    if (!known) return { text: "Nieznane oznaczenie modelu: " + args + "." };
    return { text: "Zmieniono model na " + args + ".", effect: { kind: "setModel", model: args } };
  },
};

/** Polecenie przedstawiające tryb uprawnień bieżącej sesji oraz zmieniające go po podaniu nazwy;
 * nieznana nazwa kończy się komunikatem bez zmiany stanu. */
const permissions: Command = {
  name: "permissions",
  aliases: ["permission", "allowed-tools"],
  description: "Pokazuje tryb uprawnień albo ustawia nowy po podaniu nazwy; zapis manual oznacza default.",
  argumentHint: "[tryb]",
  kind: "local",
  run: (args, ctx) => {
    if (args === "") return { text: "Tryb uprawnień: " + (ctx.permissionMode || "—") + ". Dostępne: " + EXTERNAL_PERMISSION_MODES.join(", ") + "." };
    const mode = parseExternalMode(args);
    if (mode === undefined) return { text: "Nieznany tryb uprawnień: " + args + "." };
    return { text: "Tryb uprawnień: " + mode + " (o ile jest dostępny w tej sesji).", effect: { kind: "setPermissionMode", mode } };
  },
};

/** Polecenie wznawiające zapisaną sesję o podanym identyfikatorze albo tytule; bez argumentu zleca
 * przedstawienie najnowszych sesji katalogu roboczego. */
const resume: Command = {
  name: "resume",
  aliases: ["continue"],
  description: "Wznawia zapisaną sesję o podanym identyfikatorze albo tytule; bez argumentu pokazuje najnowsze sesje katalogu roboczego.",
  argumentHint: "[identyfikator albo tytuł sesji]",
  kind: "local",
  run: (args) => ({ text: "", effect: args === "" ? { kind: "resume" } : { kind: "resume", sessionId: args } }),
};

/** Polecenie otwierające konfigurację produktu Danaco Code. */
const config: Command = {
  name: "config",
  aliases: [],
  description: "Otwiera konfigurację Danaco Code.",
  argumentHint: "",
  kind: "local",
  run: () => ({ text: "Otwieranie konfiguracji.", effect: { kind: "openConfig" } }),
};

/** Polecenie kończące bieżącą sesję. */
const exitCommand: Command = {
  name: "exit",
  aliases: ["quit"],
  description: "Kończy sesję.",
  argumentHint: "",
  kind: "local",
  run: () => ({ text: "Kończenie sesji.", effect: { kind: "quit" } }),
};

/**
 * Zwraca zestaw wbudowanych poleceń sterujących.
 *
 * @returns Lista definicji poleceń sterujących stanem sesji.
 */
function controlCommands(): Command[] {
  return [clear, compact, model, permissions, resume, config, exitCommand];
}

export { controlCommands };

// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe produktu Danaco Code udostępniane na warunkach licencji własnościowej;
// redystrybucja oraz modyfikacja bez pisemnej zgody podmiotu uprawnionego są zabronione.
// Wsparcie: support@danaco-group.pl.
// Koniec pliku.
