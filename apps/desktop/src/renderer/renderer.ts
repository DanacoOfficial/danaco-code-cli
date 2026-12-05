// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           apps/desktop/src/renderer/renderer.ts
// Responsibility:   Skrypt strony okna: pobiera stan połączenia z Code CLI przez interfejs preload i wyświetla go wraz z wersjami i modelem.
// Dependencies:     interfejs window.danacoDesktop z preload.ts; model stanu z status.ts (tylko typ).
// Author:           Danaco Official
// Version:          1.1.0
// License:          see the LICENSE file or https://www.danaco-group.pl

import type { EngineStatus } from "../status.ts";

/** To interfejs udostępniany przez preload. */
interface DesktopBridge {
  engineStatus(): Promise<EngineStatus>;
}

/** Element strony: używana część API DOM (biblioteka DOM nie jest włączona w konfiguracji typów repozytorium). */
interface PageElement {
  textContent: string | null;
  dataset: Record<string, string | undefined>;
  hidden: boolean;
  readonly childElementCount: number;
  replaceChildren(): void;
  append(...children: PageElement[]): void;
}

/** To dokument strony: używana część API DOM. */
interface PageDocument {
  getElementById(id: string): PageElement | null;
  createElement(tag: string): PageElement;
}

/** To globalne obiekty strony dostępne w oknie aplikacji. */
const page = globalThis as unknown as { document: PageDocument; danacoDesktop?: DesktopBridge };

/** To etykiety szczegółów stanu połączenia. */
const DETAIL_LABELS: ReadonlyArray<readonly [keyof EngineStatus, string]> = [
  ["engineVersion", "Wersja Code CLI"],
  ["contractVersion", "Wersja kontraktu"],
  ["model", "Model"],
  ["sessionId", "Sesja"],
];

/** Wyświetla stan połączenia w elementach strony. */
async function render(): Promise<void> {
  const bridge = page.danacoDesktop;
  const status = page.document.getElementById("desktop-status");
  const details = page.document.getElementById("desktop-details");
  if (bridge === undefined || status === null || details === null) return;
  const value = await bridge.engineStatus();
  status.textContent = value.label;
  status.dataset["state"] = value.state;
  details.replaceChildren();
  for (const [key, label] of DETAIL_LABELS) {
    const text = value[key];
    if (text === null) continue;
    const term = page.document.createElement("dt");
    term.textContent = label;
    const description = page.document.createElement("dd");
    description.textContent = String(text);
    details.append(term, description);
  }
  details.hidden = details.childElementCount === 0;
}

void render();

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
