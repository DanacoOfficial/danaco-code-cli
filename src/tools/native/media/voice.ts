// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: voice (sektor narzędzi natywnych mediów Danaco Code).
// Odpowiedzialność: moduł definiuje narzędzie głosowe wraz z poleceniami dyktowania, odczytu
//   tekstu, rozmowy głosowej z agentem oraz obsługi stanu sesji; łączy strumień klienta, model
//   mowy i syntezy oraz kanał rozmowy z agentem, prowadząc sesję głosową do stanu końcowego.
// Zależności: komponent definicji narzędzia i klasa błędu z sektora rdzenia, moduły `common`,
//   `read-media`, `voice-flow`, `voice-store`, `settings`, porty głosowe oraz definicje backendów.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { ToolError, defineCommandTool, errorText, hasOperatorRole } from "../core/index.ts";
import type { JsonSchemaProperty, ToolContext, ToolResult } from "../core/index.ts";
import type { MediaBackends } from "./backends/types.ts";
import { backendsOf, decimal, inputFile, optionalService, settingsOf } from "./common.ts";
import type { VoiceAgentPort, VoiceClientPort } from "./ports.ts";
import { transcribeFile } from "./read-media.ts";
import { SERVICES } from "./settings.ts";
import type { MediaSettings } from "./settings.ts";
import { listenStream, replyTurn, speak, talkStream } from "./voice-flow.ts";
import type { SpeakOptions } from "./voice-flow.ts";
import { VoiceLink, isActive, loadVoiceState, saveVoiceState } from "./voice-store.ts";
import type { VoiceKind, VoiceSession } from "./voice-store.ts";

/** Wspólna definicja parametru ścieżki pliku dźwiękowego z wypowiedzią. */
const FILE: JsonSchemaProperty = { type: "string", minLength: 1, description: "Ścieżka pliku dźwiękowego z wypowiedzią. Domyślnie brak (wtedy wymagany jest stream)." };
/** Wspólna definicja parametru identyfikatora strumienia dźwięku z mikrofonu klienta. */
const STREAM: JsonSchemaProperty = { type: "string", pattern: "^[A-Za-z0-9_.-]{1,64}$", description: "Identyfikator strumienia dźwięku z mikrofonu klienta. Domyślnie brak (wtedy wymagany jest file_path)." };
/** Wspólna definicja parametru identyfikatora głosu syntezy. */
const VOICE: JsonSchemaProperty = { type: "string", pattern: "^[a-z0-9_]{1,32}$", description: "Identyfikator głosu z polecenia voices. Domyślnie głos ustawiony przez Operatora (gosia)." };
/** Wspólna definicja parametru tempa mowy. */
const RATE: JsonSchemaProperty = { type: "number", minimum: 0.5, maximum: 2, description: "Tempo mowy; 1 to tempo naturalne głosu. Domyślnie 1." };
/** Wskazówka dołączana do błędów odwołujących się do stanu sesji głosowych. */
const SESSION_HINT = "Stan sesji głosowych podaje polecenie status.";

/**
 * Komplet zależności sesji głosowej. Pola zawierają konfigurację, zestaw backendów przetwarzania,
 * port klienta oraz port agenta; port klienta i port agenta przyjmują wartość `null`, gdy nie
 * zostały podłączone.
 */
interface Parts {
  settings: MediaSettings;
  backends: MediaBackends;
  client: VoiceClientPort | null;
  agent: VoiceAgentPort | null;
}

/**
 * Zbiera komplet zależności sesji głosowej z kontekstu narzędzia.
 *
 * @param context Kontekst narzędzia udostępniający środowisko oraz rejestr interfejsów.
 * @returns Komplet zależności sesji głosowej.
 */
function parts(context: ToolContext): Parts {
  const settings = settingsOf(context);
  return { settings, backends: backendsOf(context, settings), client: optionalService<VoiceClientPort>(context, SERVICES.client), agent: optionalService<VoiceAgentPort>(context, SERVICES.agent) };
}

/**
 * Buduje opcje odczytu tekstu na podstawie parametrów wejściowych oraz konfiguracji.
 *
 * @param input Parametry wejściowe polecenia.
 * @param settings Konfiguracja narzędzi mediów.
 * @returns Opcje odczytu: głos, tempo oraz znacznik wysyłania dźwięku klientowi.
 */
function speakOptions(input: Record<string, unknown>, settings: MediaSettings): SpeakOptions {
  return { voice: typeof input["voice"] === "string" ? input["voice"] : settings.voice, rate: typeof input["rate"] === "number" ? input["rate"] : 1, playback: input["playback"] !== false };
}

