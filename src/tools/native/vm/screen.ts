// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0

import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { ToolError } from "../core/index.ts";
import type { ToolResult } from "../core/index.ts";
import { flagOf, invalid, numberOf, profileOf, runClient, serverPath, studioProfile, textOf } from "./call.ts";
import type { Call, Input } from "./call.ts";
import { CLIENT_OPERATIONS, TOUCH_ACTIONS, VNC_ACTIONS } from "./names.ts";
import { failure, isRecord, shortHash } from "./output.ts";
import { decodePng, diffRasters, encodePng, pngSize, transform } from "./png.ts";
import type { Region } from "./png.ts";
import { AREA, findMachine, updateCallMachine, updateState } from "./state.ts";

/** Wartość `diff_since` oznaczająca poprzedni zrzut tej sesji maszyny. */
const LAST = "last";

function regionOf(input: Input): Region | null {
  const region = input["region"];
  if (!isRecord(region)) return null;
  return { x: Number(region["x"] ?? 0), y: Number(region["y"] ?? 0), width: Number(region["width"] ?? 0), height: Number(region["height"] ?? 0) };
}

/** Nowa ścieżka obrazu w obszarze programu katalogu sesji. */
function sessionImagePath(call: Call, label: string): string {
  const number = updateState(call.context, (state) => {
    state.counter += 1;
    return state.counter;
  });
  const path = join(call.context.session.area(AREA), "screens", call.pool + "-" + call.vmSession + "-" + label + "-" + number + ".png");
  mkdirSync(dirname(path), { recursive: true });
  return path;
}

function referencePath(call: Call): string {
  const since = textOf(call.input, "diff_since");
  if (since === "") return "";
  if (since !== LAST) return serverPath(call.context, "read", since, "diff_since");
  return findMachine(call.context, call.pool, call.vmSession, profileOf(call))?.screen?.path ?? "";
}

function diffText(reference: string, current: Uint8Array): string {
  if (reference === "") return "; brak poprzedniego zrzutu do porównania";
  let before: Uint8Array;
  try {
    before = readFileSync(reference);
  } catch {
    return "; obraz odniesienia nieczytelny";
  }
  const [old, now] = [decodePng(before), decodePng(current)];
  if (old === null || now === null) return "; porównanie niedostępne dla tego wariantu PNG";
  const diff = diffRasters(old, now);
  return diff.box === null ? "; zmiana 0%" : "; zmiana " + diff.percent + "% w " + diff.box.x + "," + diff.box.y + " " + diff.box.width + "x" + diff.box.height;
}

/** Wycina i skaluje zapisany obraz zgodnie z polami `region` i `scale`; zwraca bajty po zmianie. */
function reduceImage(call: Call, path: string, bytes: Uint8Array): Uint8Array {
  const region = regionOf(call.input);
  const scale = numberOf(call.input, "scale") ?? 1;
  if (region === null && scale === 1) return bytes;
  const raster = decodePng(bytes);
  if (raster === null) throw new ToolError("unsupported_image", "Pola region i scale wymagają obrazu PNG 8-bitowego bez przeplotu.", "Obraz bez zmian: " + path + ".");
  const reduced = encodePng(transform(raster, region, scale));
  writeFileSync(path, reduced);
  return reduced;
}

/**
 * Zapamiętuje rozdzielczość pełnego ekranu (granica współrzędnych akcji) niezależnie od `region` i `scale`;
 * obrazem odniesienia `diff_since=last` zostaje wyłącznie zrzut pełny, bo zmniejszonego nie da się porównać z ekranem.
 */
function rememberScreen(call: Call, path: string, full: { width: number; height: number } | null, whole: boolean): void {
  updateCallMachine(call, (machine) => {
    machine.screen = { path: whole ? path : (machine.screen?.path ?? ""), width: full?.width ?? 0, height: full?.height ?? 0 };
  });
}

/** Opis zapisanego obrazu: ścieżka, wymiary, skrót i opcjonalnie różnica; obraz trafia do danych tylko przy `attach=true`. */
function describeImage(call: Call, path: string, label: string): ToolResult {
  let bytes: Uint8Array;
  try {
    bytes = readFileSync(path);
  } catch {
    return { text: label + ": klient nie zapisał pliku " + path, isError: true };
  }
  const reference = referencePath(call);
  const difference = textOf(call.input, "diff_since") === "" ? "" : diffText(reference, bytes);
  const final = reduceImage(call, path, bytes);
  const size = pngSize(final);
  if (label === "zrzut") rememberScreen(call, path, pngSize(bytes), final === bytes);
  const data: Record<string, unknown> = { path, width: size?.width ?? null, height: size?.height ?? null };
  const attach = flagOf(call.input, "attach") && final.byteLength <= call.settings.numbers.IMAGE_LIMIT_BYTES;
  if (attach) data["image"] = { mimeType: "image/png", base64: Buffer.from(final).toString("base64") };
  const note = flagOf(call.input, "attach") && !attach ? "; obraz ponad limit załącznika" : "";
  return { text: label + ": " + path + " " + (size === null ? "?" : size.width + "x" + size.height) + " " + shortHash(final) + difference + note, data };
}

