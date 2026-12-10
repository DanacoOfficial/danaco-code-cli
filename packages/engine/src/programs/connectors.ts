// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/programs/connectors.ts
// Responsibility:   moduł łączy produkt z serwerami programowymi wybranymi przez odkrywanie konfiguracji oraz politykę i rejestruje ich narzędzia pod nazwą złożoną z przedrostka połączenia, nazwy serwera oraz nazwy narzędzia. Serwer wejścia i wyjścia standardowego działa na kliencie procesu potomnego, a serwery sieciowe, serwery działające w tym samym procesie oraz serwery pośredniczące działają przez transport z kontraktu i klienta korelującego identyfikatory. Niepowodzenie pojedynczego serwera jest zapisywane w wykazie błędów i nie zatrzymuje łączenia pozostałych serwerów.
// Dependencies:     moduł korzysta z odczytu konfiguracji, odkrywania serwerów, polityki, limitów transportu, klienta połączenia, transportów, obsługi zasobów, promptów oraz żądań serwera, a także z funkcji systemu plików modułu node:fs i z funkcji pomocniczych modułów shared i view.
// Author:           Danaco Official
// Version:          1.1.0
// License:          see the LICENSE file or https://www.danaco-group.pl

import { readFileSync } from "node:fs";
import { readGroup } from "@danaco-code-cli/config/index.ts";
import type { EnvSource } from "@danaco-code-cli/config/index.ts";
import type { JsonSchemaObject, ToolDefinition, ToolRegistry, ToolResult } from "../tools/tool.ts";
import { markdown, viewModel } from "../view/index.ts";
import { err, systemClock } from "@danaco-code-cli/shared/index.ts";
import type { Clock, Result } from "@danaco-code-cli/shared/index.ts";
import { PROGRAMS } from "./keys.ts";
import { StdioMcpConnection } from "./stdio-client.ts";
import type { StdioServer } from "./stdio-client.ts";
import { discoverServers, parseServerSpec, strictFlagConfig } from "./config-discovery.ts";
import { openApprovalStore } from "./scopes.ts";
import { buildPolicyContext, selectServers } from "./policy.ts";
import { buildTransportLimits } from "./limits.ts";
import { createMcpClient } from "./client.ts";
import { createHttpTransport } from "./transport-http.ts";
import { createSseTransport } from "./transport-sse.ts";
import { createWsTransport } from "./transport-ws.ts";
import { createIdeTransport } from "./transport-ide.ts";
import { createSdkTransport, createInProcessRegistry } from "./transport-sdk.ts";
import { createProxyTransport } from "./proxy.ts";
import { createConnectorAuth, withConnectorAuth } from "./oauth-connector.ts";
import type { ConnectorAuth, ConnectorOAuthOptions } from "./oauth-connector.ts";
import { readOAuthConfig } from "./oauth.ts";
import type { OAuthError, OAuthToken } from "./oauth.ts";
import { environmentCredential, withUserCredential } from "./danaco-credential.ts";
import { DANACO_SERVER_NAME, decorateDanacoTool, describeDanacoFailure, planDanacoServer } from "./danaco-mcp.ts";
import type { DanacoServerOptions } from "./danaco-mcp.ts";
import { resourceTools } from "./resources.ts";
import type { McpClientProvider } from "./resources.ts";
import { listAllPrompts, promptCommands } from "./prompts.ts";
import type { PromptCommand } from "./prompts.ts";
import { registerElicitation } from "./elicitation.ts";
import type { ElicitationPort } from "./elicitation.ts";
import { registerSampling } from "./sampling.ts";
import type { SamplingPort } from "./sampling.ts";
import { registerRoots } from "./roots.ts";
import type { ListToolsResult, McpToolSpec, Root, ServerRequestConsent } from "./mcp-types.ts";
import type {
  InProcessRegistry,
  McpClient,
  NetworkPort,
  TransportDeps,
  TransportError,
  TransportSpec,
} from "./transport-types.ts";

