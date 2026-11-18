// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł złożenia silnika. Odpowiada za połączenie gotowych sektorów w jeden przepływ: ustawienia,
// logowanie i klient API, wbudowane narzędzia z bramką uprawnień, plan cache żądania oraz
// historia rozmowy prowadzona przez kolejne wiadomości operatora, z hookami na starcie sesji, przy
// każdej wiadomości oraz przed i po każdym narzędziu.

import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { homedir } from "node:os";
import { randomUUID } from "node:crypto";
import type { EnvSource } from "../config/index.ts";
import { readSectorKeys } from "../sdk/keys.ts";
import { resolveAuth } from "../auth/sources.ts";
import { createClient } from "../sdk/client.ts";
import { createEngineGateway } from "../gateway/engine-gateway.ts";
import type { EngineGateway } from "../gateway/engine-gateway.ts";
import type { AccountRegistry } from "../gateway/accounts.ts";
import { AgentRegistry } from "../agents/registry.ts";
import type { Client } from "../sdk/client.ts";
import type {
	MessageParam,
	ToolDefinition as WireToolDefinition,
} from "../sdk/types.ts";
import { applyRequestPlan, resolveCacheKeys } from "../cache/index.ts";
import type { CacheKeys } from "../cache/index.ts";
import {
	createBuiltinRegistry,
	createToolContext,
	runBuiltinTool,
} from "../tools/registry.ts";
import type {
	PermissionDecision,
	PermissionRequest,
	ToolRegistry,
} from "../tools/tool.ts";
import { markdown, viewModel } from "../view/index.ts";
import type { ViewModel } from "../view/index.ts";
import { createEngineHooks } from "../hooks/engine-hooks.ts";
import { createOutputClassifier } from "../hooks/danaco/quality/code-defects/classifier.ts";
import type { EngineHooks } from "../hooks/engine-hooks.ts";
import { DanacoError } from "../shared/index.ts";
import { readEngineKeys } from "./keys.ts";
import type { EngineKeys } from "./keys.ts";
import { runLoop } from "./loop.ts";
import {
	loadTranscript,
	saveTranscript,
	transcriptPath,
} from "./transcript.ts";
import type { LoopEvents, LoopResult, ToolCall, ToolOutcome } from "./loop.ts";

// --- Zależności z zewnątrz ---
/** Funkcja bramki uprawnień przekazywana narzędziom. */
type PermissionFn = (request: PermissionRequest) => Promise<PermissionDecision>;

/**
 * Ustawienia utworzenia silnika. `permission` rozstrzyga wywołania wymagające zgody (w terminalu
 * pyta operatora), `emit` odbiera widoki postępu narzędzi i komunikaty hooków, `model` nadpisuje
 * model z ustawień, `hooks` to hooki utworzone wcześniej (np. na potrzeby bramki w terminalu),
 * a `group` to identyfikator grupy sesji, której aktywne konto uwierzytelnia żądania.
 */
interface EngineOptions {
	env: EnvSource;
	cwd: string;
	permission: PermissionFn;
	emit?(view: ViewModel): void;
	model?: string;
	hooks?: EngineHooks;
	// Tryb usługi musi wystartować bez konta, bo klient okienkowy loguje użytkownika już po starcie.
	allowNoAuth?: boolean;
	agents?: AgentRegistry;
	// Identyfikator sesji do wznowienia; historia rozmowy jest wtedy wczytywana z katalogu sesji.
	resume?: string;
	group?: string;
}

/**
 * Uruchomiony silnik: model, sesja, nazwy narzędzi, hooki, rejestr kont z grupą sesji, przyjęcie
 * kolejnej wiadomości operatora i zmiana modelu dla kolejnych tur (żądanie `set_model`).
 */
interface Engine {
	model: string;
	session: { id: string; dir: string };
	toolNames: string[];
	hooks: EngineHooks;
	accounts: AccountRegistry;
	group: string;
	gateway: EngineGateway;
	// Tryb usługi dokłada w trakcie sesji narzędzia serwerów MCP klienta i czyta rejestr agentów.
	tools: ToolRegistry;
	agents: AgentRegistry;
	send(
		text: string,
		events: LoopEvents,
		signal: AbortSignal,
	): Promise<LoopResult>;
	setModel(model: string): void;
}

// --- Sesja ---
/** Ustala katalog sesji z ustawień albo katalogu tymczasowego systemu i tworzy go. */
// Sesje leżą domyślnie w katalogu domowym, a nie tymczasowym, bo wznowienie ma działać także po
// ponownym uruchomieniu komputera. Identyfikator ma postać UUID, jak w hookach sesji serwera.
function prepareSession(
	keys: EngineKeys,
	resume: string | undefined,
): { id: string; dir: string } {
	const id = resume ?? randomUUID();
	const root = keys.sessionsRoot ?? join(homedir(), ".danaco", "sessions");
	const dir =
		resume === undefined && keys.sessionDir !== undefined
			? keys.sessionDir
			: join(root, id);
	mkdirSync(dir, { recursive: true, mode: 0o700 });
	return { id, dir };
}

// --- Wykonanie narzędzia dla pętli ---
/** Przycina wynik narzędzia do limitu z ustawień i zaznacza, ile znaków pominięto. */
function clip(text: string, max: number): string {
	if (text.length <= max) return text;
	return (
		text.slice(0, max) +
		`\n[output truncated: ${text.length - max} more characters]`
	);
}

/**
 * Tworzy funkcję wykonującą narzędzie z rejestru. Wynik tekstowy narzędzia trafia do modelu, a w
 * jego braku dane w postaci JSON; błąd narzędzia wraca do modelu jako wynik z oznaczeniem błędu.
 */