/**
 * Prowadzi sesję głosową do stanu końcowego: tworzy łącze sesji, wykonuje jej przebieg oraz ustala
 * stan końcowy; błąd jest przekazywany klientowi zdarzeniem oraz kończy sesję stanem niepowodzenia.
 *
 * @param context Kontekst narzędzia udostępniający sygnał przerwania oraz obszar roboczy sesji.
 * @param kind Rodzaj sesji głosowej.
 * @param voice Identyfikator głosu stosowanego w sesji.
 * @param client Port klienta sesji głosowej albo wartość `null`.
 * @param body Przebieg sesji operujący na łączu sesji.
 * @returns Wynik przebiegu sesji.
 * @throws Błąd przebiegu sesji, po uprzednim przekazaniu go klientowi oraz utrwaleniu stanu niepowodzenia.
 */
async function inSession(context: ToolContext, kind: VoiceKind, voice: string, client: VoiceClientPort | null, body: (link: VoiceLink) => Promise<ToolResult>): Promise<ToolResult> {
  const link = new VoiceLink(context, kind, voice, client);
  try {
    const result = await body(link);
    link.state(context.signal.aborted ? "stopped" : "finished");
    return result;
  } catch (error) {
    const code = error instanceof ToolError ? error.code : "internal";
    link.emit({ type: "error", session: link.session.id, code, message: errorText(error) });
    link.fail(code);
    throw error;
  }
}

/**
 * Ustala tekst do odczytu: wskazany w wywołaniu albo ostatnią odpowiedź agenta.
 *
 * @param input Parametry wejściowe polecenia.
 * @param agent Port agenta albo wartość `null`, gdy kanał agenta nie jest podłączony.
 * @param settings Konfiguracja narzędzi mediów, w tym limit długości tekstu.
 * @returns Tekst do odczytu.
 * @throws ToolError, gdy źródło odpowiedzi agenta nie jest podłączone, tekst jest pusty albo
 *   przekracza dopuszczalną długość.
 */
function speakText(input: Record<string, unknown>, agent: VoiceAgentPort | null, settings: MediaSettings): string {
  const given = typeof input["text"] === "string" ? input["text"] : "";
  const fromReply = input["source"] === "last_reply" || (input["source"] === undefined && given === "");
  if (fromReply && agent === null) throw new ToolError("service_missing", "Źródło odpowiedzi agenta nie jest podłączone.", "Tekst do odczytu można podać w parametrze text.");
  const text = fromReply ? (agent?.lastReply() ?? "") : given;
  if (text.trim() === "") throw new ToolError("empty_text", fromReply ? "Agent nie udzielił jeszcze odpowiedzi do odczytu." : "Parametr text jest pusty.");
  if (text.length > settings.voiceMaxChars) throw new ToolError("too_long", "Tekst ma " + text.length + " znaków; limit odczytu to " + settings.voiceMaxChars + ".", "Limit ustawia Operator zmienną DANACO_TOOLS_MEDIA_VOICE_MAX_CHARS.");
  return text;
}

/**
 * Wykonuje polecenie odczytu tekstu: ustala tekst i opcje, przeprowadza syntezę w ramach sesji
 * oraz składa wynik wraz z plikiem nagrania.
 *
 * @param input Parametry wejściowe polecenia.
 * @param context Kontekst narzędzia.
 * @returns Wynik polecenia odczytu wraz z podsumowaniem oraz ścieżką nagrania.
 */
async function runSpeak(input: Record<string, unknown>, context: ToolContext): Promise<ToolResult> {
  const { settings, backends, client, agent } = parts(context);
  const text = speakText(input, agent, settings);
  const options = speakOptions(input, settings);
  const listener = hasOperatorRole(context) ? client : null;
  return inSession(context, "speak", options.voice, listener, async (link) => {
    link.state("speaking");
    const spoken = await speak(context, link, backends, text, options);
    const sent = options.playback && listener !== null;
    const summary = "Odczyt: " + decimal(spoken.seconds) + " s, zdania: " + spoken.sentences + ", głos: " + options.voice + ", tempo: " + decimal(options.rate, 2) + (spoken.interrupted ? ", przerwano" : "") + (sent ? ", strumień wysłany do klienta" : "");
    return { text: summary + "\n" + spoken.path, data: { session: link.session.id, path: spoken.path, seconds: spoken.seconds, interrupted: spoken.interrupted, streamed: sent } };
  });
}

