// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł: wbudowane polecenie sterowania zdalnego „/remote-control” Danaco Code.
// Odpowiedzialność: moduł udostępnia polecenie, które włącza, wyłącza i opisuje sterowanie tym urządzeniem z
// telefonu: uruchamianie nowych sesji, przejmowanie trwających, wiadomości, zatwierdzenia działań i obecność.
// Gdy brakuje adresu interfejsu danaco-code albo punktu bramy kanałów, polecenie zwraca komunikat
// „usługa niedostępna (do dokończenia)”.
// Zależności: moduł cloud sektora produktu oraz typy poleceń.

import { disableRemoteControl, enableRemoteControl, remoteControlStatus } from "../../cloud/remote-control.ts";
import { DanacoError } from "../../shared/index.ts";
import type { Command, CommandResult } from "../types.ts";

/** Funkcja zamienia błąd trybów chmurowych na komunikat polecenia. */
function failureText(error: unknown): CommandResult {
  if (error instanceof DanacoError) return { text: error.message };
  return { text: error instanceof Error ? error.message : String(error) };
}

/** Funkcja wykonuje polecenie „/remote-control”: włącza, wyłącza albo opisuje sterowanie zdalne tego urządzenia. */
async function runRemoteControl(args: string): Promise<CommandResult> {
  const value = args.trim();
  try {
    if (value === "status") return { text: remoteControlStatus() };
    if (value === "off") return { text: await disableRemoteControl() };
    return { text: await enableRemoteControl({ name: value === "" ? undefined : value, prefix: undefined }) };
  } catch (error) {
    return failureText(error);
  }
}

/** Ta stała opisuje polecenie, które włącza sterowanie tym urządzeniem z telefonu. */
const remoteControl: Command = {
  name: "remote-control",
  aliases: ["rc"],
  description: "Włącza sterowanie tym urządzeniem z telefonu: uruchamianie i przejmowanie sesji, wiadomości i zatwierdzenia.",
  argumentHint: "[nazwa | status | off]",
  kind: "local",
  run: (args) => runRemoteControl(args),
};

/**
 * Zwraca zestaw wbudowanych poleceń sterowania zdalnego.
 *
 * @returns Lista definicji poleceń zawierająca polecenie „/remote-control”.
 */
function remoteControlCommands(): Command[] {
  return [remoteControl];
}

export { remoteControlCommands, runRemoteControl };

// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe produktu Danaco Code udostępniane na warunkach licencji własnościowej;
// redystrybucja oraz modyfikacja bez pisemnej zgody podmiotu uprawnionego są zabronione.
// Wsparcie: support@danaco-group.pl.
// Koniec pliku.
