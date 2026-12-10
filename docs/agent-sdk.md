<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- https://github.com/DanacoOfficial | support@danaco-group.pl -->
<!-- -->
<!-- Module:           docs/agent-sdk.md -->
<!-- Responsibility:   Opisuje publiczne SDK agenta: query(), tool(), createSdkMcpServer(), opcje i protokół sterujący. -->
<!-- Dependencies:     brak -->
<!-- Author:           Danaco Official -->
<!-- Version:          1.1.0 -->
<!-- License:          see the LICENSE file or https://www.danaco-group.pl -->

# SDK agenta

Pakiet `@danaco-code-cli/agent-sdk` (`packages/agent-sdk/src/index.ts`) uruchamia proces Danaco Code CLI w trybie strumieniowym (`--print --input-format stream-json --output-format stream-json --verbose --await-initialize --sdk`) i prowadzi z nim protokół NDJSON. Klient rozstrzyga uprawnienia i obsługuje narzędzia MCP działające w jego procesie.

```ts
import { createSdkMcpServer, query, tool } from "@danaco-code-cli/agent-sdk";

const calc = createSdkMcpServer({
  name: "calc",
  tools: [tool("add", "Dodaje liczby.", { type: "object", properties: { a: { type: "number" }, b: { type: "number" } }, required: ["a", "b"] }, async ({ a, b }) => ({ content: [{ type: "text", text: String(Number(a) + Number(b)) }] }))],
});

for await (const message of query({ prompt: "Ile to 2+3?", options: { mcpServers: { calc }, canUseTool: async () => ({ behavior: "allow" }) } })) {
  if (message.type === "result") console.log(message.result);
}
```

## 1. Eksporty

| Eksport | Opis |
|---|---|
| `query({ prompt, options })` | `prompt`: tekst albo `AsyncIterable<SdkUserMessage>` (wiele tur); zwraca generator `SdkMessage` z metodami `interrupt()`, `setPermissionMode(mode)`, `setModel(model?)`, `close()` |
| `tool(name, description, inputSchema, handler, annotations?)` | definicja narzędzia MCP; nazwa `[A-Za-z0-9_-]{1,64}`, schemat typu `object` |
| `createSdkMcpServer({ name, version?, tools? })` | serwer MCP w procesie klienta; zgłasza błąd dla nazwy spoza `[A-Za-z0-9_-]{1,64}` i dla zdublowanych narzędzi |

Serwer obsługuje `initialize`, `ping`, `tools/list`, `tools/call` i powiadomienia `notifications/*`. Argumenty narzędzia są sprawdzane względem schematu (pola wymagane, typy, wyliczenia, `additionalProperties: false`); naruszenie i wyjątek handlera wracają jako wynik z `isError: true`.

## 2. Opcje `query()`

| Opcja | Skutek |
|---|---|
| `cwd`, `env` | katalog i środowisko procesu (domyślnie bieżące) |
| `model`, `fallbackModel` | `--model`, `--fallback-model` |
| `permissionMode` | `--permission-mode` (`default`, `plan`, `acceptEdits`, `dontAsk`, `auto`, `bypassPermissions`) |
| `maxTurns`, `includePartialMessages` | `--max-turns`, `--include-partial-messages` |
| `customSystemPrompt`, `appendSystemPrompt` | pola `systemPrompt` i `appendSystemPrompt` żądania `initialize` |
| `allowedTools`, `disallowedTools`, `additionalDirectories` | `--allowed-tools`, `--disallowed-tools` (po przecinku), `--add-dir` |
| `mcpServers` | serwery `type: "sdk"` zostają w procesie klienta (nazwy w `initialize.sdkMcpServers`); pozostałe trafiają do `--mcp-config` jako JSON |
| `hooks` | `{ PreToolUse: [{ matcher?: string, timeout?: number, hooks: [(input, toolUseID, {signal}) => output] }] }`: hooki w procesie klienta, wywoływane żądaniem `hook_callback`; nieznany identyfikator kończy się błędem |
| `canUseTool(tool, input, context)` | odpowiada na żądanie `can_use_tool`; `allow` bez `updatedInput` przekazuje oryginalne wejście; bez funkcji silnik dostaje odmowę „No canUseTool callback was provided.” |
| `permissionPromptToolName` | `--permission-prompt-tool` (narzędzie MCP rozstrzygające uprawnienia) |
| `settingSources` | `--setting-sources` (`user`, `project`, `local`; lista pusta wyłącza wszystkie) |
| `extraArgs` | dodatkowe flagi: klucz bez `--`, wartość `null` dla flagi logicznej |
| `maxBufferSize` | największy wiersz wyjścia procesu w bajtach (domyślnie 16 MiB); przekroczenie kończy proces i zgłasza wyjątek |
| `executable`, `executableArgs`, `pathToExecutable` | polecenie uruchamiające: skrypt `.ts`/`.js` idzie przez `bun` (albo `executable`), inna ścieżka jest uruchamiana wprost; domyślnie `apps/cli/src/cli.ts` repozytorium, a poza repozytorium `danaco-code` z PATH |
| `stderr` | odbiornik wyjścia diagnostycznego procesu |
| `abortController` | przerwanie kończy proces bez wyjątku |
| `resume`, `continue`, `sessionId` | `--resume`, `--continue`, `--session-id` |

## 3. Protokół sterujący

| Żądanie | Kierunek | Obsługa |
|---|---|---|
| `initialize` | klient → proces | wysyłane przed pierwszą wiadomością; niesie `sdkMcpServers`, `systemPrompt`, `appendSystemPrompt` |
| `hook_callback` | proces → klient | funkcja z `options.hooks[zdarzenie][].hooks`; identyfikatory `hook_1`, `hook_2`… trafiają do `initialize` jako `hooks[zdarzenie][] {matcher, hookCallbackIds, timeout}`; wynik funkcji (`decision`, `reason`, `hookSpecificOutput`, `continue`…) wraca silnikowi, wynik pusty to `{}` |
| `can_use_tool` | proces → klient | `canUseTool`; odpowiedź `{behavior: "allow", updatedInput}` albo `{behavior: "deny", message, interrupt?}` |
| `mcp_message` | proces → klient | `{server_name, message}` (JSON-RPC) do serwera w procesie; odpowiedź `{mcp_response}`; nieznany serwer daje błąd sterujący |
| `interrupt`, `set_permission_mode`, `set_model` | klient → proces | metody obiektu zwracanego przez `query()`; po zakończeniu sesji zwracają błąd „already finished” |
| `control_cancel_request` | proces → klient | przerywa sygnał `signal` wywołania zwrotnego w toku |

Żądania innych podtypów (na przykład `hook_callback`) dostają odpowiedź błędu „Unsupported control request”. Wyjątki: kod wyjścia procesu różny od zera przed pierwszym wynikiem daje błąd z końcówką stderr; zamknięcie przez `close()` albo `abortController` kończy generator bez błędu.

## 4. Testy

`bun test packages/agent-sdk` — 14 testów na atrapie procesu `tests/fake-cli.ts`: serwer MCP, budowa argumentów (rozpoznawanych przez `parseCliArguments` silnika), wybór uruchamiacza, komunikaty, `canUseTool`, hooki klienta, most `mcp_message`, wejście strumieniowe, sterowanie, błędy, `maxBufferSize`, przerwanie.

<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- Support: support@danaco-group.pl -->