/**
 * Przekazuje treść dyktowania zgodnie z jej przeznaczeniem: do pola czatu po stronie klienta albo
 * jako wiadomość Operatora do agenta.
 *
 * @param text Rozpoznana treść dyktowania.
 * @param target Przeznaczenie treści: pole czatu albo wiadomość do agenta.
 * @param agent Port agenta albo wartość `null`, gdy kanał agenta nie jest podłączony.
 * @param connected Znacznik podłączenia klienta.
 * @returns Opis sposóbu przekazania treści.
 */
async function deliverDictation(text: string, target: "input" | "send", agent: VoiceAgentPort | null, connected: boolean): Promise<string> {
  if (text === "") return "brak rozpoznanej mowy";
  if (target === "input") return connected ? "wstawiono do pola czatu" : "treść do wstawienia w pole czatu";
  if (agent === null) return "kanał rozmowy z agentem nie jest podłączony, treść nie została wysłana";
  await agent.message(text);
  return "wysłano do agenta";
}

/**
 * Wykonuje polecenie dyktowania: rozpoznaje wypowiedź ze strumienia klienta albo z pliku, a następnie
 * przekazuje rozpoznaną treść zgodnie z jej przeznaczeniem.
 *
 * @param input Parametry wejściowe polecenia.
 * @param context Kontekst narzędzia.
 * @returns Wynik polecenia dyktowania wraz z rozpoznaną treścią.
 * @throws ToolError, gdy brakuje źródła wypowiedzi albo strumień wymaga niepodłączonego klienta.
 */
async function runListen(input: Record<string, unknown>, context: ToolContext): Promise<ToolResult> {
  const { settings, backends, client, agent } = parts(context);
  const target = input["target"] === "send" ? "send" : "input";
  const stream = typeof input["stream"] === "string" ? input["stream"] : "";
  if (input["file_path"] === undefined && stream === "") throw new ToolError("invalid_argument", "Polecenie listen wymaga parametru file_path albo stream.");
  if (input["file_path"] === undefined && client === null) throw new ToolError("service_missing", "Strumień dźwięku wymaga podłączonego klienta z mikrofonem.", "Bez klienta wypowiedź podaje się plikiem w parametrze file_path.");
  return inSession(context, "listen", "", client, async (link) => {
    let text = "";
    let seconds = 0;
    if (input["file_path"] !== undefined) {
      link.state("recognizing");
      const transcript = await transcribeFile(context, backends, inputFile(context, input["file_path"], settings), { startS: 0, endS: 0 }, settings);
      Object.assign(link.session, { turns: 1 });
      text = transcript.text;
      seconds = transcript.durationS;
      if (text !== "") link.emit({ type: "transcript", session: link.session.id, final: true, text, target });
    } else if (client !== null) ({ text, seconds } = await listenStream(context, link, backends, client, stream, settings, target));
    const delivered = await deliverDictation(text, target, agent, client !== null);
    return { text: "Dyktowanie: " + decimal(seconds) + " s, słowa: " + (text === "" ? 0 : text.split(/\s+/).length) + ", " + delivered + "\n" + text, data: { session: link.session.id, text, target, seconds } };
  });
}

/**
 * Wykonuje polecenie rozmowy głosowej: przekazuje wypowiedź agentowi i odczytuje jego odpowiedź,
 * obsługując zarówno pojedynczą turę z pliku, jak i ciągłą rozmowę ze strumienia.
 *
 * @param input Parametry wejściowe polecenia.
 * @param context Kontekst narzędzia.
 * @returns Wynik polecenia rozmowy wraz z liczbą tur oraz przyczyną zakończenia.
 * @throws ToolError, gdy kanał agenta nie jest podłączony albo brakuje źródła wypowiedzi.
 */
