// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
/**
 * Moduł: trigger/webhook
 *
 * Odpowiedzialność: moduł tłumaczy żądania HTTP na zgłoszenia wyzwalaczy zdalnych oraz udostępnia
 * konfigurowalne wiązanie nasłuchu. Obsługa żądań jest niezależna od hosta, ponieważ operuje na
 * standardowych obiektach Request i Response; samo wiązanie gniazda realizuje wymienna funkcja
 * typu {@link ListenerBinder}, której domyślna implementacja korzysta z serwera HTTP środowiska Bun.
 *
 * Zależności: trigger/keys (TriggerConfig), trigger/store (TriggerStore), tools/tool (ToolError).
 *
 * Autor: Danaco Official — Danaco Agent
 * Wersja: 1.1.0
 * Licencja: Licencja własnościowa Danaco Official; szczegóły w pliku LICENSE produktu.
 */

import type { TriggerConfig } from "./keys.ts";
import type { TriggerStore } from "./store.ts";

/** Nazwa nagłówka niosącego sekret wyzwalacza. */
const SECRET_HEADER = "x-danaco-trigger-secret";

/** Odwzorowanie kodów błędów magazynu na statusy HTTP. */
const STATUS_BY_CODE: Readonly<Record<string, number>> = {
  not_found: 404,
  unauthorized: 401,
  payload_too_large: 413,
  dispatch_failed: 502,
};

/**
 * Funkcja obsługująca pojedyncze żądanie webhooka.
 *
 * @param request Żądanie HTTP.
 * @param source Adres nadawcy ustalony przez odbiornik; pole opcjonalne.
 * @returns Odpowiedź HTTP.
 */
type WebhookHandler = (request: Request, source?: string) => Promise<Response>;

/**
 * Opcje wiązania nasłuchu przekazywane funkcji {@link ListenerBinder}.
 */
interface ListenerOptions {
  /** Adres interfejsu nasłuchu. */
  readonly hostname: string;
  /** Port nasłuchu; wartość 0 oznacza port przydzielony przez system operacyjny. */
  readonly port: number;
  /** Funkcja obsługująca każde odebrane żądanie. */
  readonly handler: WebhookHandler;
}

/**
 * Aktywne wiązanie nasłuchu.
 */
interface ListenerBinding {
  /** Port, na którym odbiornik faktycznie nasłuchuje. */
  readonly port: number;
  /** Zatrzymuje nasłuch i zamyka aktywne połączenia. */
  stop(): Promise<void> | void;
}

/**
 * Funkcja wiążąca nasłuch HTTP. Wymiana tej funkcji pozwala osadzić odbiornik w dowolnej
 * infrastrukturze sieciowej bez zmiany logiki obsługi zgłoszeń.
 */
type ListenerBinder = (options: ListenerOptions) => ListenerBinding;

/**
 * Buduje odpowiedź JSON.
 *
 * @param status Kod statusu HTTP.
 * @param body Obiekt serializowany do treści odpowiedzi.
 * @returns Odpowiedź z nagłówkiem typu zawartości `application/json`.
 */
function jsonResponse(status: number, body: Record<string, unknown>): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

/**
 * Odczytuje sekret z nagłówka dedykowanego albo z nagłówka Authorization w schemacie Bearer.
 *
 * @param request Żądanie HTTP.
 * @returns Sekret albo pusty tekst, gdy żaden nagłówek go nie zawiera.
 */
function readSecret(request: Request): string {
  const direct = request.headers.get(SECRET_HEADER);
  if (direct !== null) return direct.trim();
  const authorization = request.headers.get("authorization") ?? "";
  const match = /^Bearer\s+(.+)$/i.exec(authorization);
  return match?.[1]?.trim() ?? "";
}

/**
 * Wyodrębnia identyfikator wyzwalacza z adresu żądania.
 *
 * @param pathname Ścieżka adresu żądania.
 * @param basePath Ścieżka bazowa webhooków.
 * @returns Identyfikator wyzwalacza albo `undefined`, gdy ścieżka nie ma postaci `<ścieżka bazowa>/<identyfikator>`.
 */
function extractTriggerId(pathname: string, basePath: string): string | undefined {
  const prefix = basePath + "/";
  if (!pathname.startsWith(prefix)) return undefined;
  const id = pathname.slice(prefix.length);
  return /^[A-Za-z0-9._-]+$/.test(id) ? id : undefined;
}

