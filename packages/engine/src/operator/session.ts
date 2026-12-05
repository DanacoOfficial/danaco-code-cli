// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/operator/session.ts
// Responsibility:   Moduł session.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0
// License:          see the LICENSE file or https://www.danaco-group.pl

/**
 * Moduł: operator/session — sesja Operatora.
 *
 * Odpowiedzialność: moduł prowadzi funkcje Operatora jednej sesji: sygnały pętli dla asystentów
 * bocznych i głosu, wywołania narzędzi z rolą Operatora oraz zdarzenia dla okien klienta. Moduł
 * przechowuje sesje według katalogu sesji.
 *
 * Zależności: moduł korzysta z pętli agenta Code CLI, z narzędzi natywnych, portów mediów i rejestru
 * załączników sesji oraz z modułu `signals` sektora Operatora.
 *
 * Autor: Danaco Official — Danaco Agent.
 * Wersja: 1.1.0.
 * Licencja: oprogramowanie własnościowe Danaco; wszelkie prawa zastrzeżone.
 */

import type { ToolCall } from "../engine/loop.ts";
import type { DeliveryEvent, Receipt } from "../tools/native/core/index.ts";
import type { Native } from "../tools/native/index.ts";
import type { InputFrame, VoiceAgentPort, VoiceClientPort, VoiceEvent } from "../tools/native/media/ports.ts";
import { UploadRegistry } from "../tools/native/session/attach/contract.ts";
import type { AttachEvent, AttachWindow } from "../tools/native/session/attach/contract.ts";
import { ASSISTANT_IDS, SERVICES as ASSIST_SERVICES } from "../tools/native/sub-assist/index.ts";
import type { AssistantId, MainContextProvider, MainControl, WindowEvent, WindowSink } from "../tools/native/sub-assist/index.ts";
import { assistantModel, sessionModel } from "./models.ts";
import { MainStream, requireAttested } from "./signals.ts";
import type { LoopPort, LoopSignal, ModelPort, OperatorAttestation, SideEffects, SignalSource } from "./signals.ts";

/** Zdarzenie dla klienta; pole `channel` wskazuje okno albo panel. */
type OperatorEvent =
  | { channel: "assistant"; event: WindowEvent }
  | { channel: "attach"; event: AttachEvent }
  | { channel: "voice"; event: VoiceEvent };

/**
 * To odbiorca zdarzeń sesji Operatora przeznaczonych dla okien klienta.
 */
type OperatorListener = (event: OperatorEvent) => void;

/**
 * To połączenia sesji Operatora z pozostałymi częściami hosta: pętlą agenta, portem modelu, narzędziami
 * natywnymi sesji, klientem głosu oraz wyznaczaniem skutków ubocznych narzędzi.
 */
interface Connections {
  loop?: LoopPort;
  model?: ModelPort;
  /** Narzędzia natywne sesji; funkcja tworzy je przy pierwszym użyciu. */
  native?: () => Native | undefined;
  /** To klient okienkowy przyjmujący strumień głosu. */
  voiceClient?: boolean;
  /** Skutki uboczne narzędzia z rejestru Code CLI; brak oznacza zdarzenie zmieniające. */
  sideEffects?(tool: string): SideEffects | undefined;
}

interface SessionOptions {
  dir: string;
}

type SignalOf<T extends LoopSignal["type"]> = Extract<LoopSignal, { type: T }>;

const QUEUE_TOOL = "PromptQuery";
const ATTACH_TOOL = "SessionAttach";
const ATTACH_COMMAND = "add";
/** Narzędzia wywoływane poleceniem Operatora; asystenci boczni mają własną drogę przez bramkę okien. */
const OPERATOR_TOOLS: readonly string[] = [QUEUE_TOOL, ATTACH_TOOL, "SessionRewind", "SessionCheckpoint", "SessionWorkspace", "MediaVoice", "AgentDebug"];
const ACTIVE: readonly string[] = ["queued", "running"];
const PATH_FIELDS: readonly string[] = ["file_path", "path", "notebook_path"];
const REJECTED: Omit<Receipt, "tool" | "command" | "text"> = { accepted: false, id: null, state: "rejected" };

/** To ścieżki z wejścia narzędzia: podstawa reguł zakresu zapisu asystentów nadzorujących. */
function pathsOf(input: Record<string, unknown>): string[] {
  const single = PATH_FIELDS.flatMap((field) => (typeof input[field] === "string" ? [input[field]] : []));
  const listed = Array.isArray(input["paths"]) ? input["paths"].filter((item): item is string => typeof item === "string") : [];
  return [...single, ...listed];
}

function rejected(tool: string, text: string): Receipt {
  return { ...REJECTED, tool, command: null, text, error: { code: "service_missing", message: text, hint: "" } };
}

/**
 * To sesja Operatora jednego katalogu sesji. Klasa prowadzi strumień zdarzeń sesji głównej, rejestr
 * przesłanych plików, odbiorców zdarzeń, wejścia głosu oraz wywołania narzędzi z rolą Operatora.
 */