async function runTalk(input: Record<string, unknown>, context: ToolContext): Promise<ToolResult> {
  const { settings, backends, client, agent } = parts(context);
  const stream = typeof input["stream"] === "string" ? input["stream"] : "";
  const options = speakOptions(input, settings);
  if (agent === null) throw new ToolError("service_missing", "Rozmowa głosowa wymaga podłączonego kanału rozmowy z agentem.", "Integrator podłącza interfejs " + SERVICES.agent + ".");
  if (input["file_path"] === undefined && (stream === "" || client === null)) throw new ToolError("invalid_argument", "Polecenie talk wymaga parametru file_path albo parametru stream i podłączonego klienta z mikrofonem.");
  return inSession(context, "talk", options.voice, client, async (link) => {
    if (input["file_path"] !== undefined) {
      link.state("recognizing");
      const heard = await transcribeFile(context, backends, inputFile(context, input["file_path"], settings), { startS: 0, endS: 0 }, settings);
      if (heard.text === "") return { text: "Rozmowa: brak rozpoznanej mowy w pliku.", data: { session: link.session.id, turns: 0 } };
      link.emit({ type: "transcript", session: link.session.id, final: true, text: heard.text, target: "talk" });
      const turn = await replyTurn(context, link, backends, agent, heard.text, options);
      return { text: "Rozmowa: tury: 1, odczyt: " + turn.spoken.path + "\nOperator: " + heard.text + "\nAgent: " + turn.reply, data: { session: link.session.id, turns: 1, heard: heard.text, reply: turn.reply, path: turn.spoken.path } };
    }
    context.timer({ thresholdMs: 600_000, intervalMs: 600_000 });
    const silenceMs = typeof input["silence_ms"] === "number" ? input["silence_ms"] : settings.talkSilenceMs;
    const outcome = await talkStream(context, link, backends, client as VoiceClientPort, agent, settings, { ...options, stream, silenceMs });
    const ends: Record<string, string> = { end: "koniec strumienia", timeout: "bezczynność", stopped: "zatrzymanie", silence: "cisza", limit: "limit długości wypowiedzi" };
    return { text: "Rozmowa: tury: " + outcome.turns + ", koniec: " + (ends[outcome.end] ?? outcome.end) + (outcome.lastPath !== "" ? ", ostatni odczyt: " + outcome.lastPath : "") + (outcome.lastReply !== "" ? "\nAgent: " + outcome.lastReply : ""), data: { session: link.session.id, ...outcome } };
  });
}

/**
 * Wykonuje polecenie zatrzymania sesji głosowych: kończy wskazaną albo wszystkie czynne sesje,
 * przerywa ich zadania oraz powiadamia klienta.
 *
 * @param input Parametry wejściowe polecenia, w tym opcjonalny identyfikator sesji.
 * @param context Kontekst narzędzia.
 * @returns Wynik polecenia wraz z listą zatrzymanych sesji.
 * @throws ToolError, gdy wskazana sesja nie istnieje.
 */
async function runStop(input: Record<string, unknown>, context: ToolContext): Promise<ToolResult> {
  const client = optionalService<VoiceClientPort>(context, SERVICES.client);
  const state = loadVoiceState(context);
  const wanted = typeof input["session_id"] === "string" ? input["session_id"] : "";
  if (wanted !== "" && !state.sessions.some((session) => session.id === wanted)) throw new ToolError("not_found", "Sesja głosowa " + wanted + " nie istnieje.", SESSION_HINT);
  const stopped = state.sessions.filter((session) => isActive(session) && (wanted === "" || session.id === wanted));
  for (const session of stopped) {
    session.state = "stopped";
    context.work.stop(session.work, "MediaVoice stop");
    client?.emit({ type: "interrupted", session: session.id, reason: "stop" });
    client?.emit({ type: "state", session: session.id, state: "stopped" });
  }
  saveVoiceState(context, state);
  context.audit({ event: "media_voice_stop", sessions: stopped.map((session) => session.id) });
  const text = stopped.length === 0 ? "Brak czynnej sesji głosowej." : "Zatrzymano: " + stopped.map((session) => session.id + " (" + session.kind + ")").join(", ");
  return { text, data: { stopped: stopped.map((session) => session.id) } };
}

/**
 * Składa jednowierszowy opis sesji głosowej na potrzeby polecenia stanu.
 *
 * @param session Opis sesji głosowej.
 * @returns Jednowierszowy opis sesji.
 */
function sessionLine(session: VoiceSession): string {
  return session.id + " " + session.kind + " " + session.state + (session.error === undefined ? "" : " (" + session.error + ")") + ", tury: " + session.turns + (session.voice !== "" ? ", głos: " + session.voice : "") + ", zadanie: " + session.work;
}

/**
 * Wykonuje polecenie stanu: zestawia liczbę sesji czynnych i zakończonych, podłączenie klienta
 * i agenta oraz dostępność funkcji rozpoznawania i syntezy.
 *
 * @param _input Parametry wejściowe polecenia; polecenie ich nie wykorzystuje.
 * @param context Kontekst narzędzia.
 * @returns Wynik polecenia stanu wraz z opisem sesji oraz dostępnością funkcji.
 */
async function runStatus(_input: Record<string, unknown>, context: ToolContext): Promise<ToolResult> {
  const { settings, backends, client, agent } = parts(context);
  const sessions = loadVoiceState(context).sessions;
  const active = sessions.filter(isActive);
  const features = await backends.describe();
  const lines = [
    "Sesje czynne: " + active.length + ", zakończone: " + (sessions.length - active.length) + ", klient: " + (client !== null ? "podłączony" : "brak") + ", kanał agenta: " + (agent !== null ? "podłączony" : "brak") + ", głos domyślny: " + settings.voice,
    ...active.map(sessionLine),
    ...features.map((feature) => feature.feature + ": " + (feature.available ? "dostępny (" + feature.library + ")" : feature.reason)),
    ...sessions.filter((session) => !isActive(session)).slice(-5).reverse().map(sessionLine),
  ];
  return { text: lines.join("\n"), data: { sessions, features } };
}