/**
 * Tworzy obsługę żądań webhooków powiązaną z magazynem wyzwalaczy.
 *
 * Obsługiwane jest wyłącznie żądanie POST na adres `<ścieżka bazowa>/<identyfikator wyzwalacza>`
 * z sekretem w nagłówku `x-danaco-trigger-secret` albo w nagłówku Authorization (schemat Bearer).
 * Odpowiedzi: 202 dla zgłoszenia zaakceptowanego, 401 dla nieprawidłowego sekretu, 404 dla nieznanej
 * ścieżki lub wyzwalacza, 405 dla metody innej niż POST, 413 dla zbyt dużego ładunku, 502 dla błędu wykonawcy.
 *
 * @param store Magazyn wyzwalaczy przyjmujący zgłoszenia.
 * @param config Konfiguracja wyznaczająca ścieżkę bazową i największy rozmiar ładunku.
 * @returns Funkcja obsługująca żądania.
 */
function createWebhookHandler(store: TriggerStore, config: TriggerConfig): WebhookHandler {
  return async (request, source) => {
    const id = extractTriggerId(new URL(request.url).pathname, config.listenPath);
    if (id === undefined) return jsonResponse(404, { error: "not_found" });
    if (request.method !== "POST") return jsonResponse(405, { error: "method_not_allowed" });
    const declared = Number(request.headers.get("content-length") ?? "0");
    if (Number.isFinite(declared) && declared > config.payloadMax) return jsonResponse(413, { error: "payload_too_large" });
    const payload = await request.text();
    const delivery = source === undefined ? { payload } : { payload, source };
    const result = await store.deliver(id, readSecret(request), delivery);
    if (result.ok) return jsonResponse(202, { status: "accepted", runId: result.value.id });
    return jsonResponse(STATUS_BY_CODE[result.error.code] ?? 500, { error: result.error.code });
  };
}

/**
 * Domyślna funkcja wiążąca nasłuch, oparta na serwerze HTTP środowiska Bun.
 *
 * @param options Adres, port i obsługa żądań.
 * @returns Aktywne wiązanie z faktycznym portem nasłuchu.
 */
const bunListenerBinder: ListenerBinder = (options) => {
  const server = Bun.serve({
    hostname: options.hostname,
    port: options.port,
    fetch: (request, current) => options.handler(request, current.requestIP(request)?.address),
  });
  return { port: server.port ?? options.port, stop: () => server.stop(true) };
};

/**
 * Uruchamia nasłuch webhooków zgodnie z konfiguracją.
 *
 * @param handler Obsługa żądań utworzona funkcją {@link createWebhookHandler}.
 * @param config Konfiguracja wyznaczająca adres i port nasłuchu.
 * @param binder Funkcja wiążąca nasłuch; domyślnie {@link bunListenerBinder}.
 * @returns Aktywne wiązanie, które należy zatrzymać metodą `stop` przy zamykaniu procesu.
 * @throws Error, gdy funkcja wiążąca nie może otworzyć gniazda (na przykład port jest zajęty).
 */
function startWebhookListener(
  handler: WebhookHandler,
  config: TriggerConfig,
  binder: ListenerBinder = bunListenerBinder,
): ListenerBinding {
  return binder({ hostname: config.listenAddress, port: config.listenPort, handler });
}

export { SECRET_HEADER, bunListenerBinder, createWebhookHandler, extractTriggerId, readSecret, startWebhookListener };
export type { ListenerBinder, ListenerBinding, ListenerOptions, WebhookHandler };

/*
 * Copyright (c) 2026 Danaco Official (Danaco Holding Group Sp. z o.o.). Wszelkie prawa zastrzeżone.
 * Oprogramowanie objęte licencją własnościową; kopiowanie, modyfikowanie i rozpowszechnianie
 * bez pisemnej zgody Danaco Official jest zabronione.
 * Wsparcie: support@danaco-group.pl
 * Koniec pliku: trigger/webhook
 */

// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe produktu Danaco Code udostępniane na warunkach licencji własnościowej;
// redystrybucja oraz modyfikacja bez pisemnej zgody podmiotu uprawnionego są zabronione.
// Wsparcie: support@danaco-group.pl.
// Koniec pliku.
