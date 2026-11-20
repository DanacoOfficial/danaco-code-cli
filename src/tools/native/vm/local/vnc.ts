// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0

import type { Clock, EnvSource } from "../../core/index.ts";
import { LOCAL_PREFIX, readBranch } from "../branches.ts";
import type { Branch } from "../branches.ts";
import { encodePng } from "../png.ts";
import type { PointerAction } from "../requests.ts";
import { keyCombination, textKeysyms } from "./keysyms.ts";
import { captureFrame, confirmEvents, handshake, keyEvent, Limit, pointerEvent, RfbStream } from "./rfb.ts";
import type { RfbSession } from "./rfb.ts";

/** Ustawienia klienta VNC formy lokalnej (`DANACO_VM_LOCAL_VNC_<NAZWA>`); limity akcji odpowiadają brokerowi maszyn Danaco. */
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

type VncSettings = Branch<typeof VNC>;

function readVncSettings(env: EnvSource): VncSettings {
  return readBranch(env, VNC_PREFIX, VNC);
}

/** `clock` odmierza limit czasu i akcje `pause`, `signal` przerywa połączenie; `settings` z `readVncSettings(context.env)`. */
interface VncTarget {
  host: string;
  port: number;
  password: string;
  timeoutMs: number;
  clock: Clock;
  signal: AbortSignal;
  settings?: VncSettings;
}

type VncCapture = { ok: true; png: Uint8Array; width: number; height: number } | { ok: false; reason: string };
type VncReplay = { ok: true; done: number } | { ok: false; done: number; reason: string };
type Step = { bytes: Uint8Array } | { pauseMs: number };

function reasonOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function validPoint(x: number, y: number, settings: VncSettings): boolean {
  const limit = Math.min(settings.COORDINATE_MAX, UINT16_MAX);
  return [x, y].every((value) => Number.isInteger(value) && value >= 0 && value <= limit);
}

function typedEvents(keysyms: readonly number[]): Uint8Array {
  return Buffer.concat(keysyms.flatMap((keysym) => [keyEvent(true, keysym), keyEvent(false, keysym)]));
}

function clickStep(action: { x: number; y: number; button: number }, settings: VncSettings): Step | string {
  if (!validPoint(action.x, action.y, settings)) return POINT_INVALID;
  if (action.button !== 1 && action.button !== 3) return "nieznany przycisk myszy: " + action.button + " (1 albo 3)";
  const mask = 1 << (action.button - 1);
  return { bytes: Buffer.concat([pointerEvent(mask, action.x, action.y), pointerEvent(0, action.x, action.y)]) };
}

function typeStep(text: string, settings: VncSettings): Step | string {
  const length = [...text].length;
  const keys = textKeysyms(text, false);
  if (length === 0 || length > settings.TYPE_MAX_CHARS || "invalid" in keys) return "pisz: tekst od 1 do " + settings.TYPE_MAX_CHARS + " znaków, bez znaków sterujących";
  return { bytes: typedEvents(keys.keysyms) };
}

function pasteStep(text: string, settings: VncSettings): Step | string {
  const length = [...text].length;
  if (length === 0 || length > settings.PASTE_MAX_CHARS) return "wklej: tekst od 1 do " + settings.PASTE_MAX_CHARS + " znaków";
  const keys = textKeysyms(text, true);
  if ("invalid" in keys) return "wklej: znak sterujący U+" + keys.invalid.toString(16).toUpperCase().padStart(4, "0") + " bez odpowiednika klawisza";
  return { bytes: typedEvents(keys.keysyms) };
}

/** Kombinacja jak `keyPress` vncdotool: wciśnięcie członów w kolejności, zwolnienie w odwrotnej. */
function keyStep(key: string, settings: VncSettings): Step | string {
  const keysyms = keyCombination(key, settings.KEY_PARTS_MAX);
  if (keysyms === null) return "niedozwolony klawisz: '" + key + "' (np. enter, tab, esc, ctrl-a, alt-f4)";
  return { bytes: Buffer.concat([...keysyms.map((keysym) => keyEvent(true, keysym)), ...keysyms.toReversed().map((keysym) => keyEvent(false, keysym))]) };
}

function pauseStep(seconds: number, settings: VncSettings): Step | string {
  if (!Number.isFinite(seconds) || seconds <= 0 || seconds > settings.PAUSE_MAX_S) return "czekaj: od 0 do " + settings.PAUSE_MAX_S + " sekund";
  return { pauseMs: Math.round(seconds * 1000) };
}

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

/** Zdarzenia wszystkich akcji przed połączeniem: błędna akcja odrzuca serię bez wysłania czegokolwiek, jak w brokerze. */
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

/** Powód odrzucenia serii akcji tekstem brokera albo `null`; stos sprawdza serię przed przygotowaniem maszyny (np. schowka). */
function actionsProblem(actions: readonly PointerAction[], settings: VncSettings): string | null {
  const plan = planActions(actions, settings);
  return typeof plan === "string" ? plan : null;
}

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

/** Zrzut pełnego ekranu serwera VNC jako PNG (RGBA 8-bitowe). */
async function vncScreenshot(target: VncTarget): Promise<VncCapture> {
  const settings = target.settings ?? readVncSettings({});
  try {
    const frame = await withSession(target, settings, (session) => captureFrame(session));
    return { ok: true, png: encodePng(frame.raster()), width: frame.width, height: frame.height };
  } catch (error) {
    return { ok: false, reason: SCREEN_FAILED + reasonOf(error) };
  }
}

/** Seria akcji wejścia; `done` liczy akcje wysłane przed pierwszym błędem, sukces wymaga potwierdzenia serwera. */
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
