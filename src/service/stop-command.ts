// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Tylko polecenie `/STOP` przerywa trwającą turę, jak w relay launchera.

const STOP_COMMAND = /^\s*\/(?:[\w.-]+:)?stop(?:\s+([\s\S]*))?$/i;

const STOP_EMPTY_TEXT =
  "[DANACO_SESSION_NOTICE] Danaco Agent 5.0: Danaco Official stopped the current work with the " +
  "command `/STOP` and gave no further text. Wait for the next message of Danaco Official.\n" +
  "Danaco Official zatrzymał bieżące działanie poleceniem `/STOP` i nie podał dalszej treści. " +
  "Należy oczekiwać na kolejną wiadomość Danaco Official.";

function stopText(text: string): string | undefined {
  const match = STOP_COMMAND.exec(text);
  if (!match) return undefined;
  const rest = (match[1] ?? "").trim();
  return rest || STOP_EMPTY_TEXT;
}

export { STOP_EMPTY_TEXT, stopText };
