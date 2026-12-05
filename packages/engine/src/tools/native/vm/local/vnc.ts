// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/tools/native/vm/local/vnc.ts
// Responsibility:   Moduł vnc.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0
// License:          see the LICENSE file or https://www.danaco-group.pl

/**
 * Moduł: native/vm/local/vnc — klient ekranu zdalnego puli lokalnej: zrzut ekranu oraz seria akcji wejściowych.
 *
 * Odpowiedzialność: moduł definiuje konfigurację klienta ekranu zdalnego, przekłada akcje wskaźnika, klawiatury
 * i tekstu na zdarzenia protokołu ekranu zdalnego, planuje serię akcji z wyprzedzającą weryfikacją, wykonuje zrzut
 * pełnego ekranu oraz odtwarza serię akcji w sesji z potwierdzeniem.
 *
 * Zależności: moduł korzysta z typów zegara i źródła środowiska, z gałęzi konfiguracji, z kodera obrazu, z typu
 * akcji wskaźnika, z odwzorowania symboli klawiatury oraz z obsługi protokołu ekranu zdalnego.
 *
 * Autor: Danaco Official — Danaco Agent.
 * Wersja: 1.1.0.
 * Licencja: oprogramowanie własnościowe Danaco; wszelkie prawa zastrzeżone.
 */

import type { Clock, EnvSource } from "../../core/index.ts";
import { LOCAL_PREFIX, readBranch } from "../branches.ts";
import type { Branch } from "../branches.ts";
import { encodePng } from "../png.ts";
import type { PointerAction } from "../requests.ts";
import { keyCombination, textKeysyms } from "./keysyms.ts";
import { captureFrame, confirmEvents, handshake, keyEvent, Limit, pointerEvent, RfbStream } from "./rfb.ts";
import type { RfbSession } from "./rfb.ts";

/**
 * To ustawienia klienta ekranu zdalnego puli lokalnej odczytywane z gałęzi `DANACO_CODE_CLI_VM_LOCAL_VNC_<NAZWA>`. Każde pole
 * deklaruje wartość domyślną stosowaną przy braku odpowiedniej zmiennej środowiskowej.
 */
const VNC = {
  MAX_ACTIONS: 100,
  COORDINATE_MAX: 8192,
  TYPE_MAX_CHARS: 500,
  PASTE_MAX_CHARS: 20000,
  PAUSE_MAX_S: 30,
  KEY_PARTS_MAX: 4,
  SCREEN_SIDE_MAX: 8192,
  SERVER_TEXT_MAX_BYTES: 200,
  SHARED: true,
} as const;

const VNC_PREFIX = LOCAL_PREFIX + "VNC_";
const UINT16_MAX = 0xffff;
const SCREEN_FAILED = "zrzut ekranu nie powiódł się: ";
const CONTROL_FAILED = "sterowanie nie powiodło się: ";
const POINT_INVALID = "współrzędne podaje się jako [x, y] w pikselach ekranu";

/** To komplet ustawień klienta ekranu zdalnego po odczytaniu wartości z gałęzi konfiguracji. */
type VncSettings = Branch<typeof VNC>;

/**
 * Odczytuje komplet ustawień klienta ekranu zdalnego ze wskazanego źródła środowiska.
 *
 * @param env źródło zmiennych środowiskowych.
 * @returns Komplet ustawień klienta ekranu zdalnego.
 */
function readVncSettings(env: EnvSource): VncSettings {
  return readBranch(env, VNC_PREFIX, VNC);
}

/**
 * To cel połączenia klienta ekranu zdalnego. Pola wskazują host i port, hasło dostępu, limit czasu, zegar odmierzający
 * limit czasu oraz akcje oczekiwania, sygnał przerwania oraz opcjonalne ustawienia klienta.
 */
interface VncTarget {
  host: string;
  port: number;
  password: string;
  timeoutMs: number;
  clock: Clock;
  signal: AbortSignal;
  settings?: VncSettings;
}

