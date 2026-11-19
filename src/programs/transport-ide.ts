// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Transport MCP w trybie integracji z IDE (`sse-ide`, `ws-ide`): dzieli mechanikę z transportami
// sieciowymi, lecz wymusza host pętli zwrotnej, bo łącznik IDE działa lokalnie.

import { err, ok } from "../shared/index.ts";
import type { Result } from "../shared/index.ts";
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

function createIdeTransport(spec: NetworkTransportSpec, deps: TransportDeps): Result<McpTransport, TransportError> {
  if (spec.kind === "sse-ide") return buildIdeSse(spec, deps);
  if (spec.kind === "ws-ide") return buildIdeWs(spec, deps);
  return err(configError(`nieobsługiwany wariant transportu IDE: ${String(spec.kind)}`));
}

export { createIdeTransport };
