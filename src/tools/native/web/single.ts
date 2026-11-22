// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: web/single (program web narzędzi natywnych Danaco Code).
// Odpowiedzialność: moduł wykonuje pobranie pojedynczego adresu wraz z renderowaniem
//   odpowiedzi do żądanej postaci wynikowej oraz scala stan wspólny wywołania używany
//   przez pobrania pojedyncze i wsadowe.
// Zależności: typ kontekstu narzędzia z sektora współdzielonego narzędzi natywnych oraz
//   moduły `config`, `http`, `render`, `runtime` i `url` programu web.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import type { ToolContext } from "../core/index.ts";
import type { FetchConfig, WebSettings } from "./config.ts";
import { REDIRECT_STATUSES, fetchUrl } from "./http.ts";
import type { FetchOptions, WebResponse } from "./http.ts";
import { renderResponse, rendered } from "./render.ts";
import type { RenderOptions, Rendered } from "./render.ts";
import { asToolError, httpError, renderLimits } from "./runtime.ts";
import type { Resolver } from "./url.ts";

/** Parametry jednego pobrania wspólne dla wszystkich adresów wywołania. */
interface FetchRequest {
  method: string;
  options: RenderOptions;
  headers: unknown;
  timeoutS: number | undefined;
  follow: boolean;
  cacheMode: string;
  retries: number | undefined;
}

/** Wspólny stan wywołania: ustawienia, konfiguracja, kontekst i funkcja rozwiązująca nazwy. */
interface Run {
  settings: WebSettings;
  cfg: FetchConfig;
  context: ToolContext;
  resolver: Resolver | undefined;
}

function hostOf(url: string): string {
  try {
    return new URL(url.trim()).hostname || "host";
  } catch {
    return "host";
  }
}

/** Notatka postępu pobrania: `pobieranie <host> · 1.5 MB z 2.0 MB` (bez całości, gdy nieznana). */
function progressMessage(host: string, received: number, total: number | undefined): string {
  const megabytes = (value: number): string => (value / 1048576).toFixed(1) + " MB";
  return "pobieranie " + host + " · " + megabytes(received) + (total ? " z " + megabytes(total) : "");
}

/** Haki postępu jednego pobrania zgłaszane notatką zadania: bajty powyżej progu i ponowienia. */
function progressHooks(url: string, run: Run): Pick<FetchOptions, "onProgress" | "onRetry"> {
  const host = hostOf(url);
  const minimum = Math.max(0, run.settings.PROGRESS_MIN_BYTES);
  let reported = 0;
  return {
    onProgress: (received, total) => {
      if (received <= minimum || received - reported < minimum) return;
      reported = received;
      run.context.emit(progressMessage(host, received, total));
    },
    onRetry: (number, attempts, reason) => run.context.emit("ponowienie " + number + "/" + attempts + " po: " + reason + " · " + host),
  };
}

/**
 * Pobiera i renderuje jeden adres: (odpowiedź, wynik renderowania). Błędy sieci i statusy HTTP od
 * 400 są błędami narzędzia; przekierowanie bez podążania zwraca status i adres docelowy.
 */
async function fetchOne(url: string, request: FetchRequest, run: Run, withProgress: boolean): Promise<[WebResponse, Rendered]> {
  const fmt = request.options.resultFormat;
  try {
    const resp = await fetchUrl(url, {
      cfg: run.cfg,
      method: request.method,
      headers: request.headers,
      cacheMode: request.cacheMode,
      followRedirects: request.follow,
      clock: run.context.clock,
      signal: run.context.signal,
      ...(request.timeoutS !== undefined ? { timeoutS: request.timeoutS } : {}),
      ...(request.retries !== undefined ? { retries: request.retries } : {}),
      ...(withProgress ? progressHooks(url, run) : {}),
      ...(run.resolver ? { resolver: run.resolver } : {}),
    });
    if (fmt !== "headers" && fmt !== "meta") {
      const failure = httpError(resp);
      if (failure) throw failure;
      if (REDIRECT_STATUSES.includes(resp.status) && !request.follow) return [resp, rendered((resp.status + " " + (resp.headers["location"] ?? "")).trim(), { kind: "redirect" })];
    }
    return [resp, renderResponse(resp, request.options, renderLimits(run.settings))];
  } catch (failure) {
    throw asToolError(failure);
  }
}

export { progressMessage, fetchOne };
export type { FetchRequest, Run };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