/** To wynik zrzutu ekranu: wariant z obrazem oraz wymiarami przy powodzeniu albo wariant z przyczyną przy niepowodzeniu. */
type VncCapture = { ok: true; png: Uint8Array; width: number; height: number } | { ok: false; reason: string };
/** To wynik odtworzenia serii akcji: liczba wykonanych akcji oraz, przy niepowodzeniu, przyczyna przerwania. */
type VncReplay = { ok: true; done: number } | { ok: false; done: number; reason: string };
/** To pojedynczy krok serii: zdarzenia do wysłania albo czas oczekiwania w milisekundach. */
type Step = { bytes: Uint8Array } | { pauseMs: number };

/** Wyprowadza komunikat przyczyny z dowolnej wartości wyjątku. */
function reasonOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * Sprawdza, czy para współrzędnych mieści się w dopuszczalnym zakresie pikseli ekranu.
 *
 * @param x Współrzędna pozioma.
 * @param y Współrzędna pionowa.
 * @param settings Ustawienia klienta ekranu zdalnego wskazujące maksymalną współrzędną.
 * @returns Wartość prawda, gdy współrzędne są poprawne.
 */
function validPoint(x: number, y: number, settings: VncSettings): boolean {
  const limit = Math.min(settings.COORDINATE_MAX, UINT16_MAX);
  return [x, y].every((value) => Number.isInteger(value) && value >= 0 && value <= limit);
}

/**
 * Składa zdarzenia wciśnięcia i zwolnienia klawiszy dla ciągu symboli klawiatury.
 *
 * @param keysyms Lista symboli klawiatury.
 * @returns Zdarzenia protokołu odpowiadające wpisaniu symboli.
 */
function typedEvents(keysyms: readonly number[]): Uint8Array {
  return Buffer.concat(keysyms.flatMap((keysym) => [keyEvent(true, keysym), keyEvent(false, keysym)]));
}

/**
 * Składa krok kliknięcia dla akcji wskaźnika z weryfikacją współrzędnych oraz przycisku.
 *
 * @param action Akcja kliknięcia wraz ze współrzędnymi i numerem przycisku.
 * @param settings Ustawienia klienta ekranu zdalnego.
 * @returns Krok serii albo opis przyczyny niepoprawności akcji.
 */
function clickStep(action: { x: number; y: number; button: number }, settings: VncSettings): Step | string {
  if (!validPoint(action.x, action.y, settings)) return POINT_INVALID;
  if (action.button !== 1 && action.button !== 3) return "nieznany przycisk myszy: " + action.button + " (1 albo 3)";
  const mask = 1 << (action.button - 1);
  return { bytes: Buffer.concat([pointerEvent(mask, action.x, action.y), pointerEvent(0, action.x, action.y)]) };
}

/**
 * Składa krok wpisania tekstu z weryfikacją długości oraz dopuszczalności znaków.
 *
 * @param text Tekst do wpisania.
 * @param settings Ustawienia klienta ekranu zdalnego wskazujące maksymalną długość tekstu.
 * @returns Krok serii albo opis przyczyny niepoprawności tekstu.
 */
function typeStep(text: string, settings: VncSettings): Step | string {
  const length = [...text].length;
  const keys = textKeysyms(text, false);
  if (length === 0 || length > settings.TYPE_MAX_CHARS || "invalid" in keys) return "pisz: tekst od 1 do " + settings.TYPE_MAX_CHARS + " znaków, bez znaków sterujących";
  return { bytes: typedEvents(keys.keysyms) };
}

/**
 * Składa krok wklejenia tekstu z obsługą znaków sterujących oraz weryfikacją długości.
 *
 * @param text Tekst do wklejenia.
 * @param settings Ustawienia klienta ekranu zdalnego wskazujące maksymalną długość wklejanego tekstu.
 * @returns Krok serii albo opis przyczyny niepoprawności tekstu.
 */
