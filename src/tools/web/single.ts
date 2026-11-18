// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł pobrania jednego adresu dla narzędzia `Fetch`. Odpowiada za parametry pobrania,
// powiadomienia
// postępu przez `ctx.emit`, zdarzenia podglądu po pobraniu oraz pobranie z renderowaniem i
// mapowaniem
// błędów transportu i statusów HTTP na błędy narzędzia.

import { ToolError } from "../tool.ts";
import type { ToolContext } from "../tool.ts";
import { progress, viewModel } from "../../view/index.ts";
import type { FetchConfig, WebSettings } from "./config.ts";
import { REDIRECT_STATUSES, fetchUrl } from "./http.ts";
import type { WebResponse } from "./http.ts";
import { emitWeb } from "./preview.ts";
import { renderResponse, rendered } from "./render.ts";
import type { RenderOptions, Rendered } from "./render.ts";
import { asToolError, httpError, previewSettings, renderLimits } from "./runtime.ts";
import type { Resolver } from "./url.ts";

// --- Parametry pobrania ---
/** Nazwa narzędzia po zbudowaniu. */
const FETCH = "Fetch";

/** Parametry jednego pobrania wspólne dla adresu głównego i adresów dodatkowych. */
interface FetchRequest {
  method: string;
  options: RenderOptions;
  headers: unknown;
  timeoutS: number | undefined;
  follow: boolean;
  cacheMode: string;
  retries: number | undefined;
}

/** Wspólny stan wywołania: ustawienia, konfiguracja, kontekst, resolver. */
interface Run {
  settings: WebSettings;
  cfg: FetchConfig;
  context: ToolContext;
  resolver: Resolver | undefined;
}

// --- Postęp ---
/**
 * Opis postępu pobrania: `fetching <host> · 1.5 MB of 2.0 MB` (bez całości, gdy brak Content-
 * Length).
 */
function progressMessage(host: string, received: number, total: number | undefined): string {
  const megabytes = (value: number): string => (value / 1048576).toFixed(1) + " MB";
  return total ? "fetching " + host + " · " + megabytes(received) + " of " + megabytes(total) : "fetching " + host + " · " + megabytes(received);
}

/**
 * Powiadomienia postępu jednego pobrania przez `ctx.emit`: bajty po przekroczeniu progu i
 * ponowienia.
 */
class Progress {
  readonly #host: string;
  readonly #minimum: number;
  readonly #context: ToolContext;
  #last = 0;

  /** Postęp dla adresu: host z adresu i próg bajtów z ustawień. */
  constructor(url: string, settings: WebSettings, context: ToolContext) {
    this.#host = hostOf(url);
    this.#minimum = Math.max(0, settings.PROGRESS_MIN_BYTES);
    this.#context = context;
  }

  /** Emituje węzeł postępu z wartością rosnącą monotonicznie; całość pomijana, gdy mniejsza. */
  #send(value: number, total: number | undefined, message: string): void {
    let shown = value;
    let shownTotal = total;
    if (shown <= this.#last) {
      shown = this.#last + 1;
      shownTotal = undefined;
    }
    if (shownTotal !== undefined && shown > shownTotal) shownTotal = undefined;
    this.#last = shown;
    this.#context.emit(viewModel(progress(shown, shownTotal, message)));
  }

  /** Postęp pobierania po przekroczeniu progu bajtów. */
  bytesRead(received: number, total: number | undefined): void {
    if (received > this.#minimum) this.#send(received, total, progressMessage(this.#host, received, total));
  }

  /** Powiadomienie o ponowieniu: `retrying (n/m) after <przyczyna>`. */
  retry(number: number, attempts: number, reason: string): void {
    this.#send(number, attempts, "retrying (" + number + "/" + attempts + ") after " + reason);
  }
}

/** Host adresu albo "host", gdy adres nie ma hosta. */
function hostOf(url: string): string {
  try {
    return new URL(url.trim()).hostname || "host";
  } catch {
    return "host";
  }
}

// --- Jedno pobranie ---
/** Zdarzenie podglądu po pobraniu; błąd pobrania zgłasza stan error bez kodu HTTP. */
function emitPreview(run: Run, url: string, resp: WebResponse | undefined, summary: string): void {
  const settings = previewSettings(run.settings, run.context);
  if (resp === undefined) {
    emitWeb(settings, FETCH, "error", url, summary);
    return;
  }
  emitWeb(settings, FETCH, resp.status >= 400 ? "error" : "ok", url, summary, { status: resp.status, bytes: resp.body.length });
}

/**
 * Pobranie i renderowanie jednego adresu: (odpowiedź, wynik renderowania); błędy sieci jako
 * ToolError.
 */
async function fetchOne(url: string, request: FetchRequest, run: Run, withProgress: boolean): Promise<[WebResponse, Rendered]> {
  const fmt = request.options.resultFormat;
  let resp: WebResponse | undefined;
  const tracker = withProgress ? new Progress(url, run.settings, run.context) : undefined;
  try {
    resp = await fetchUrl(url, {
      cfg: run.cfg,
      method: request.method,
      headers: request.headers,
      cacheMode: request.cacheMode,
      followRedirects: request.follow,
      ...(request.timeoutS !== undefined ? { timeoutS: request.timeoutS } : {}),
      ...(request.retries !== undefined ? { retries: request.retries } : {}),
      ...(tracker ? { onProgress: (received: number, total: number | undefined) => tracker.bytesRead(received, total), onRetry: (number: number, attempts: number, reason: string) => tracker.retry(number, attempts, reason) } : {}),
      clock: run.context.clock,
      ...(run.resolver ? { resolver: run.resolver } : {}),
    });
    if (fmt !== "headers" && fmt !== "meta") {
      const failure = httpError(resp);
      if (failure) throw failure;
      if (REDIRECT_STATUSES.includes(resp.status) && !request.follow) {
        emitPreview(run, url, resp, "HTTP " + resp.status + " · redirect not followed · " + resp.body.length + " B");
        return [resp, rendered((resp.status + " " + (resp.headers["location"] ?? "")).trim(), { kind: "redirect" })];
      }
    }
    const output = renderResponse(resp, request.options, renderLimits(run.settings));
    const kind = (resp.headers["content-type"] ?? "").split(";")[0]?.trim() || "no type";
    emitPreview(run, url, resp, "HTTP " + resp.status + " · " + kind + " · " + resp.body.length + " B");
    return [resp, output];
  } catch (failure) {
    const error = asToolError(failure);
    if (error instanceof ToolError) emitPreview(run, url, resp, error.message);
    throw error;
  }
}

export { FETCH, Progress, progressMessage, emitPreview, fetchOne };
export type { FetchRequest, Run };
