// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// Danaco Code — moduł agents/index.
//
// Odpowiedzialność: moduł stanowi publiczny interfejs sektora agentów i ponownie
// eksportuje symbole modułów składowych, aby pozostałe sektory produktu importowały
// je wyłącznie z tego miejsca.
//
// Zależności: moduły składowe sektora agentów wymienione w instrukcjach re-eksportu.
//
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Holding Group Sp. z o.o.

export * from "./types.ts";
export * from "./shared-types.ts";
export * from "./keys.ts";
export * from "./budget.ts";
export * from "./roles.ts";
export * from "./lifecycle.ts";
export * from "./registry.ts";
export * from "./lanes.ts";
export * from "./contracts.ts";
export * from "./builtins.ts";
export * from "./spawn.ts";
export * from "./addressing.ts";
export * from "./sessions.ts";
export * from "./control-server.ts";
export * from "./worker-phase.ts";
export * from "./control-socket.ts";
export * from "./job-files.ts";
export * from "./job-state.ts";
export * from "./daemon-protocol.ts";
export * from "./roster.ts";
export * from "./respawn-flags.ts";
export * from "./versions.ts";
export * from "./worker-exit.ts";
export * from "./worker-retire.ts";
export * from "./worker-launch.ts";
export * from "./worker-ports.ts";
export * from "./exec-tracker.ts";
export * from "./worker-handle.ts";
export * from "./manager.ts";

// Copyright (c) 2026 Danaco Holding Group Sp. z o.o. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe; wykorzystanie i redystrybucja wyłącznie na podstawie odrębnej licencji.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
