// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           apps/desktop/src/config.ts
// Responsibility:   Konfiguracja aplikacji desktop: grupa zmiennych DANACO_CODE_CLI_DESKTOP_* (program silnika, argumenty, limity czasu, rozmiar okna) z wartościami domyślnymi i odczytem ze źródła środowiska.
// Dependencies:     pakiet config (grupy zmiennych, moduł środowiska).
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { processEnvironment } from "@danaco-code-cli/config/environment.ts";
import type { EnvSource } from "@danaco-code-cli/config/environment.ts";
import { defineGroup, readGroup } from "@danaco-code-cli/config/group.ts";

/** Grupa zmiennych aplikacji desktop: program i argumenty silnika, limity czasu uzgodnienia i zamknięcia, rozmiar okna. */
const DESKTOP = defineGroup("DESKTOP", {
  ENGINE_COMMAND: { kind: "string", fallback: "danaco-code" },
  ENGINE_ARGUMENTS: { kind: "list", fallback: ["--input-format", "stream-json", "--output-format", "stream-json"] },
  HANDSHAKE_TIMEOUT_MS: { kind: "number", fallback: 15000 },
  STOP_TIMEOUT_MS: { kind: "number", fallback: 5000 },
  WINDOW_WIDTH: { kind: "number", fallback: 1100 },
  WINDOW_HEIGHT: { kind: "number", fallback: 720 },
});

/** Rozwiązana konfiguracja aplikacji desktop. */
interface DesktopConfig {
  engineCommand: string;
  engineArguments: string[];
  handshakeTimeoutMs: number;
  stopTimeoutMs: number;
  windowWidth: number;
  windowHeight: number;
}

/**
 * Odczytuje konfigurację aplikacji desktop ze źródła zmiennych środowiska i sprawdza wartości liczbowe: liczba musi być dodatnia, inaczej
 * zgłaszany jest błąd z nazwą zmiennej.
 *
 * @param env Źródło zmiennych środowiska (domyślnie środowisko procesu).
 * @returns Rozwiązana konfiguracja.
 * @throws Error Gdy liczba zmienna jest ustawiona na wartość niedodatnią albo program silnika jest pusty.
 */
function resolveDesktopConfig(env: EnvSource = processEnvironment()): DesktopConfig {
  const values = readGroup(DESKTOP, env);
  const positive: Record<string, number> = {
    DANACO_CODE_CLI_DESKTOP_HANDSHAKE_TIMEOUT_MS: values.HANDSHAKE_TIMEOUT_MS,
    DANACO_CODE_CLI_DESKTOP_STOP_TIMEOUT_MS: values.STOP_TIMEOUT_MS,
    DANACO_CODE_CLI_DESKTOP_WINDOW_WIDTH: values.WINDOW_WIDTH,
    DANACO_CODE_CLI_DESKTOP_WINDOW_HEIGHT: values.WINDOW_HEIGHT,
  };
  for (const [name, value] of Object.entries(positive)) {
    if (!(value > 0)) throw new Error(`Zmienna ${name} musi być liczbą dodatnią, otrzymano ${value}.`);
  }
  if (values.ENGINE_COMMAND.trim() === "") throw new Error("Zmienna DANACO_CODE_CLI_DESKTOP_ENGINE_COMMAND nie może być pusta.");
  return {
    engineCommand: values.ENGINE_COMMAND,
    engineArguments: values.ENGINE_ARGUMENTS,
    handshakeTimeoutMs: values.HANDSHAKE_TIMEOUT_MS,
    stopTimeoutMs: values.STOP_TIMEOUT_MS,
    windowWidth: values.WINDOW_WIDTH,
    windowHeight: values.WINDOW_HEIGHT,
  };
}

export { DESKTOP, resolveDesktopConfig };
export type { DesktopConfig };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