/** Ten opis zawiera nazwę narzędzia serwera wejścia i wyjścia standardowego oraz opcjonalny opis, schemat wejścia i adnotacje. */
interface McpTool {
  name: string;
  description?: string;
  inputSchema?: Record<string, unknown>;
  annotations?: { readOnlyHint?: boolean; title?: string };
}

/** Ten blok treści wyniku narzędzia zawiera rodzaj oraz opcjonalny tekst, identyfikator URI i nazwę. */
interface McpContent {
  type: string;
  text?: string;
  uri?: string;
  name?: string;
}

/** Ten stan jednego serwera trafia do widoku `/mcp` i zawiera nazwę, rodzaj transportu oraz tekstowy stan połączenia. */
interface ProgramServerStatus {
  name: string;
  kind: string;
  status: string;
  detail?: string;
}

/**
 * Ten wynik połączenia zawiera zarejestrowane narzędzia, komunikaty startowe dla użytkownika, błędy
 * serwerów według nazwy, stan serwerów, polecenia z promptów serwera, dostawcę klientów dla narzędzi
 * zasobów, oczekiwanie na odświeżenia, ponowne pobranie wykazu narzędzi i zamknięcie połączeń.
 */
interface ProgramConnectors {
  tools: string[];
  notices: string[];
  failures: Record<string, string>;
  servers: ProgramServerStatus[];
  promptCommands: PromptCommand[];
  provider: McpClientProvider;
  settled(): Promise<void>;
  refresh(): Promise<string[]>;
  login?(name: string, signal?: AbortSignal): Promise<Result<OAuthToken, OAuthError>>;
  logout?(name: string): Result<void, string>;
  oauthStatus?(): Record<string, unknown>[];
  close(): void;
}

/**
 * Te opcje połączenia obejmują katalog roboczy, serwery pluginów, zgodę operatora na żądania serwera,
 * dostawcę katalogów roboczych, porty próbkowania i elicytacji, port sieciowy, zegar, rejestr serwerów
 * działających w tym samym procesie oraz opcje wbudowanego serwera programów Danaco. Zależności
 * transportu przekazuje integrator.
 */
interface ConnectOptions {
  cwd?: string;
  pluginServers?: Record<string, unknown>;
  consent?: ServerRequestConsent;
  roots?: () => Root[];
  samplingPort?: SamplingPort;
  elicitationPort?: ElicitationPort;
  network?: NetworkPort;
  clock?: Clock;
  inProcess?: InProcessRegistry;
  oauth?: ConnectorOAuthOptions;
  danaco?: DanacoServerOptions;
}

/**
 * To powiązanie dodaje serwerowi sieciowemu dodatkową obsługę: port sieciowy z uwierzytelnieniem,
 * podmianę narzędzia po zbudowaniu oraz opis błędu połączenia.
 */
interface NetworkWiring {
  network: NetworkPort;
  decorate(tool: ToolDefinition, call: (name: string, input: Record<string, unknown>, signal: AbortSignal) => Promise<ToolResult>): ToolDefinition;
  describeFailure(error: TransportError): string;
}

const OAUTH_KINDS: readonly string[] = ["http", "streamable-http", "sse", "ws"];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Odczytuje serwery wejścia i wyjścia standardowego z pliku konfiguracyjnego. Rozpoznawana jest sekcja
 * serwerów, a w niej wpisy wejścia i wyjścia standardowego z poleceniem, argumentami oraz zmiennymi
 * środowiskowymi; wpisy innego rodzaju są pomijane, ponieważ ten plik obsługuje wyłącznie transport
 * wejścia i wyjścia standardowego, a serwery sieciowe są wprowadzane przez odkrywanie konfiguracji.
 *
 * @param path Ścieżka pliku konfiguracyjnego, z którego odczytywane są serwery.
 * @returns Mapa serwerów wejścia i wyjścia standardowego według nazwy.
 */