function toolExecutor(
	registry: ToolRegistry,
	options: EngineOptions,
	session: { id: string; dir: string },
	keys: EngineKeys,
): (call: ToolCall, signal: AbortSignal) => Promise<ToolOutcome> {
	return async (call, signal) => {
		const context = createToolContext({
			env: options.env,
			cwd: options.cwd,
			signal,
			session,
			emit: options.emit ?? (() => {}),
			permission: options.permission,
		});
		const result = await runBuiltinTool(
			registry,
			call.name,
			call.input,
			context,
		);
		if (!result.ok) {
			const hint = result.error.hint ? `\n${result.error.hint}` : "";
			return {
				content: clip(
					`${result.error.code}: ${result.error.message}${hint}`,
					keys.toolResultMaxChars,
				),
				isError: true,
			};
		}
		const value = result.value;
		const text =
			value.text ??
			(value.data === undefined ? "(no output)" : JSON.stringify(value.data));
		return {
			content: clip(text, keys.toolResultMaxChars),
			isError: value.isError === true,
		};
	};
}

// --- Złożenie ---
/** Zamienia definicje narzędzi z rejestru na postać pola `tools` żądania. */
function wireTools(registry: ToolRegistry): WireToolDefinition[] {
	return registry
		.wire()
		.map((tool) => ({
			name: tool.name,
			description: tool.description,
			input_schema: { ...tool.input_schema },
		}));
}

/** Buduje prompt systemowy z promptu bazowego i opisu środowiska pracy. */
function systemPrompt(keys: EngineKeys, cwd: string): string {
	return `${keys.systemPrompt}\n\nWorking directory: ${cwd}\nPlatform: ${process.platform}`;
}

/**
 * Składa silnik: ustawienia, logowanie, klienta API, rejestr narzędzi i plan cache. Brak
 * jakiejkolwiek ścieżki logowania kończy się błędem z kodem `ERR_ENGINE_NO_AUTH`.
 */
async function createEngine(options: EngineOptions): Promise<Engine> {
	const keys = readEngineKeys(options.env);
	const sectorKeys = readSectorKeys(options.env);
	const auth = resolveAuth(sectorKeys);
	const group = options.group ?? "default";
	const gateway = await createEngineGateway({
		env: options.env,
		keys: sectorKeys,
		auth,
		group,
	});
	const accounts = gateway.registry;
	const noAuth = (): DanacoError =>
		new DanacoError(
			"ERR_ENGINE_NO_AUTH",
			"No authentication is configured: set an API key or a token for the API URL.",
		);
	if (accounts.activeFor(group) === undefined && options.allowNoAuth !== true)
		throw noAuth();
	const url = auth?.url ?? sectorKeys.apiUrl ?? sectorKeys.gatewayUrl;
	const source = accounts.authSourceFor(group);
	const client: Client = await createClient({
		keys: sectorKeys,
		auth: { kind: "accounts", source, url },
		fetch: gateway.fetch,
	});
	const registered = createBuiltinRegistry(options.env);
	if (!registered.ok) throw registered.error;
	const registry = registered.value;
	const cacheKeys: CacheKeys = resolveCacheKeys(options.env);
	const session = prepareSession(keys, options.resume);
	const historyFile = transcriptPath(session.dir, keys.transcriptFile);
	const restored =
		options.resume === undefined ? undefined : loadTranscript(historyFile);
	let model = options.model ?? restored?.model ?? keys.model;
	const history: MessageParam[] = restored ? [...restored.messages] : [];
	const persist = (): void =>
		saveTranscript(historyFile, {
			sessionId: session.id,
			model,
			cwd: options.cwd,
			savedAt: new Date().toISOString(),
			messages: history,
		});
	const hooks =
		options.hooks ?? createEngineHooks({ env: options.env, cwd: options.cwd });
	hooks.bind(session);
	const notify = (text: string): void =>
		options.emit?.(viewModel(markdown(text), { source: "hooks" }));
	const confirm = async (call: ToolCall, reason: string): Promise<boolean> => {
		if (reason) notify(reason);
		return (
			(
				await options.permission({
					tool: call.name,
					sideEffects: "exec",
					input: call.input,
				})
			).behavior === "allow"
		);
	};
	const execute = hooks.wrapExecute(
		toolExecutor(registry, options, session, keys),
		{ confirm, notify },
	);
	return {
		get model() {
			return model;
		},
		session,
		get toolNames() {
			return registry.names();
		},
		tools: registry,
		agents: options.agents ?? new AgentRegistry(),
		hooks,
		accounts,
		group,
		gateway,
		setModel(next) {
			model = next;
		},
		async send(text, events, signal) {
			if (accounts.activeFor(group) === undefined) throw noAuth();
			const prompt = await hooks.prompt(text, signal, { notify });
			if (prompt.blocked) {
				notify(prompt.reason);
				return { end: "completed", turns: 0, last: undefined };
			}
			history.push({ role: "user", content: prompt.content });
			try {
				return await runLoop({
					model,
					maxTokens: keys.maxTokens,
					maxTurns: keys.maxTurns,
					system: systemPrompt(keys, options.cwd),
					tools: wireTools(registry),
					history,
					send: (params, abort) =>
						client.messages.stream(params, { signal: abort }),
					execute,
					prepare: (params) => applyRequestPlan(params, cacheKeys).params,
					compaction: {
						thresholdTokens: keys.autoCompactTokens,
						maxTokens: keys.compactMaxTokens,
						prompt: keys.compactPrompt,
					},
					classifier: () =>
						createOutputClassifier({ env: options.env, cwd: options.cwd }),
					events,
					signal,
				});
			} finally {
				persist();
			}
		},
	};
}

export { createEngine, systemPrompt };
export type { Engine, EngineOptions, PermissionFn };
