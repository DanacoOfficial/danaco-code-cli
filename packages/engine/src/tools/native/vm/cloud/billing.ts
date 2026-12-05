// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/tools/native/vm/cloud/billing.ts
// Responsibility:   Moduł billing.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

/**
 * Moduł: native/vm/cloud/billing — rejestr rozliczenia operacji puli chmurowej.
 *
 * Odpowiedzialność: moduł składa wiersze rozliczenia operacji wykonywanych w puli chmurowej oraz
 * dopisuje je do pliku rozliczenia w katalogu sesji, nie utrwalając tokenu, treści poleceń ani danych
 * użytkownika.
 *
 * Zależności: moduł korzysta z operacji systemu plików i ścieżek środowiska uruchomieniowego, z funkcji
 * znacznika czasu rdzenia oraz z typów wywołania backendu, połączenia i konfiguracji chmurowej.
 *
 * Autor: Danaco Official — Danaco Agent.
 * Wersja: 1.1.0.
 * Licencja: oprogramowanie własnościowe Danaco; wszelkie prawa zastrzeżone.
 */

import { appendFileSync } from "node:fs";
import { join } from "node:path";
import { isoStamp } from "../../core/index.ts";
import type { BackendCall, VmResult } from "../backend.ts";
import { AREA } from "../state.ts";
import type { CloudLink } from "./link.ts";
import type { CloudSettings } from "./settings.ts";

/**
 * Składa wiersz rozliczenia operacji chmurowej, obejmujący znacznik czasu, formę, pulę, połączenie,
 * nazwę operacji, identyfikator zadania, liczbę przesłanych i odebranych bajtów oraz pozycje rozliczenia
 * przekazane przez usługę; wiersz nie zawiera tokenu, treści poleceń ani danych użytkownika.
 *
 * @param call Wywołanie backendu dostarczające kontekst, zegar oraz żądanie operacji.
 * @param settings Konfiguracja puli chmurowej wskazująca pulę oraz domyślne połączenie.
 * @param link Aktywne połączenie chmurowe albo wartość pusta, gdy połączenie nie powstało.
 * @param result Wynik operacji, z którego odczytywane są kod, znacznik przekroczenia czasu oraz czas trwania.
 * @returns Rekord pól wiersza rozliczenia.
 */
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

/**
 * Dopisuje wiersz rozliczenia w formacie JSONL do pliku rozliczenia w katalogu sesji produktu oraz zwraca
 * ciąg pusty przy powodzeniu albo opis przyczyny, gdy zapis się nie powiódł.
 *
 * @param call Wywołanie backendu dostarczające kontekst sesji oraz zegar.
 * @param settings Konfiguracja puli chmurowej wskazująca nazwę pliku rozliczenia.
 * @param link Aktywne połączenie chmurowe albo wartość pusta.
 * @param result Wynik operacji zapisywany w wierszu rozliczenia.
 * @returns Ciąg pusty przy powodzeniu albo komunikat o przyczynie niepowodzenia zapisu.
 * Efekty uboczne: dopisuje wiersz do pliku rozliczenia w katalogu sesji.
 */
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

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
