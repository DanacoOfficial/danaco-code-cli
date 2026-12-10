// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/cloud/endpoint.ts
// Responsibility:   moduł pobiera adres bazowy interfejsu danaco-code, jedyny adres zewnętrzny, który Code CLI zna w trybach Danaco Environments i sterowania zdalnego, z modułu api/endpoint. Moduł przechowuje wartości produktu oznaczone jako „do dokończenia” (program wykonawczy na maszynach Danaco, klient na telefon), nazwy brakujących elementów oraz błąd „usługa niedostępna (do dokończenia)”, który zgłaszają pozostałe moduły sektora, gdy element nie istnieje.
// Dependencies:     moduł api/endpoint, typ źródła zmiennych środowiska oraz klasa błędu produktu.
// Author:           Danaco Official
// Version:          1.1.0
// License:          see the LICENSE file or https://www.danaco-group.pl

import { findApiBase } from "../api/endpoint.ts";
import type { EnvSource } from "@danaco-code-cli/config/env.ts";
import { DanacoError } from "@danaco-code-cli/shared/index.ts";

/** Stała zawiera wartość produktu mówiącą, czy program wykonawczy działa na maszynach Danaco; fałsz oznacza stan „do dokończenia”. */
const MACHINE_RUNNER_DEPLOYED = false;

/** Stała zawiera wartość produktu mówiącą, czy klient na telefon istnieje; fałsz oznacza stan „do dokończenia”. */
const PHONE_CLIENT_AVAILABLE = false;

/** Ten obiekt zawiera nazwy elementów, których brak Code CLI zgłasza komunikatem „do dokończenia”. */
const PENDING_ELEMENTS = {
  apiUrl: "adres interfejsu danaco-code (DANACO_CODE_CLI_CODE_API_URL)",
  environments: "punkt bramy danaco-code /v1/code/environments",
  sessions: "punkt bramy danaco-code /v1/code/sessions",
  runners: "punkt bramy danaco-code /v1/code/runners",
  channels: "punkt bramy danaco-code /v1/code/channels",
  design: "punkt bramy danaco-code /v1/design",
  machineRunner: "program wykonawczy na maszynach Danaco",
  phoneClient: "klient na telefon",
} as const;

/** Typ opisuje nazwę elementu z wykazu elementów „do dokończenia”. */
type PendingElementName = keyof typeof PENDING_ELEMENTS;

/** Stała zawiera kod błędu zgłaszanego, gdy element usługi nie istnieje. */
const UNAVAILABLE_CODE = "ERR_CLOUD_UNAVAILABLE";

/** Stała zawiera kod wyjścia procesu Code CLI zakończonego, gdy usługa jest niedostępna („do dokończenia”). */
const UNAVAILABLE_EXIT_CODE = 69;

/** Klasa opisuje błąd „usługa niedostępna (do dokończenia)” wraz z nazwą brakującego elementu. */
class CloudUnavailableError extends DanacoError {
  readonly element: string;

  constructor(element: string, options?: { cause?: unknown }) {
    super(UNAVAILABLE_CODE, `usługa niedostępna (do dokończenia): ${element}`, options);
    this.name = "CloudUnavailableError";
    this.element = element;
  }
}

/** Funkcja zwraca adres bazowy interfejsu danaco-code albo zgłasza błąd „usługa niedostępna (do dokończenia)”. */
function requireCodeApiBase(env: EnvSource): string {
  const base = findApiBase(env);
  if (base === undefined) throw new CloudUnavailableError(PENDING_ELEMENTS.apiUrl);
  return base.url;
}

/** Funkcja wskazuje element wykazu odpowiadający ścieżce bramy; ścieżka spoza umowy daje element adresu interfejsu. */
function pendingElementForPath(path: string): PendingElementName {
  if (path.startsWith("/v1/code/environments")) return "environments";
  if (path.startsWith("/v1/code/sessions")) return "sessions";
  if (path.startsWith("/v1/code/runners")) return "runners";
  if (path.startsWith("/v1/code/channels")) return "channels";
  if (path.startsWith("/v1/design")) return "design";
  return "apiUrl";
}

export {
  CloudUnavailableError,
  MACHINE_RUNNER_DEPLOYED,
  PENDING_ELEMENTS,
  PHONE_CLIENT_AVAILABLE,
  UNAVAILABLE_EXIT_CODE,
  pendingElementForPath,
  requireCodeApiBase,
};
export type { PendingElementName };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