function pasteStep(text: string, settings: VncSettings): Step | string {
  const length = [...text].length;
  if (length === 0 || length > settings.PASTE_MAX_CHARS) return "wklej: tekst od 1 do " + settings.PASTE_MAX_CHARS + " znaków";
  const keys = textKeysyms(text, true);
  if ("invalid" in keys) return "wklej: znak sterujący U+" + keys.invalid.toString(16).toUpperCase().padStart(4, "0") + " bez odpowiednika klawisza";
  return { bytes: typedEvents(keys.keysyms) };
}

/**
 * Składa krok kombinacji klawiszy: wciśnięcie członów w podanej kolejności oraz zwolnienie w odwrotnej.
 *
 * @param key Zapis kombinacji klawiszy.
 * @param settings Ustawienia klienta ekranu zdalnego wskazujące maksymalną liczbę członów.
 * @returns Krok serii albo opis przyczyny niepoprawności kombinacji.
 */
function keyStep(key: string, settings: VncSettings): Step | string {
  const keysyms = keyCombination(key, settings.KEY_PARTS_MAX);
  if (keysyms === null) return "niedozwolony klawisz: '" + key + "' (np. enter, tab, esc, ctrl-a, alt-f4)";
  return { bytes: Buffer.concat([...keysyms.map((keysym) => keyEvent(true, keysym)), ...keysyms.toReversed().map((keysym) => keyEvent(false, keysym))]) };
}

/**
 * Składa krok oczekiwania z weryfikacją dopuszczalnego czasu.
 *
 * @param seconds Czas oczekiwania w sekundach.
 * @param settings Ustawienia klienta ekranu zdalnego wskazujące maksymalny czas oczekiwania.
 * @returns Krok serii albo opis przyczyny niepoprawności czasu.
 */
function pauseStep(seconds: number, settings: VncSettings): Step | string {
  if (!Number.isFinite(seconds) || seconds <= 0 || seconds > settings.PAUSE_MAX_S) return "czekaj: od 0 do " + settings.PAUSE_MAX_S + " sekund";
  return { pauseMs: Math.round(seconds * 1000) };
}

/**
 * Składa krok serii odpowiadający pojedynczej akcji wskaźnika, klawiatury albo oczekiwania.
 *
 * @param action Akcja do przełożenia na krok.
 * @param settings Ustawienia klienta ekranu zdalnego.
 * @returns Krok serii albo opis przyczyny niepoprawności akcji.
 */
function stepOf(action: PointerAction, settings: VncSettings): Step | string {
  switch (action.action) {
    case "move":
      return validPoint(action.x, action.y, settings) ? { bytes: pointerEvent(0, action.x, action.y) } : POINT_INVALID;
    case "click":
      return clickStep(action, settings);
    case "type":
      return typeStep(action.text, settings);
    case "paste":
      return pasteStep(action.text, settings);
    case "key":
      return keyStep(action.key, settings);
    case "pause":
      return pauseStep(action.seconds, settings);
    default:
      return "nieznana akcja sterowania: " + String((action as { action: unknown }).action);
  }
}

/**
 * Planuje serię kroków dla wszystkich akcji przed nawiązaniem połączenia; niepoprawna akcja odrzuca całą serię bez
 * wysłania żadnego zdarzenia.
 *
 * @param actions Lista akcji wejściowych.
 * @param settings Ustawienia klienta ekranu zdalnego wskazujące granice liczby akcji.
 * @returns Lista kroków serii albo opis przyczyny odrzucenia serii.
 */
function planActions(actions: readonly PointerAction[], settings: VncSettings): Step[] | string {
  if (actions.length === 0 || actions.length > settings.MAX_ACTIONS) return "podaj od 1 do " + settings.MAX_ACTIONS + " akcji";
  if (actions.filter((action) => action.action === "paste").length > 1) return "jedna akcja wklej na wywołanie";
  const steps: Step[] = [];
  for (const action of actions) {
    const step = stepOf(action, settings);
    if (typeof step === "string") return step;
    steps.push(step);
  }
  return steps;
}