function readServers(path: string): Record<string, StdioServer> {
  const data: unknown = JSON.parse(readFileSync(path, "utf8"));
  const section = isRecord(data) && isRecord(data["mcpServers"]) ? data["mcpServers"] : {};
  const servers: Record<string, StdioServer> = {};
  for (const [name, entry] of Object.entries(section)) {
    if (!isRecord(entry) || (entry["type"] !== undefined && entry["type"] !== "stdio") || typeof entry["command"] !== "string") continue;
    const args = Array.isArray(entry["args"]) ? entry["args"].filter((item): item is string => typeof item === "string") : [];
    const env = isRecord(entry["env"]) ? Object.fromEntries(Object.entries(entry["env"]).filter(([, value]) => typeof value === "string")) as Record<string, string> : {};
    servers[name] = { command: entry["command"], args, env, ...(typeof entry["cwd"] === "string" ? { cwd: entry["cwd"] } : {}) };
  }
  return servers;
}

/** Rozpoznaje brak pliku (ENOENT), aby pusty wskaźnik konfiguracji nie był raportowany jako błąd. */
function isMissingFile(error: unknown): boolean {
  return typeof error === "object" && error !== null && "code" in error && (error as { code?: unknown }).code === "ENOENT";
}

// Odczyt odporny: uszkodzony plik konfiguracji zapisuje błąd i nie zatrzymuje ładowania pozostałych
// serwerów (tak jak odkrywanie `.mcp.json`); brak pliku jest pomijany bez błędu.
function readServersSafe(path: string): { servers: Record<string, StdioServer>; error?: string } {
  try {
    return { servers: readServers(path) };
  } catch (error) {
    if (isMissingFile(error)) return { servers: {} };
    return { servers: {}, error: error instanceof Error ? `config file is not valid JSON: ${error.message}` : "config file is not valid JSON" };
  }
}

/**
 * Składa tekstową reprezentację treści wyniku narzędzia. Bloki tekstowe są zachowywane, odnośniki do
 * zasobów są przedstawiane jako krótka wzmianka, a pozostałe rodzaje bloków jako wzmianka o rodzaju.
 *
 * @param content Wartość treści wyniku narzędzia odebrana od serwera.
 * @returns Tekstowa reprezentacja treści wyniku narzędzia.
 */
function contentText(content: unknown): string {
  if (!Array.isArray(content)) return "";
  return content
    .filter(isRecord)
    .map((block) => {
      const item = block as unknown as McpContent;
      if (item.type === "text") return item.text ?? "";
      if (item.type === "resource_link") return `[resource ${item.name ?? ""} ${item.uri ?? ""}]`.replace(/\s+\]/, "]");
      return `[${item.type}]`;
    })
    .join("\n");
}

function programTool(server: string, tool: McpTool, connection: StdioMcpConnection): ToolDefinition {
  const schema = { type: "object", properties: {}, ...(tool.inputSchema ?? {}) } as unknown as JsonSchemaObject;
  return {
    name: `mcp__${server}__${tool.name}`,
    ...(tool.annotations?.title !== undefined ? { title: tool.annotations.title } : {}),
    description: tool.description ?? "",
    inputSchema: schema,
    sideEffects: tool.annotations?.readOnlyHint === true ? "read" : "exec",
    async run(input) {
      if (connection.closed) {
        const text = `MCP server ${server} is not connected. ${connection.stderrTail()}`.trim();
        return { view: viewModel(markdown(text)), text, isError: true };
      }
      const result = await connection.request("tools/call", { name: tool.name, arguments: input });
      const record = isRecord(result) ? result : {};
      const text = contentText(record["content"]);
      return { view: viewModel(markdown(text)), text, isError: record["isError"] === true, ...(record["structuredContent"] !== undefined ? { data: record["structuredContent"] } : {}) };
    },
  };
}

// Wywołanie narzędzia serwera sieciowego woła klienta korelującego i zwraca wynik jako ToolResult: błąd
// protokołu albo zbyt duży wynik wraca jako wynik z oznaczeniem błędu, a nie jako wyjątek.
async function callNetworkTool(server: string, client: McpClient, tool: string, input: Record<string, unknown>, signal?: AbortSignal): Promise<ToolResult> {
  const result = await client.request("tools/call", { name: tool, arguments: input }, signal === undefined ? undefined : { signal });
  if (!result.ok) {
    const text = `MCP server ${server} call failed: ${result.error.message}`;
    return { view: viewModel(markdown(text)), text, isError: true };
  }
  const record = isRecord(result.value) ? result.value : {};
  const text = contentText(record["content"]);
  return { view: viewModel(markdown(text)), text, isError: record["isError"] === true, ...(record["structuredContent"] !== undefined ? { data: record["structuredContent"] } : {}) };
}