/** Zrzut ekranu maszyny do pliku w katalogu sesji albo pod wskazaną ścieżką. */
async function captureScreen(call: Call): Promise<ToolResult> {
  const given = textOf(call.input, "path");
  const path = given === "" ? sessionImagePath(call, "ekran") : serverPath(call.context, "write", given, "path");
  const result = await runClient(call, [CLIENT_OPERATIONS.screen, path, ...studioProfile(call)], call.settings.numbers.SHORT_TIMEOUT_S);
  return result.code !== 0 ? failure(result) : describeImage(call, path, "zrzut");
}

function actionOf(item: unknown): Input {
  return isRecord(item) ? item : {};
}

function coordinate(call: Call, item: Input, name: string): string {
  const value = item[name];
  if (typeof value !== "number" || !Number.isInteger(value) || value < 0) throw invalid("Akcja " + String(item["action"]) + " wymaga pola " + name + " (liczba całkowita od 0).");
  const screen = findMachine(call.context, call.pool, call.vmSession, profileOf(call))?.screen;
  const limit = screen === null || screen === undefined ? 0 : name.startsWith("x") ? screen.width : screen.height;
  if (limit > 0 && value >= limit) throw invalid("Akcja " + String(item["action"]) + ": " + name + "=" + value + " poza ekranem " + screen?.width + "x" + screen?.height + ".");
  return String(value);
}

function required(item: Input, name: string): string {
  const value = item[name];
  if (typeof value !== "string" || value === "") throw invalid("Akcja " + String(item["action"]) + " wymaga pola " + name + ".");
  return value;
}

function comboKey(item: Input): string {
  const keys = item["keys"];
  if (!Array.isArray(keys) || keys.length < 2 || !keys.every((key) => typeof key === "string" && key !== "")) throw invalid("Akcja key_combo wymaga pola keys z co najmniej dwoma klawiszami.");
  return keys.join("-").toLowerCase();
}

/** Najdłuższy tekst akcji type przyjmowany przez ekran VNC; dłuższy przenosi akcja paste. */
const VNC_TYPE_CHARS = 500;

function typedText(item: Input): string {
  const text = required(item, "text");
  if (text.length > VNC_TYPE_CHARS || /[\u0000-\u001f]/.test(text)) throw invalid("Akcja type przyjmuje do " + VNC_TYPE_CHARS + " znaków bez znaków sterujących.", "Dłuższy tekst albo tekst wielowierszowy wyślij akcją paste.");
  return text;
}

/** Odrzuca pauzę dłuższą niż próg Operatora: narzędzie nie służy do oczekiwania. */
function pauseSeconds(call: Call, item: Input): string {
  const seconds = typeof item["seconds"] === "number" ? item["seconds"] : 1;
  const limit = call.settings.numbers.INPUT_PAUSE_MAX_S;
  if (seconds <= 0) throw invalid("Akcja pause wymaga pola seconds większego od 0.");
  if (seconds > limit) throw new ToolError("waiting_command", "Akcja pause może trwać najwyżej " + limit + " s.", "Wynik kolejnego wywołania jest doręczany samoczynnie; nie należy czekać w narzędziu.");
  return String(seconds);
}

/** Tokeny jednej akcji ekranu VNC; akcje bez odpowiednika w kliencie są odrzucane. */
function vncAction(call: Call, item: Input): string[] {
  const kind = String(item["action"]);
  switch (kind) {
    case "move":
      return ["move", coordinate(call, item, "x"), coordinate(call, item, "y")];
    case "click":
      return ["click", String(item["button"] === 3 ? 3 : 1)];
    case "type":
      return [kind, typedText(item)];
    case "paste":
      return [kind, required(item, "text")];
    case "key":
      return ["key", required(item, "key").toLowerCase()];
    case "key_combo":
      return ["key", comboKey(item)];
    case "pause":
      return ["pause", pauseSeconds(call, item)];
    default:
      throw new ToolError("unsupported_action", "Akcja " + kind + " nie jest obsługiwana w puli " + call.pool + ".", "Akcje: " + VNC_ACTIONS.filter((name) => name !== "drag" && name !== "scroll").join(", ") + ".");
  }
}

function scrollSwipe(call: Call, item: Input): string[] {
  const x = Number(coordinate(call, item, "x"));
  const y = Number(coordinate(call, item, "y"));
  const amount = typeof item["amount"] === "number" ? item["amount"] : 400;
  const shift: Record<string, [number, number]> = { down: [0, -amount], up: [0, amount], left: [amount, 0], right: [-amount, 0] };
  const [dx, dy] = shift[String(item["direction"] ?? "down")] ?? [0, -amount];
  return [CLIENT_OPERATIONS.swipe, String(x), String(y), String(Math.max(x + dx, 0)), String(Math.max(y + dy, 0))];
}

