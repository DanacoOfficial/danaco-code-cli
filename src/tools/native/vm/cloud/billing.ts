// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0

import { appendFileSync } from "node:fs";
import { join } from "node:path";
import { isoStamp } from "../../core/index.ts";
import type { BackendCall, VmResult } from "../backend.ts";
import { AREA } from "../state.ts";
import type { CloudLink } from "./link.ts";
import type { CloudSettings } from "./settings.ts";

/** Wiersz rozliczenia: bez tokenu, treści poleceń i danych; pole `rozliczenie` niesie wpisy podane przez chmurę. */
function billingEntry(call: BackendCall, settings: CloudSettings, link: CloudLink | null, result: VmResult): Record<string, unknown> {
  return {
    czas: isoStamp(call.context.clock.now()),
    forma: "cloud",
    srodowisko: settings.environment,
    polaczenie: link?.target.endpoint.text ?? settings.endpoint,
    operacja: call.request.operation.op,
    zadanie: call.request.vmSession,
    strefy: link?.pools ?? [],
    operacje_protokolu: link?.operations ?? [],
    kod: result.code,
    przekroczono_czas: result.timedOut,
    czas_ms: Math.round(result.durationMs),
    wyslano_bajtow: link?.sent ?? 0,
    odebrano_bajtow: link?.received ?? 0,
    ...(link === null || link.accounting.length === 0 ? {} : { rozliczenie: link.accounting }),
  };
}

/** Dopisuje wiersz JSONL do pliku rozliczenia w katalogu sesji Code CLI; zwraca powód, gdy zapis się nie udał. */
function appendBilling(call: BackendCall, settings: CloudSettings, link: CloudLink | null, result: VmResult): string {
  try {
    const path = join(call.context.session.area(AREA), settings.common.BILLING_FILE);
    appendFileSync(path, JSON.stringify(billingEntry(call, settings, link, result)) + "\n");
    return "";
  } catch (error) {
    return "rozliczenie niezapisane: " + (error instanceof Error ? error.message : String(error));
  }
}

export { billingEntry, appendBilling };