function networkTool(server: string, spec: McpToolSpec, client: McpClient): ToolDefinition {
  const schema = { type: "object", properties: {}, ...spec.inputSchema } as unknown as JsonSchemaObject;
  return {
    name: `mcp__${server}__${spec.name}`,
    ...(spec.title !== undefined ? { title: spec.title } : {}),
    description: spec.description ?? "",
    inputSchema: schema,
    sideEffects: spec.annotations?.readOnlyHint === true ? "read" : "exec",
    run: (input) => callNetworkTool(server, client, spec.name, input),
  };
}

/**
 * Tworzy domyślny port sieciowy oparty na globalnych funkcjach pobierania zasobów oraz połączenia gniazda
 * sieciowego, dzięki czemu transporty nie wykonują operacji wejścia i wyjścia bezpośrednio.
 *
 * @returns Domyślny port sieciowy udostępniający pobieranie zasobów oraz połączenie gniazda sieciowego.
 */
function nodeNetworkPort(): NetworkPort {
  return {
    async fetch(url, init) {
      const response = await fetch(url, {
        method: init.method,
        headers: init.headers,
        ...(init.body !== undefined ? { body: init.body } : {}),
        ...(init.signal !== undefined ? { signal: init.signal } : {}),
      });
      return {
        status: response.status,
        header: (name) => response.headers.get(name) ?? undefined,
        text: () => response.text(),
        stream: () => streamChunks(response.body),
      };
    },
    async connectWebSocket(url, protocols) {
      try {
        const socket = new WebSocket(url, protocols);
        return {
          ok: true,
          value: {
            send: (data) => socket.send(data),
            close: (code, reason) => socket.close(code, reason),
            onMessage: (handler) => socket.addEventListener("message", (event) => handler(String(event.data))),
            onClose: (handler) => socket.addEventListener("close", (event) => handler({ reason: event.reason, code: event.code })),
          },
        };
      } catch (error) {
        return { ok: false, error: { code: "network", message: error instanceof Error ? error.message : String(error) } };
      }
    },
  };
}

function streamChunks(body: ReadableStream<Uint8Array> | null): AsyncIterable<string> | undefined {
  if (body === null) return undefined;
  return (async function* decode() {
    const decoder = new TextDecoder();
    for await (const chunk of body as unknown as AsyncIterable<Uint8Array>) yield decoder.decode(chunk, { stream: true });
  })();
}

/** Wybiera fabrykę transportu po rodzaju serwera; proxy opakowuje wewnętrzny transport sieciowy. */
function buildTransport(spec: TransportSpec, deps: TransportDeps) {
  switch (spec.kind) {
    case "http":
    case "streamable-http":
      return createHttpTransport(spec, deps);
    case "sse":
      return createSseTransport(spec, deps);
    case "ws":
      return createWsTransport(spec, deps);
    case "sse-ide":
    case "ws-ide":
      return createIdeTransport(spec, deps);
    case "sdk":
      return createSdkTransport(spec, deps);
    case "proxy":
      return createProxyTransport(spec, deps, { inner: createHttpTransport });
    default:
      return { ok: false as const, error: { code: "config" as const, message: "stdio server reaches the dedicated path, not the transport dispatch" } satisfies TransportError };
  }
}

// Porty zastępcze używane, gdy zgoda jest ustawiona, lecz integrator nie wstrzyknął prawdziwego
// kanału; przy domyślnej odmowie nigdy nie zostają wywołane, a gdy zgoda zezwoli, odmawiają bezpiecznie.
const denyElicitationPort: ElicitationPort = { request: async () => ({ action: "cancel" }) };
const denySamplingPort: SamplingPort = { complete: async () => err({ code: -32001, message: "no sampling channel is configured for this session" }) };