class OperatorSession {
  readonly dir: string;
  readonly stream: MainStream;
  readonly uploads = new UploadRegistry();
  readonly #listeners = new Set<OperatorListener>();
  readonly #queueListeners = new Set<(idle: boolean) => void>();
  readonly #voiceInputs = new Map<string, Set<(frame: InputFrame) => void>>();
  readonly #replyWaiters = new Set<(text: string) => void>();
  readonly #attachments = new Set<string>();
  #connections: Connections = {};
  #closed = false;
  #lastReply: string | null = null;
  /** Tura zakończona raportem, po której nie zaczęła się następna. */
  #idle = false;

  constructor(options: SessionOptions) {
    this.dir = options.dir;
    this.stream = new MainStream();
  }

  connect(connections: Connections): void {
    if (this.#closed) return;
    this.#connections = { ...this.#connections, ...connections };
  }

  /** Odłącza pętlę, model i narzędzia natywne: ocena, interwencja ani doręczenie po zamknięciu nie otwiera sesji narzędzi ponownie. */
  close(): void {
    this.#closed = true;
    this.#connections = {};
  }

  subscribe(listener: OperatorListener): () => void {
    this.#listeners.add(listener);
    return () => void this.#listeners.delete(listener);
  }

  #publish(event: OperatorEvent): void {
    for (const listener of [...this.#listeners]) listener(event);
  }

  #native(): Native | undefined {
    return this.#connections.native?.();
  }

  #facts(call: ToolCall): { side_effects?: SideEffects; paths?: string[] } {
    const effects = this.#connections.sideEffects?.(call.name);
    const paths = pathsOf(call.input);
    return { ...(effects === undefined ? {} : { side_effects: effects }), ...(paths.length === 0 ? {} : { paths }) };
  }

  #toolCall(signal: SignalOf<"tool_call">): void {
    const { id, name, input } = signal.call;
    const command = typeof input["action"] === "string" ? { command: input["action"] } : {};
    this.stream.emit(signal, "tool_call", { tool: name, call_id: id, input, ...command, ...this.#facts(signal.call) });
  }

  #toolResult(signal: SignalOf<"tool_result">): void {
    this.stream.emit(signal, "tool_result", { tool: signal.call.name, call_id: signal.call.id, text: signal.outcome.content, is_error: signal.outcome.isError, ...this.#facts(signal.call) });
  }

  #turnEnd(signal: SignalOf<"turn_end">): void {
    this.stream.emit(signal, "turn_end", { text: signal.report });
    if (signal.end !== "completed") return;
    this.#idle = true;
    this.#lastReply = signal.report;
    for (const waiter of [...this.#replyWaiters]) waiter(signal.report);
  }

  /** To sygnał pętli agenta głównego: zdarzenie strumienia asystentów i odpowiedź dla rozmowy głosowej. */
  accept(signal: LoopSignal): void {
    if (signal.type === "turn_start") {
      this.#idle = false;
      this.stream.emit(signal, "turn_start");
    } else if (signal.type === "operator_message") this.stream.emit(signal, "operator_message", { text: signal.text });
    else if (signal.type === "tool_call") this.#toolCall(signal);
    else if (signal.type === "tool_result") this.#toolResult(signal);
    else if (signal.type === "agent_text") this.stream.emit(signal, "agent_text", { text: signal.text });
    else if (signal.type === "delivery") this.stream.emit(signal, "tool_result", { text: signal.text });
    else this.#turnEnd(signal);
  }

  /** Podłącza źródło sygnałów pętli; zwraca funkcję kończącą odbiór. */
  listen(source: SignalSource): () => void {
    return source.onAny((signal) => this.accept(signal));
  }

  /** Zmiana kolejki promptów poleceniem Operatora; `idle` oznacza brak trwającej tury. */
  onQueueChange(listener: (idle: boolean) => void): () => void {
    this.#queueListeners.add(listener);
    return () => void this.#queueListeners.delete(listener);
  }

  /** Zatrzymuje zadania w tle agenta głównego; zadania Operatora i okien asystentów pozostają. */
  #stopBackground(reason: string): void {
    const native = this.#native();
    if (native === undefined) return;
    for (const work of native.executor.works()) {
      if (ACTIVE.includes(work.state) && work.role !== "operator" && !native.assistants.owns(work.id)) native.executor.stop(work.id, reason);
    }
  }

  #control(): MainControl {
    const loop = (): LoopPort => {
      const port = this.#connections.loop;
      if (port === undefined) throw new Error("Pętla agenta głównego nie jest podłączona.");
      return port;
    };
    return {
      message: (text, meta) => loop().message(text, { source: "assistant", label: meta.window }),
      stopTurn: (reason) => loop().stopTurn(reason),
      stopBackground: (reason) => this.#stopBackground(reason),
    };
  }

  #voiceAgent(loop: LoopPort): VoiceAgentPort {
    return {
      message: async (text) => void (await loop.message(text, { source: "voice" })),
      reply: (signal) =>
        new Promise<string>((resolve, reject) => {
          const settle = (text: string): void => {
            this.#replyWaiters.delete(settle);
            resolve(text);
          };
          this.#replyWaiters.add(settle);
          signal.addEventListener(
            "abort",
            () => {
              this.#replyWaiters.delete(settle);
              reject(new Error("Oczekiwanie na odpowiedź agenta przerwano."));
            },
            { once: true },
          );
        }),
      lastReply: () => this.#lastReply,
    };
  }