/**
 * Wykonuje polecenie wykazu głosów: zestawia dostępne głosy syntezy wraz z ich parametrami oraz
 * oznaczeniem głosu domyślnego.
 *
 * @param _input Parametry wejściowe polecenia; polecenie ich nie wykorzystuje.
 * @param context Kontekst narzędzia.
 * @returns Wynik polecenia wraz z wykazem głosów syntezy.
 */
async function runVoices(_input: Record<string, unknown>, context: ToolContext): Promise<ToolResult> {
  const { settings, backends } = parts(context);
  const voices = (await backends.voice()).voices();
  const text = voices.map((voice) => voice.id + ": " + voice.label + ", język " + voice.language + ", " + voice.sampleRate + " Hz" + (voice.id === settings.voice ? ", domyślny" : "")).join("\n");
  return { text: text === "" ? "Brak głosów w wykazie zasobów." : text, data: { voices, default: settings.voice } };
}

/**
 * Definicja narzędzia głosowego wraz z poleceniami dyktowania, odczytu tekstu, rozmowy głosowej
 * oraz obsługi stanu sesji; każde polecenie określa własne parametry, wymagania roli oraz
 * procedurę wykonania.
 */
const mediaVoice = defineCommandTool({
  name: "MediaVoice",
  title: "Głos: dyktowanie, odczyt i rozmowa",
  description:
    "Obsługuje głos w procesie Code CLI: dyktowanie (mowa na tekst wiadomości Operatora), odczyt tekstu albo ostatniej odpowiedzi agenta (tekst na mowę) i rozmowę głosową z agentem. Wynik przychodzi samoczynnie; nagrania i dziennik zdarzeń trafiają do katalogu sesji.",
  sideEffects: "write",
  defaultCommand: "status",
  commands: {
    listen: {
      description: "dyktowanie: rozpoznaje wypowiedź ze strumienia albo z pliku i przekazuje ją jako treść wiadomości Operatora",
      operator: true,
      pool: "voice",
      properties: {
        file_path: FILE,
        stream: STREAM,
        target: { type: "string", enum: ["input", "send"], description: "Przeznaczenie treści: input wstawia ją w pole czatu, send wysyła jako wiadomość Operatora. Domyślnie input." },
      },
      run: runListen,
    },
    speak: {
      description: "odczytuje głosem wskazany tekst albo ostatnią odpowiedź agenta; zapisuje nagranie i wysyła strumień klientowi Operatora",
      pool: "voice",
      properties: {
        text: { type: "string", minLength: 1, description: "Tekst do odczytu. Domyślnie brak (odczyt ostatniej odpowiedzi agenta)." },
        source: { type: "string", enum: ["text", "last_reply"], description: "Źródło treści: text albo last_reply (ostatnia odpowiedź agenta). Domyślnie text, a bez parametru text last_reply." },
        voice: VOICE,
        rate: RATE,
        playback: { type: "boolean", description: "Wysyła dźwięk klientowi do odtworzenia; wymaga roli Operatora. Domyślnie true." },
      },
      run: runSpeak,
    },
    talk: {
      description: "rozmowa głosowa: wypowiedź Operatora trafia do agenta, a odpowiedź agenta jest odczytywana; mowa w czasie odczytu przerywa odczyt",
      operator: true,
      pool: "voice",
      properties: {
        file_path: FILE,
        stream: STREAM,
        voice: VOICE,
        rate: RATE,
        silence_ms: { type: "integer", minimum: 100, maximum: 10_000, description: "Długość ciszy kończącej wypowiedź w milisekundach. Domyślnie wartość ustawiona przez Operatora (800)." },
      },
      run: runTalk,
    },
    stop: {
      description: "zatrzymuje czynne sesje głosowe i przerywa odczyt",
      operator: true,
      control: true,
      properties: { session_id: { type: "string", pattern: "^voice-[0-9]+$", description: "Identyfikator sesji głosowej. Domyślnie wszystkie czynne sesje." } },
      run: runStop,
    },
    status: { description: "stan sesji głosowych i dostępność funkcji rozpoznawania oraz syntezy", sideEffects: "read", control: true, run: runStatus },
    voices: { description: "wykaz głosów syntezy", sideEffects: "read", control: true, run: runVoices },
  },
});

export { mediaVoice };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