// Zdolności żądań serwera są rejestrowane zawsze, gdy podano zgodę, aby ogłoszone w `initialize`
// `elicitation` i `sampling` były spójne z obsługą (zamiast method-not-found). Zgoda rozstrzyga dostęp.
function registerServerRequests(client: McpClient, name: string, options: ConnectOptions): void {
  const consent = options.consent;
  if (consent !== undefined) {
    registerElicitation(client, { serverName: name, consent, port: options.elicitationPort ?? denyElicitationPort });
    registerSampling(client, { serverName: name, consent, port: options.samplingPort ?? denySamplingPort });
  }
  if (options.roots !== undefined) registerRoots(client, { serverName: name, roots: options.roots });
}

/**
 * Zbiera specyfikacje serwerów: pojedynczy plik połączeń (stdio), odkrywanie (użytkownik, projekt, flaga
 * `--mcp-config`) i serwery pluginów. Przy `--strict-mcp-config` zostają wyłącznie serwery z flagi `--mcp-config`.
 */
function collectSpecs(env: EnvSource, configPath: string | undefined, options: ConnectOptions): { specs: Map<string, TransportSpec>; failures: Record<string, string> } {
  const specs = new Map<string, TransportSpec>();
  const failures: Record<string, string> = {};
  const strict = strictFlagConfig(env);
  if (configPath !== undefined && !strict) {
    const read = readServersSafe(configPath);
    if (read.error !== undefined) failures[configPath] = read.error;
    for (const [name, server] of Object.entries(read.servers)) specs.set(name, { kind: "stdio", command: server.command, args: server.args ?? [], env: server.env ?? {}, ...(server.cwd !== undefined ? { cwd: server.cwd } : {}) });
  }
  if (options.cwd !== undefined) {
    const discovery = discoverServers({ cwd: options.cwd, env });
    // Błędy konfiguracji z flagi --mcp-config trafiają do wykazu niepowodzeń, żeby użytkownik je zobaczył.
    for (const issue of discovery.errors) if (issue.scope === "local") failures[issue.name] = issue.message;
    const context = buildPolicyContext(env, openApprovalStore(env), options.cwd);
    for (const server of selectServers(discovery, context).load) if (!specs.has(server.name)) specs.set(server.name, server.spec);
  }
  for (const [name, raw] of Object.entries(strict ? {} : (options.pluginServers ?? {}))) {
    const parsed = parseServerSpec(raw);
    if (!parsed.ok) failures[name] = parsed.error;
    else if (!specs.has(name)) specs.set(name, parsed.value);
  }
  return { specs, failures };
}

/**
 * Łączy produkt z wybranymi serwerami programowymi i rejestruje ich narzędzia; przy braku źródeł nie
 * wykonuje żadnego połączenia. Narzędzie o nazwie już zajętej w rejestrze jest pomijane, a serwery
 * sieciowe, serwery działające w tym samym procesie oraz serwery pośredniczące korzystają z klienta
 * połączenia. Niepowodzenie pojedynczego serwera jest zapisywane w wykazie błędów i nie zatrzymuje reszty.
 *
 * @param registry Rejestr narzędzi, w którym rejestrowane są narzędzia połączonych serwerów.
 * @param env Źródło zmiennych środowiskowych, z którego odczytywana jest konfiguracja połączenia.
 * @param options Opcje połączenia obejmujące katalog roboczy, serwery pluginów, zgody oraz porty.
 * @returns Wynik połączenia obejmujący zarejestrowane narzędzia, błędy, stan serwerów oraz operacje sterujące.
 */
