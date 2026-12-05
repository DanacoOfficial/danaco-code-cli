// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/programs/transport-ide.ts
// Responsibility:   moduł tworzy transport dla wariantów integracji ze środowiskiem programistycznym (`sse-ide` oraz `ws-ide`), wykorzystując mechanikę transportów sieciowych i wymuszając host pętli zwrotnej, ponieważ łącznik środowiska programistycznego działa lokalnie.
// Dependencies:     moduł korzysta z funkcji err i ok oraz typu Result modułu shared, z transportów sieciowych SseTransport i WsTransport oraz z typów protokołu i konfiguracji transportu.
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { err, ok } from "@danaco-code-cli/shared/index.ts";
import type { Result } from "@danaco-code-cli/shared/index.ts";
import { SseTransport, configError, isLoopbackHost, parseUrl } from "./transport-sse.ts";
import { WsTransport } from "./transport-ws.ts";
import type { McpTransport, NetworkTransportSpec, TransportDeps, TransportError } from "./transport-types.ts";

const IDE_HTTP_SCHEMES: readonly string[] = ["http:", "https:"];
const IDE_WS_SCHEMES: readonly string[] = ["ws:", "wss:"];

function buildIdeSse(spec: NetworkTransportSpec, deps: TransportDeps): Result<McpTransport, TransportError> {
  const url = parseUrl(spec.url, IDE_HTTP_SCHEMES);
  if (!url.ok) return url;
  if (!isLoopbackHost(url.value)) return err(configError("transport sse-ide musi wskazywać host pętli zwrotnej"));
  return ok(new SseTransport(url.value, spec, deps, true));
}

function buildIdeWs(spec: NetworkTransportSpec, deps: TransportDeps): Result<McpTransport, TransportError> {
  const url = parseUrl(spec.url, IDE_WS_SCHEMES);
  if (!url.ok) return url;
  if (!isLoopbackHost(url.value)) return err(configError("transport ws-ide musi wskazywać host pętli zwrotnej"));
  return ok(new WsTransport(url.value, spec, deps, true));
}

/**
 * Tworzy transport właściwy dla wariantu integracji ze środowiskiem programistycznym. Wariant
 * `sse-ide` tworzy transport zdarzeń serwera, a wariant `ws-ide` tworzy transport gniazda sieciowego;
 * oba warianty wymagają hosta pętli zwrotnej.
 *
 * @param spec Specyfikacja transportu sieciowego obejmująca wariant oraz adres docelowy.
 * @param deps Zależności transportu udostępniane utworzonemu połączeniu.
 * @returns Wynik pomyślny z utworzonym transportem albo wynik błędu z opisem niepowodzenia.
 */
function createIdeTransport(spec: NetworkTransportSpec, deps: TransportDeps): Result<McpTransport, TransportError> {
  if (spec.kind === "sse-ide") return buildIdeSse(spec, deps);
  if (spec.kind === "ws-ide") return buildIdeWs(spec, deps);
  return err(configError(`nieobsługiwany wariant transportu IDE: ${String(spec.kind)}`));
}

export { createIdeTransport };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
