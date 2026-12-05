// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/commands/builtin/cloud.ts
// Responsibility:   moduł udostępnia polecenia „/remote-env” (wybór środowiska domyślnego konta) oraz „/teleport” (przeniesienie sesji z chmury Danaco na to urządzenie). Gdy brakuje adresu interfejsu danaco-code albo któregoś punktu bramy, polecenia zwracają komunikat „usługa niedostępna (do dokończenia)”.
// Dependencies:     moduł cloud sektora produktu oraz typy poleceń.
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { formatEnvironmentList, setDefaultEnvironment } from "../../cloud/environments.ts";
import { cloudRuntime } from "../../cloud/runtime.ts";
import { localSessionsRoot, teleportSession } from "../../cloud/teleport.ts";
import { DanacoError } from "@danaco-code-cli/shared/index.ts";
import type { Command, CommandResult } from "../types.ts";

/** Funkcja zamienia błąd trybów chmurowych na komunikat polecenia. */
function failureText(error: unknown): CommandResult {
  if (error instanceof DanacoError) return { text: error.message };
  return { text: error instanceof Error ? error.message : String(error) };
}

/** Funkcja wykonuje polecenie „/remote-env”: bez argumentu wypisuje środowiska, z argumentem ustawia środowisko domyślne. */
async function runRemoteEnv(args: string): Promise<CommandResult> {
  try {
    const api = cloudRuntime().createApi();
    const selector = args.trim();
    if (selector === "") {
      const list = await api.listEnvironments();
      return { text: `${formatEnvironmentList(list)}\nUstaw środowisko domyślne poleceniem /remote-env <identyfikator|nazwa|numer>.` };
    }
    const chosen = await setDefaultEnvironment(api, selector);
    return { text: `Środowisko domyślne dla agentów w chmurze: ${chosen.name} (${chosen.id}).` };
  } catch (error) {
    return failureText(error);
  }
}

/** Funkcja wykonuje polecenie „/teleport”: bez argumentu wypisuje sesje w chmurze, z argumentem przenosi sesję na to urządzenie. */
async function runTeleport(args: string): Promise<CommandResult> {
  try {
    const runtime = cloudRuntime();
    const api = runtime.createApi();
    const selector = args.trim();
    if (selector === "") {
      const list = await api.listSessions({ limit: 20 });
      if (list.sessions.length === 0) return { text: "Konto nie ma sesji w chmurze do przeniesienia." };
      const lines = list.sessions.map((session) => `${session.id}  [${session.status}]  ${session.title === "" ? "(bez tytułu)" : session.title}`);
      return { text: `Sesje w chmurze:\n${lines.join("\n")}\nPrzenieś sesję poleceniem /teleport <identyfikator>.` };
    }
    const result = await teleportSession({ api, io: { write: runtime.log }, root: localSessionsRoot(runtime.env), cwd: runtime.cwd, selector });
    return {
      text: `Przeniesiono sesję ${result.cloudSessionId} na to urządzenie (${result.messageCount} wiadomości).`,
      effect: { kind: "resume", sessionId: result.localSessionId },
    };
  } catch (error) {
    return failureText(error);
  }
}

/** Ta stała opisuje polecenie, które wybiera środowisko domyślne dla agentów działających w chmurze Danaco. */
const remoteEnv: Command = {
  name: "remote-env",
  aliases: [],
  description: "Wybiera środowisko domyślne dla agentów w chmurze Danaco (Danaco Environments).",
  argumentHint: "[identyfikator | nazwa | numer]",
  kind: "local",
  run: (args) => runRemoteEnv(args),
};

/** Ta stała opisuje polecenie, które przenosi trwającą sesję z chmury Danaco na to urządzenie. */
const teleport: Command = {
  name: "teleport",
  aliases: [],
  description: "Przenosi sesję z chmury Danaco na to urządzenie i otwiera ją lokalnie.",
  argumentHint: "[identyfikator sesji]",
  kind: "local",
  run: (args) => runTeleport(args),
};

/**
 * Zwraca zestaw wbudowanych poleceń Danaco Environments.
 *
 * @returns Lista definicji poleceń „/remote-env” i „/teleport”.
 */
function cloudCommands(): Command[] {
  return [remoteEnv, teleport];
}

export { cloudCommands, runRemoteEnv, runTeleport };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