/**
 * Wyprowadza przyczynę odrzucenia serii akcji albo wartość pustą, gdy seria jest poprawna; umożliwia weryfikację
 * serii przed przygotowaniem maszyny.
 *
 * @param actions Lista akcji wejściowych.
 * @param settings Ustawienia klienta ekranu zdalnego.
 * @returns Opis przyczyny odrzucenia serii albo wartość pusta, gdy seria jest poprawna.
 */
function actionsProblem(actions: readonly PointerAction[], settings: VncSettings): string | null {
  const plan = planActions(actions, settings);
  return typeof plan === "string" ? plan : null;
}

/**
 * Nawiązuje sesję ekranu zdalnego, wykonuje w niej zadaną pracę i zwalnia połączenie oraz zasoby limitu po jej
 * zakończeniu.
 *
 * @param target Cel połączenia klienta ekranu zdalnego.
 * @param settings Ustawienia klienta ekranu zdalnego.
 * @param work Praca wykonywana w ramach sesji.
 * @returns Wynik pracy wykonanej w sesji.
 */
async function withSession<T>(target: VncTarget, settings: VncSettings, work: (session: RfbSession, limit: Limit) => Promise<T>): Promise<T> {
  const limit = new Limit(target.clock, target.timeoutMs, target.signal);
  let stream: RfbStream | null = null;
  try {
    stream = await RfbStream.open(target.host, target.port, limit);
    const options = { password: target.password, shared: settings.SHARED, screenSideMax: settings.SCREEN_SIDE_MAX, textMaxBytes: settings.SERVER_TEXT_MAX_BYTES };
    return await work(await handshake(stream, options), limit);
  } finally {
    stream?.close();
    limit.dispose();
  }
}

/**
 * Wykonuje zrzut pełnego ekranu serwera ekranu zdalnego i koduje go jako obraz.
 *
 * @param target Cel połączenia klienta ekranu zdalnego.
 * @returns Wynik zrzutu ekranu z obrazem i wymiarami albo przyczyną niepowodzenia.
 */
async function vncScreenshot(target: VncTarget): Promise<VncCapture> {
  const settings = target.settings ?? readVncSettings({});
  try {
    const frame = await withSession(target, settings, (session) => captureFrame(session));
    return { ok: true, png: encodePng(frame.raster()), width: frame.width, height: frame.height };
  } catch (error) {
    return { ok: false, reason: SCREEN_FAILED + reasonOf(error) };
  }
}

/**
 * Odtwarza serię akcji wejściowych w sesji ekranu zdalnego; liczba wykonanych akcji obejmuje akcje wysłane przed
 * pierwszym błędem, a powodzenie wymaga potwierdzenia serwera.
 *
 * @param target Cel połączenia klienta ekranu zdalnego.
 * @param actions Lista akcji wejściowych.
 * @returns Wynik odtworzenia serii z liczbą wykonanych akcji oraz przyczyną przerwania przy niepowodzeniu.
 */
async function vncInput(target: VncTarget, actions: readonly PointerAction[]): Promise<VncReplay> {
  const settings = target.settings ?? readVncSettings({});
  const plan = planActions(actions, settings);
  if (typeof plan === "string") return { ok: false, done: 0, reason: plan };
  let done = 0;
  try {
    await withSession(target, settings, async (session, limit) => {
      for (const step of plan) {
        if ("pauseMs" in step) await limit.sleep(step.pauseMs);
        else await session.stream.write(step.bytes);
        done += 1;
      }
      await confirmEvents(session);
    });
    return { ok: true, done };
  } catch (error) {
    return { ok: false, done, reason: CONTROL_FAILED + reasonOf(error) };
  }
}

export { VNC, readVncSettings, actionsProblem, vncScreenshot, vncInput };
export type { VncTarget, VncCapture, VncReplay, VncSettings };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
