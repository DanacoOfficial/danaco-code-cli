// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// -----------------------------------------------------------------------------
// Moduł: cloud/endpoint (sektor cloud Danaco Code).
// Odpowiedzialność: moduł pobiera adres bazowy interfejsu danaco-code, jedyny adres zewnętrzny, który
//   Code CLI zna w trybach Danaco Environments i sterowania zdalnego, z modułu api/endpoint. Moduł
//   przechowuje wartości produktu oznaczone jako „do dokończenia” (program wykonawczy na maszynach Danaco,
//   klient na telefon), nazwy brakujących elementów oraz błąd „usługa niedostępna (do dokończenia)”,
//   który zgłaszają pozostałe moduły sektora, gdy element nie istnieje.
// Zależności: moduł api/endpoint, typ źródła zmiennych środowiska oraz klasa błędu produktu.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { findApiBase } from "../api/endpoint.ts";
import type { EnvSource } from "../config/env.ts";
import { DanacoError } from "../shared/index.ts";

/** Stała zawiera wartość produktu mówiącą, czy program wykonawczy działa na maszynach Danaco; fałsz oznacza stan „do dokończenia”. */
const MACHINE_RUNNER_DEPLOYED = false;

/** Stała zawiera wartość produktu mówiącą, czy klient na telefon istnieje; fałsz oznacza stan „do dokończenia”. */
const PHONE_CLIENT_AVAILABLE = false;

/** Ten obiekt zawiera nazwy elementów, których brak Code CLI zgłasza komunikatem „do dokończenia”. */
const PENDING_ELEMENTS = {
  apiUrl: "adres interfejsu danaco-code (DANACO_CODE_API_URL)",
  environments: "punkt bramy danaco-code /v1/code/environments",
  sessions: "punkt bramy danaco-code /v1/code/sessions",
  runners: "punkt bramy danaco-code /v1/code/runners",
  channels: "punkt bramy danaco-code /v1/code/channels",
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

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