/** Polecenie klienta dla jednej akcji dotyku; przeciągnięcie i przewinięcie są gestem przesunięcia. */
function touchAction(call: Call, item: Input): string[] {
  const kind = String(item["action"]);
  switch (kind) {
    case "tap":
      return [CLIENT_OPERATIONS.tap, coordinate(call, item, "x"), coordinate(call, item, "y")];
    case "swipe":
    case "drag":
      return [CLIENT_OPERATIONS.swipe, ...["x", "y", "x2", "y2"].map((name) => coordinate(call, item, name))];
    case "scroll":
      return scrollSwipe(call, item);
    case "type":
      return [CLIENT_OPERATIONS.type, required(item, "text")];
    case "key":
      return [CLIENT_OPERATIONS.key, required(item, "key")];
    default:
      throw new ToolError("unsupported_action", "Akcja " + kind + " nie jest obsługiwana w puli android.", "Akcje: " + TOUCH_ACTIONS.join(", ") + ".");
  }
}

/** Akcje dotyku wykonywane kolejno; seria kończy się na pierwszym błędzie. */
async function runTouch(call: Call, actions: Input[]): Promise<ToolResult> {
  const commands = actions.map((item) => touchAction(call, item));
  for (const [index, command] of commands.entries()) {
    const result = await runClient(call, command, call.settings.numbers.TOUCH_TIMEOUT_S);
    if (result.code === 0) continue;
    const failed = failure(result);
    return { ...failed, text: index + "/" + commands.length + " akcji; błąd w akcji " + (index + 1) + " (" + String(actions[index]?.["action"]) + ")\n" + failed.text };
  }
  return { text: commands.length + "/" + commands.length + " akcji" };
}

/** Ruch przed kliknięciem: oba pola x i y dają własny ruch, brak obu wymaga wcześniejszego ruchu, jedno pole jest błędem. */
function clickMove(call: Call, item: Input, pointed: boolean): string[] {
  const hasX = item["x"] !== undefined;
  const hasY = item["y"] !== undefined;
  if (hasX && hasY) return ["move", coordinate(call, item, "x"), coordinate(call, item, "y")];
  if (hasX || hasY) throw invalid("Akcja click wymaga obu pól x i y albo żadnego z nich.");
  if (!pointed) throw invalid("Akcja click wymaga pól x i y albo wcześniejszej akcji move w tej samej serii.");
  return [];
}

/**
 * Tokeny serii akcji VNC. Kliknięcie trafia w miejsce ostatniego ruchu wskaźnika w tej samej serii,
 * więc akcja click z polami x i y dostaje własny ruch, a bez nich wymaga wcześniejszej akcji move.
 */
function vncTokens(call: Call, actions: Input[]): string[] {
  const tokens: string[] = [];
  let pointed = false;
  let pastes = 0;
  for (const item of actions) {
    const kind = String(item["action"]);
    if (kind === "click") tokens.push(...clickMove(call, item, pointed));
    if (kind === "move" || kind === "click") pointed = true;
    if (kind === "paste" && (pastes += 1) > 1) throw invalid("Seria akcji może zawierać jedną akcję paste.", "Kolejny tekst wklej następnym wywołaniem.");
    tokens.push(...vncAction(call, item));
  }
  return tokens;
}

async function runVnc(call: Call, actions: Input[]): Promise<ToolResult> {
  const tokens = vncTokens(call, actions);
  const result = await runClient(call, [CLIENT_OPERATIONS.vnc, ...tokens, ...studioProfile(call)], call.settings.numbers.RUN_TIMEOUT_S);
  if (result.code === 0) return { text: actions.length + "/" + actions.length + " akcji" };
  const failed = failure(result);
  return { ...failed, text: "0/" + actions.length + " akcji potwierdzonych\n" + failed.text };
}

/** Wejście na ekran: seria akcji i opcjonalny zrzut po niej w tym samym wywołaniu. */
async function toolInput(call: Call): Promise<ToolResult> {
  const raw = call.input["actions"];
  const actions = Array.isArray(raw) ? raw.map(actionOf) : [];
  const done = call.pool === "android" ? await runTouch(call, actions) : await runVnc(call, actions);
  if (done.isError === true || !flagOf(call.input, "screenshot_after")) return done;
  const shot = await captureScreen({ ...call, input: { ...call.input, path: "" } });
  return { text: done.text + "\n" + shot.text, data: shot.data, ...(shot.isError === true ? { isError: true } : {}) };
}

export { LAST, sessionImagePath, describeImage, captureScreen, vncAction, touchAction, toolInput };
