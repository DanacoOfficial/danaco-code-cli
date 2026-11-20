// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Połączenie pętli agenta z sesją Operatora: sygnały tur, wiadomości Operatora, model sesji i kolejka wiadomości.

import type { OperatorSession } from "../operator/session.ts";
import type { LoopPort, MessageOrigin, ModelPort, SideEffects } from "../operator/signals.ts";
import type { MessageParam } from "../sdk/types.ts";
import type { Native } from "../tools/native/index.ts";
import { NOTIFICATION_OPEN } from "./deliveries.ts";
import type { LoopSignals } from "./signals.ts";
import type { TurnDriver } from "./turns.ts";

type MainContext = Awaited<ReturnType<LoopPort["context"]>>;
type MainMessage = MainContext["conversation"][number];

interface OperatorLinkOptions {
  session: OperatorSession;
  signals: LoopSignals;
  driver: TurnDriver;
  history: MessageParam[];
  cwd: string;
  instructions: string;
  model: ModelPort;
  native(): Native;
  sideEffects(tool: string): SideEffects | undefined;
  /** Wydanie pozycji kolejki wiadomości Operatora poza końcem tury. */
  release(turnId: string): Promise<unknown>;
  now(): number;
}

const ACTIVE = new Set(["queued", "running"]);

function userMessages(entry: MessageParam): MainMessage[] {
  if (typeof entry.content === "string") return [{ role: entry.content.startsWith(NOTIFICATION_OPEN) ? "system" : "operator", text: entry.content }];
  const messages: MainMessage[] = [];
  for (const block of entry.content) {
    if (block.type === "tool_result") messages.push({ role: "tool", text: typeof block.content === "string" ? block.content : JSON.stringify(block.content) });
    else if (block.type === "text") messages.push({ role: block.text.startsWith("<") ? "system" : "operator", text: block.text });
  }
  return messages;
}

/** Rozmowa w kształcie dla asystentów nadzorujących: po kompakcji zaczyna się od streszczenia. */
function mainConversation(history: readonly MessageParam[]): MainMessage[] {
  return history.flatMap((entry): MainMessage[] => {
    if (entry.role === "user") return userMessages(entry);
    if (typeof entry.content === "string") return [{ role: "agent", text: entry.content }];
    const text = entry.content.map((block) => (block.type === "text" ? block.text : "")).filter((part) => part !== "");
    return text.length === 0 ? [] : [{ role: "agent", text: text.join("\n") }];
  });
}

function loopPort(options: OperatorLinkOptions): LoopPort {
  let sent = 0;
  return {
    /** W turze przy najbliższym kroku, między turami zaczyna turę; wiadomość koordynatora nigdy nie jest wiadomością Operatora. */
    message(text: string, origin: MessageOrigin) {
      const id = origin.source + "-" + String(++sent);
      const message = { id, text, data: { origin: origin.source, ...(origin.label === undefined ? {} : { label: origin.label }) } };
      const executor = options.native().executor;
      if (origin.source === "assistant") executor.assistantMessage({ ...message, actor: origin.label ?? origin.source });
      else executor.operatorMessage(message);
    },
    stopTurn: (reason) => options.driver.interrupt(reason),
    context: () => ({
      conversation: mainConversation(options.history),
      cwd: options.cwd,
      tasks: options
        .native()
        .executor.works()
        .filter((work) => ACTIVE.has(work.state) && work.role !== "operator")
        .map((work) => ({ id: work.id, subject: work.command === null ? work.tool : work.tool + " " + work.command, state: work.state })),
      instructions: options.instructions,
    }),
  };
}

/** Zwraca funkcję rozłączenia sygnałów i kolejki. */
function connectOperator(options: OperatorLinkOptions): () => void {
  let released = 0;
  options.session.connect({ loop: loopPort(options), model: options.model, native: options.native, sideEffects: options.sideEffects });
  const stopSignals = options.session.listen(options.signals);
  // Pozycja dodana do kolejki po zakończonej turze jest wydawana od razu, bo następny koniec tury nie nadejdzie sam.
  const stopQueue = options.session.onQueueChange((idle) => {
    if (idle) void options.release("idle-" + String(options.now()) + "-" + String(++released)).catch(() => undefined);
  });
  return () => {
    stopSignals();
    stopQueue();
  };
}

export { connectOperator, loopPort, mainConversation };
export type { OperatorLinkOptions };