async function connectPrograms(registry: ToolRegistry, env: EnvSource, options: ConnectOptions = {}): Promise<ProgramConnectors> {
  const values = readGroup(PROGRAMS, env);
  const info = { protocolVersion: values.PROTOCOL_VERSION, name: values.CLIENT_NAME, version: values.CLIENT_VERSION, callTimeoutMs: values.CALL_TIMEOUT_MS };
  const deps: TransportDeps = {
    limits: buildTransportLimits(env),
    network: options.network ?? nodeNetworkPort(),
    clock: options.clock ?? systemClock,
    inProcess: options.inProcess ?? createInProcessRegistry(),
  };
  const stdioConnections: StdioMcpConnection[] = [];
  const networkClients = new Map<string, McpClient>();
  const oauthByServer = new Map<string, ConnectorAuth>();
  const tools: string[] = [];
  const servers: ProgramServerStatus[] = [];
  const registrations: (() => Promise<void>)[] = [];
  const promptList: PromptCommand[] = [];
  let refreshing: Promise<void> = Promise.resolve();
  const collected = collectSpecs(env, values.CONFIG, options);
  const failures: Record<string, string> = { ...collected.failures };
  const notices: string[] = [];
  const danacoPlan = collected.specs.has(DANACO_SERVER_NAME) ? undefined : await planDanacoServer(env, options.danaco?.credential ?? environmentCredential(env));

  const addTool = (definition: ToolDefinition): void => {
    if (registry.get(definition.name) === undefined && registry.register(definition).ok && !tools.includes(definition.name)) tools.push(definition.name);
  };

  const connectStdio = async (name: string, spec: TransportSpec & { kind: "stdio" }): Promise<void> => {
    let connection: StdioMcpConnection | undefined;
    try {
      const server: StdioServer = { command: spec.command, args: spec.args ?? [], env: spec.env ?? {}, ...(spec.cwd !== undefined ? { cwd: spec.cwd } : {}) };
      connection = new StdioMcpConnection(server, env, info);
      stdioConnections.push(connection);
      const opened = connection;
      const register = async (): Promise<void> => {
        for (const tool of await opened.listTools()) if (isRecord(tool) && typeof tool["name"] === "string") addTool(programTool(name, tool as unknown as McpTool, opened));
      };
      await opened.initialize(values.CONNECT_TIMEOUT_MS);
      registrations.push(register);
      await register();
      opened.onNotification = (method) => {
        if (method === "notifications/tools/list_changed") refreshing = refreshing.then(register).catch(() => undefined);
      };
      servers.push({ name, kind: "stdio", status: "connected" });
    } catch (error) {
      failures[name] = error instanceof Error ? error.message : String(error);
      connection?.close();
      servers.push({ name, kind: "stdio", status: "failed", detail: failures[name] });
    }
  };

  const connectNetwork = async (name: string, spec: TransportSpec, wiring?: NetworkWiring): Promise<void> => {
    let serverDeps = wiring === undefined ? deps : { ...deps, network: wiring.network };
    if (wiring === undefined && options.oauth !== undefined && "url" in spec && OAUTH_KINDS.includes(spec.kind)) {
      const auth = createConnectorAuth(name, spec.url, { network: deps.network, clock: deps.clock, options: { ...options.oauth, config: options.oauth.config ?? readOAuthConfig(env) } });
      oauthByServer.set(name, auth);
      serverDeps = { ...deps, network: withConnectorAuth(deps.network, auth) };
    }
    const transport = buildTransport(spec, serverDeps);
    if (!transport.ok) {
      failures[name] = transport.error.message;
      servers.push({ name, kind: spec.kind, status: "failed", detail: transport.error.message });
      return;
    }
    const client = createMcpClient(name, transport.value, serverDeps);
    // Zdolności żądań serwera są rejestrowane przed `initialize`, aby obsługa była gotowa, gdy serwer
    // odezwie się zaraz po `notifications/initialized`, a nie trafiał na method-not-found.
    registerServerRequests(client, name, options);
    networkClients.set(name, client);
    const initialized = await client.initialize();
    if (!initialized.ok) {
      const message = wiring === undefined ? initialized.error.message : wiring.describeFailure(initialized.error);
      failures[name] = message;
      client.close();
      networkClients.delete(name);
      servers.push({ name, kind: spec.kind, status: "failed", detail: message });
      return;
    }
    const toolOf = (tool: McpToolSpec): ToolDefinition => {
      const definition = networkTool(name, tool, client);
      return wiring === undefined ? definition : wiring.decorate(definition, (toolName, input, signal) => callNetworkTool(name, client, toolName, input, signal));
    };
    const register = async (): Promise<void> => {
      let cursor: string | undefined;
      do {
        const listed = await client.request("tools/list", cursor !== undefined ? { cursor } : undefined);
        if (!listed.ok || !isRecord(listed.value)) break;
        const result = listed.value as unknown as ListToolsResult;
        for (const tool of Array.isArray(result.tools) ? result.tools : []) if (isRecord(tool) && typeof tool["name"] === "string") addTool(toolOf(tool));
        cursor = typeof result.nextCursor === "string" ? result.nextCursor : undefined;
      } while (cursor !== undefined);
    };
    registrations.push(register);
    await register();
    client.onNotification("notifications/tools/list_changed", () => {
      refreshing = refreshing.then(register).catch(() => undefined);
    });
    if (client.capabilities.prompts !== undefined) {
      const prompts = await listAllPrompts(client);
      if (prompts.ok) for (const command of promptCommands(name, prompts.value, client)) promptList.push(command);
    }
    servers.push({ name, kind: spec.kind, status: "connected", ...(spec.kind === "proxy" || spec.kind === "http" || spec.kind === "streamable-http" ? { detail: spec.url } : {}) });
  };

  // Wyjątek z jednego serwera sieciowego (na przykład uszkodzona odpowiedź `initialize`) trafia do wykazu
  // błędów, a jego klient jest zamykany; pozostałe serwery łączą się dalej.
  const failNetwork = (name: string, kind: string, error: unknown): void => {
    const message = error instanceof Error ? error.message : String(error);
    failures[name] = message;
    networkClients.get(name)?.close();
    networkClients.delete(name);
    servers.push({ name, kind, status: "failed", detail: message });
  };

  const connections = [...collected.specs].map(([name, spec]) =>
    spec.kind === "stdio" ? connectStdio(name, spec) : connectNetwork(name, spec).catch((error: unknown) => failNetwork(name, spec.kind, error)),
  );
  if (danacoPlan?.status === "unavailable") {
    notices.push(danacoPlan.message);
    if (!danacoPlan.missingUrl) {
      failures[DANACO_SERVER_NAME] = danacoPlan.message;
      servers.push({ name: DANACO_SERVER_NAME, kind: "streamable-http", status: "failed", detail: danacoPlan.message });
    }
  }
  if (danacoPlan?.status === "ready") {
    const danacoOptions = options.danaco ?? {};
    const wiring: NetworkWiring = {
      network: withUserCredential(deps.network, danacoPlan.credential),
      decorate: (tool, call) => decorateDanacoTool(tool, danacoPlan, call, danacoOptions),
      describeFailure: describeDanacoFailure,
    };
    connections.push(connectNetwork(DANACO_SERVER_NAME, danacoPlan.spec, wiring).catch((error: unknown) => failNetwork(DANACO_SERVER_NAME, danacoPlan.spec.kind, error)));
  }
  await Promise.all(connections);

  const provider: McpClientProvider = { serverNames: () => [...networkClients.keys()], getClient: (name) => networkClients.get(name) };
  if (networkClients.size > 0) for (const tool of resourceTools(provider)) if (registry.get(tool.name) === undefined) registry.register(tool);
  tools.sort();
  return {
    tools,
    notices,
    failures,
    servers,
    promptCommands: promptList,
    provider,
    settled: () => refreshing,
    refresh: async () => {
      await Promise.all(registrations.map((register) => register().catch(() => undefined)));
      tools.sort();
      return [...tools];
    },
    login: async (name, signal) => {
      const auth = oauthByServer.get(name);
      return auth === undefined ? err({ code: "config", message: `no OAuth connector named ${JSON.stringify(name)}` }) : auth.login(signal);
    },
    logout: (name) => {
      const auth = oauthByServer.get(name);
      return auth === undefined ? err(`no OAuth connector named ${JSON.stringify(name)}`) : auth.logout();
    },
    oauthStatus: () => [...oauthByServer.values()].map((auth) => auth.status()),
    close: () => {
      for (const connection of stdioConnections) connection.close();
      for (const client of networkClients.values()) client.close();
    },
  };
}

export { connectPrograms, contentText, readServers, nodeNetworkPort };
export type { ProgramConnectors, ProgramServerStatus, ConnectOptions };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
