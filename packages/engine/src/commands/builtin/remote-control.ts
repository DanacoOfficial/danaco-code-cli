// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/commands/builtin/remote-control.ts
// Responsibility:   moduł udostępnia polecenie, które włącza, wyłącza i opisuje sterowanie tym urządzeniem z telefonu: uruchamianie nowych sesji, przejmowanie trwających, wiadomości, zatwierdzenia działań i obecność. Gdy brakuje adresu interfejsu danaco-code albo punktu bramy kanałów, polecenie zwraca komunikat „usługa niedostępna (do dokończenia)”.
// Dependencies:     moduł cloud sektora produktu oraz typy poleceń.
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { disableRemoteControl, enableRemoteControl, remoteControlStatus } from "../../cloud/remote-control.ts";
import { DanacoError } from "@danaco-code-cli/shared/index.ts";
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

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
