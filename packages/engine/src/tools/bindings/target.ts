// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/tools/bindings/target.ts
// Responsibility:   Połączenie obszaru „target”: wybór celu wykonania narzędzi sesji. Sesja dostaje wybór celu (cel początkowy z konfiguracji DANACO_REMOTE_*), a wykonawca odczytuje bieżący transport przy każdym wywołaniu, więc przełączenie celu w trakcie sesji obejmuje kolejne wywołania.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { join } from "node:path";
import { TargetSelection } from "../native/remote/index.ts";
import type { BindingContext, BindingOptions, NativeBinding } from "./index.ts";

const SERVICE = "target";
const selections = new Map<string, TargetSelection>();

/**
 * Wybór celu wykonania sesji o danym katalogu; powstaje przy pierwszym użyciu z konfiguracji środowiska sesji.
 *
 * @param context Kontekst połączenia: środowisko i katalog sesji.
 * @returns Wybór celu współdzielony przez narzędzia, uprawnienia i sterowanie usługi.
 */
function selectionFor(context: Pick<BindingContext, "env" | "session">): TargetSelection {
  let selection = selections.get(context.session.dir);
  if (selection === undefined) {
    selection = new TargetSelection({ env: context.env, file: join(context.session.dir, "native", "remote", "targets.json") });
    selections.set(context.session.dir, selection);
  }
  return selection;
}

/** Wybór celu sesji o danym katalogu albo `undefined`, gdy sesja go jeszcze nie otworzyła. */
function selectionOf(sessionDir: string): TargetSelection | undefined {
  return selections.get(sessionDir);
}

/** Zamyka wybór celu sesji i zwalnia transporty; wołane przy zamknięciu sesji. */
async function closeSelection(sessionDir: string): Promise<void> {
  const selection = selections.get(sessionDir);
  selections.delete(sessionDir);
  await selection?.close();
}

function options(context: BindingContext): BindingOptions {
  const selection = selectionFor(context);
  return { target: () => selection.current() };
}

const targetBinding: NativeBinding = { name: "target", services: (context) => ({ [SERVICE]: selectionFor(context) }), options };

export { closeSelection, selectionFor, selectionOf, targetBinding };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