  #voiceClient(): VoiceClientPort {
    return {
      subscribe: (stream, receive) => {
        const receivers = this.#voiceInputs.get(stream) ?? new Set();
        receivers.add(receive);
        this.#voiceInputs.set(stream, receivers);
        return () => void receivers.delete(receive);
      },
      emit: (event) => this.#publish({ channel: "voice", event }),
    };
  }

  /** To ramka dźwięku albo sterowania ze strumienia klienta okienkowego. */
  voiceFrame(stream: string, frame: InputFrame): boolean {
    const receivers = this.#voiceInputs.get(stream);
    if (receivers === undefined || receivers.size === 0) return false;
    for (const receive of [...receivers]) receive(frame);
    return true;
  }

  /** Interfejsy dla `options.services`; połączenia zależne od pętli i modelu wchodzą dopiero po ich podłączeniu. */
  services(): Record<string, unknown> {
    const { loop, model, voiceClient } = this.#connections;
    const window: WindowSink = { push: (event) => this.#publish({ channel: "assistant", event }) };
    const attachWindow: AttachWindow = { publish: (event) => this.#publish({ channel: "attach", event }) };
    const services: Record<string, unknown> = { [ASSIST_SERVICES.window]: window, attach_source: this.uploads, attach_window: attachWindow };
    if (model !== undefined) {
      services[ASSIST_SERVICES.model] = assistantModel(() => this.#connections.model);
      services["media_model"] = sessionModel(() => this.#connections.model);
    }
    if (loop !== undefined) {
      const context: MainContextProvider = { snapshot: () => loop.context() };
      services[ASSIST_SERVICES.mainStream] = this.stream;
      services[ASSIST_SERVICES.mainControl] = this.#control();
      services[ASSIST_SERVICES.mainContext] = context;
      services["media_voice_agent"] = this.#voiceAgent(loop);
    }
    if (voiceClient === true) services["media_voice_client"] = this.#voiceClient();
    return services;
  }

  /** Polecenie Operatora: wywołanie narzędzia z rolą Operatora rdzenia; wymaga atestacji kanału. */
  call(attestation: OperatorAttestation, tool: string, input: Record<string, unknown>): Receipt {
    requireAttested(attestation);
    if (!OPERATOR_TOOLS.includes(tool)) return rejected(tool, "Narzędzie " + tool + " nie jest poleceniem Operatora.");
    const native = this.#native();
    if (native === undefined) return rejected(tool, "Narzędzia natywne sesji nie są podłączone.");
    const receipt = native.operator(tool, input);
    if (receipt.accepted && receipt.id !== null && tool === ATTACH_TOOL && input["action"] === ATTACH_COMMAND) this.#attachments.add(receipt.id);
    return receipt;
  }

  /** Akcja okna bocznego asystenta; zdarzenia zadania należą do okna. */
  assistant(attestation: OperatorAttestation, window: AssistantId, input: Record<string, unknown>): Receipt {
    requireAttested(attestation);
    const native = this.#native();
    if (native === undefined) return rejected(window, "Narzędzia natywne sesji nie są podłączone.");
    if (!ASSISTANT_IDS.includes(window)) return rejected(String(window), "Nieznane okno asystenta.");
    return native.assistants.submit((tool, call) => native.operator(tool, call), input, window);
  }

  /** Zdarzenie zadania Operatora z kanału doręczeń: załącznik trafia do agenta, zmiana kolejki do odbiorców. */
  operatorEvent(event: DeliveryEvent): void {
    if (event.type !== "result") return;
    if (this.#attachments.delete(event.id) && !event.isError) {
      this.#native()?.executor.operatorMessage({ id: event.id, text: event.text, tool: ATTACH_TOOL, command: ATTACH_COMMAND, messagePath: event.resultPath, data: { kind: "operator_attachment", origin: "operator" } });
    }
    if (event.tool === QUEUE_TOOL && !event.isError) for (const listener of [...this.#queueListeners]) listener(this.#idle);
  }
}

/** To sesje Operatora według katalogu sesji. */
class OperatorSessions {
  readonly #sessions = new Map<string, OperatorSession>();

  for(dir: string): OperatorSession {
    const existing = this.#sessions.get(dir);
    if (existing !== undefined) return existing;
    const created = new OperatorSession({ dir });
    this.#sessions.set(dir, created);
    return created;
  }

  get(dir: string): OperatorSession | undefined {
    return this.#sessions.get(dir);
  }

  close(dir: string): void {
    this.#sessions.get(dir)?.close();
    this.#sessions.delete(dir);
  }
}

/**
 * To wspólny zbiór sesji Operatora procesu, indeksowany katalogiem sesji.
 */
const operatorSessions = new OperatorSessions();

export { OPERATOR_TOOLS, OperatorSession, OperatorSessions, operatorSessions };
export type { Connections, OperatorEvent, OperatorListener };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
