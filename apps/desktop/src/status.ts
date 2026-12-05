// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           apps/desktop/src/status.ts
// Responsibility:   Model stanu połączenia aplikacji desktop z silnikiem przekazywany oknu: stan, wersje i teksty interfejsu po polsku.
// Dependencies:     moduł engine-client (typy), pakiet protocol (wersja kontraktu).
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { CONTRACT_VERSION } from "@danaco-code-cli/protocol/index.ts";
import type { EngineConnectionError, Handshake } from "./engine-client.ts";

/** Stan połączenia widoczny w oknie. */
interface EngineStatus {
  state: "connected" | "failed";
  contractVersion: string;
  engineVersion: string | null;
  sessionId: string | null;
  model: string | null;
  label: string;
}

/** Teksty interfejsu o stanie połączenia. */
const LABELS = {
  connected: "Połączono z silnikiem",
  failed: "Brak połączenia z silnikiem",
} as const;

/**
 * Buduje stan połączenia po udanym uzgodnieniu.
 *
 * @param handshake Wynik uzgodnienia.
 * @returns Stan do wyświetlenia w oknie.
 */
function connectedStatus(handshake: Handshake): EngineStatus {
  return {
    state: "connected",
    contractVersion: CONTRACT_VERSION,
    engineVersion: handshake.ready.danaco_code_version,
    sessionId: handshake.ready.session_id,
    model: handshake.ready.model,
    label: LABELS.connected,
  };
}

/**
 * Buduje stan połączenia po nieudanym uzgodnieniu.
 *
 * @param failure Błąd połączenia.
 * @returns Stan do wyświetlenia w oknie; opis błędu jest w polu `label`.
 */
function failedStatus(failure: EngineConnectionError): EngineStatus {
  return {
    state: "failed",
    contractVersion: CONTRACT_VERSION,
    engineVersion: null,
    sessionId: null,
    model: null,
    label: `${LABELS.failed}: ${failure.message}`,
  };
}

export { connectedStatus, failedStatus };
export type { EngineStatus };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
