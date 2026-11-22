// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł: połączenie pętli agenta z sesją Operatora Code CLI.
// Odpowiedzialność: moduł łączy pętlę agenta z sesją Operatora, przekazując sygnały tur oraz wiadomości
// Operatora, udostępniając model sesji i obsługując wydawanie pozycji kolejki wiadomości.
// Zależności: moduł korzysta z typów sesji i sygnałów Operatora, typu MessageParam modułu sdk, typu
// Native narzędzi natywnych oraz typów modułów deliveries, signals i turns.

import type { OperatorSession } from "../operator/session.ts";
import type { LoopPort, MessageOrigin, ModelPort, SideEffects } from "../operator/signals.ts";
import type { MessageParam } from "../sdk/types.ts";
import type { Native } from "../tools/native/index.ts";
import { NOTIFICATION_OPEN } from "./deliveries.ts";
import type { LoopSignals } from "./signals.ts";
import type { TurnDriver } from "./turns.ts";

/** Kontekst sesji przekazywany asystentom nadzorującym przez port pętli. */
type MainContext = Awaited<ReturnType<LoopPort["context"]>>;
/** Pojedynczy komunikat rozmowy w kształcie oczekiwanym przez asystentów nadzorujących. */
type MainMessage = MainContext["conversation"][number];

/** Zależności połączenia pętli agenta z sesją Operatora oraz dostępu do narzędzi natywnych i modelu. */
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
  /** Wydanie pozycji kolejki wiadomości Operatora poza końcem tury, w ramach ostatniej tury zakończonej raportem. */
  release(): Promise<unknown>;
}

const ACTIVE = new Set(["queued", "running"]);

/** Rozkłada wiadomość użytkownika z historii na komunikaty w kształcie oczekiwanym przez asystentów. */
function userMessages(entry: MessageParam): MainMessage[] {
  if (typeof entry.content === "string") return [{ role: entry.content.startsWith(NOTIFICATION_OPEN) ? "system" : "operator", text: entry.content }];
  const messages: MainMessage[] = [];
  for (const block of entry.content) {
    if (block.type === "tool_result") messages.push({ role: "tool", text: typeof block.content === "string" ? block.content : JSON.stringify(block.content) });
    else if (block.type === "text") messages.push({ role: block.text.startsWith("<") ? "system" : "operator", text: block.text });
  }
  return messages;
}

/**
 * Przekształca historię rozmowy w ciąg komunikatów w kształcie oczekiwanym przez asystentów
 * nadzorujących; po kompakcji rozmowa rozpoczyna się od streszczenia.
 */
function mainConversation(history: readonly MessageParam[]): MainMessage[] {
  return history.flatMap((entry): MainMessage[] => {
    if (entry.role === "user") return userMessages(entry);
    if (typeof entry.content === "string") return [{ role: "agent", text: entry.content }];
    const text = entry.content.map((block) => (block.type === "text" ? block.text : "")).filter((part) => part !== "");
    return text.length === 0 ? [] : [{ role: "agent", text: text.join("\n") }];
  });
}

/** Tworzy port pętli dla sesji Operatora: przekazywanie wiadomości, zatrzymanie tury i kontekst sesji. */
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

/**
 * Łączy sesję Operatora z pętlą agenta, podpina nasłuch sygnałów oraz reakcję na zmianę kolejki i
 * zwraca funkcję rozłączenia sygnałów oraz kolejki.
 *
 * @param options Zależności połączenia obejmujące sesję, sygnały, sterownik tur, model i narzędzia.
 * @returns Funkcja kończąca nasłuch sygnałów oraz reakcję na zmianę kolejki.
 */
function connectOperator(options: OperatorLinkOptions): () => void {
  options.session.connect({ loop: loopPort(options), model: options.model, native: options.native, sideEffects: options.sideEffects });
  const stopSignals = options.session.listen(options.signals);
  // Pozycja dodana do kolejki po zakończonej turze jest wydawana od razu, bo następny koniec tury nie nadejdzie sam.
  const stopQueue = options.session.onQueueChange((idle) => {
    if (idle) void options.release().catch(() => undefined);
  });
  return () => {
    stopSignals();
    stopQueue();
  };
}

export { connectOperator, loopPort, mainConversation };
export type { OperatorLinkOptions };

// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe produktu Danaco Code udostępniane na warunkach licencji własnościowej;
// redystrybucja oraz modyfikacja bez pisemnej zgody podmiotu uprawnionego są zabronione.
// Wsparcie: support@danaco-group.pl.
// Koniec pliku.
