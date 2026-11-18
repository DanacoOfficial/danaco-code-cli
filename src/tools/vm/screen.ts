// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł ekranu maszyny. Odpowiada za zrzut ekranu do pliku PNG zwracany jako obraz oraz za
// wejście: tokeny VNC (windows, design-studio) i kolejne polecenia dotyku (android).

import { readFileSync } from "node:fs";
import { intArg, invalid, serverPath, textArg } from "./arguments.ts";
import type { Input } from "./arguments.ts";
import { clipResult, outcome, runVm, uniquePath } from "./client.ts";
import { CLIENT_OPERATIONS, TOUCH_ACTIONS, VNC_ACTIONS } from "./names.ts";
import { studioProfile } from "./operations.ts";
import type { Call, Outcome } from "./types.ts";

// --- Zrzut ekranu ---
/**
 * Zrzut ekranu (`ekran <plik>`): bez `path` plik w `$TMPDIR` o unikalnej nazwie. Przy powodzeniu
 * tekst kończy wiersz `screenshot: <ścieżka>`, a plik PNG w limicie bajtów trafia do wyniku jako
 * obraz base64; plik nieczytelny albo za duży zostawia sam tekst.
 */
async function toolScreenshot(call: Call): Promise<Outcome> {
  const { settings } = call.runtime;
  let path = textArg(call.input, "path", settings.TEXT_MAX_CHARS);
  if (path === "") path = uniquePath(call.runtime, call.ctx.clock, call.pool, "screenshot", "png");
  const operation = [CLIENT_OPERATIONS.screen, serverPath(path, "path", "write", call.runtime.env, call.ctx.cwd), ...studioProfile(call)];
  const result = outcome(call, await runVm(call, operation, settings.SHORT_TIMEOUT_S), "screenshot");
  if (result.failed) return result;
  const attached: Outcome = { ...result, text: result.text + "\nscreenshot: " + path, screenshotPath: path };
  try {
    const raw = readFileSync(path);
    if (raw.byteLength <= settings.IMAGE_LIMIT_BYTES) attached.image = { mimeType: "image/png", base64: raw.toString("base64") };
  } catch {
    return attached;
  }
  return attached;
}

// --- Wejście: mysz, klawiatura, dotyk ---
/** Akcja wejścia jako obiekt; inna wartość daje pusty obiekt bez pola `action`. */
function actionOf(item: unknown): Input {
  return typeof item === "object" && item !== null && !Array.isArray(item) ? (item as Input) : {};
}

/** Tokeny polecenia `vnc` z listy akcji: move, click, type, paste, key, pause. */
function vncTokens(actions: unknown[], call: Call): string[] {
  const { settings } = call.runtime;
  const tokens: string[] = [];
  for (const raw of actions) {
    const item = actionOf(raw);
    const kind = item["action"];
    if (typeof kind !== "string" || !(VNC_ACTIONS as readonly string[]).includes(kind)) throw invalid("each action needs field action with a value: " + VNC_ACTIONS.join(", "));
    if (kind === "move") tokens.push("move", String(intArg(item, "x", null, 0, settings.COORDINATE_MAX)), String(intArg(item, "y", null, 0, settings.COORDINATE_MAX)));
    else if (kind === "click") tokens.push("click", String(intArg(item, "button", 1, 1, settings.CLICK_BUTTON_MAX)));
    else if (kind === "type" || kind === "paste") tokens.push(kind, textArg(item, "text", settings.TYPE_MAX_CHARS, true));
    else if (kind === "key") tokens.push("key", textArg(item, "key", settings.KEY_MAX_CHARS, true));
    else tokens.push("pause", String(intArg(item, "seconds", settings.PAUSE_DEFAULT_S, 0, settings.PAUSE_MAX_S)));
  }
  return tokens;
}

/** Polecenia dotyku android z listy akcji: dotknij, przesun, pisz, klawisz — każde osobno. */
function touchCommands(actions: unknown[], call: Call): string[][] {
  const { settings } = call.runtime;
  const commands: string[][] = [];
  for (const raw of actions) {
    const item = actionOf(raw);
    const kind = item["action"];
    if (typeof kind !== "string" || !(TOUCH_ACTIONS as readonly string[]).includes(kind)) throw invalid("each action needs field action with a value: " + TOUCH_ACTIONS.join(", "));
    if (kind === "tap") commands.push([CLIENT_OPERATIONS.tap, String(intArg(item, "x", null, 0, settings.COORDINATE_MAX)), String(intArg(item, "y", null, 0, settings.COORDINATE_MAX))]);
    else if (kind === "swipe") commands.push([CLIENT_OPERATIONS.swipe, ...["x", "y", "x2", "y2"].map((key) => String(intArg(item, key, null, 0, settings.COORDINATE_MAX)))]);
    else if (kind === "type") commands.push([CLIENT_OPERATIONS.type, textArg(item, "text", settings.TOUCH_TYPE_MAX_CHARS, true)]);
    else commands.push([CLIENT_OPERATIONS.key, textArg(item, "key", settings.KEY_MAX_CHARS, true)]);
  }
  return commands;
}

/**
 * Wejście na ekran: android wykonuje każdą akcję osobnym poleceniem i przerywa na pierwszym
 * błędzie; pozostałe pule wysyłają jedno polecenie `vnc` ze wszystkimi tokenami.
 */
async function toolInput(call: Call): Promise<Outcome> {
  const { settings } = call.runtime;
  const actions = call.input["actions"];
  if (!Array.isArray(actions) || actions.length === 0 || actions.length > settings.ACTIONS_MAX) throw invalid("field actions must be a list of 1 to " + settings.ACTIONS_MAX + " actions");
  if (call.pool === "android") {
    const outputs: string[] = [];
    let failed = false;
    let exitCode = 0;
    for (const command of touchCommands(actions, call)) {
      const result = await runVm(call, command, settings.TOUCH_TIMEOUT_S);
      outputs.push(command[0] + ": code " + result.code + (result.output.trim() !== "" ? "\n" + result.output.replace(/\s+$/, "") : ""));
      if (result.code !== 0) {
        failed = true;
        exitCode = result.code;
        break;
      }
    }
    return { text: clipResult(outputs.join("\n"), call, "input"), failed, exitCode };
  }
  const operation = [CLIENT_OPERATIONS.vnc, ...vncTokens(actions, call), ...studioProfile(call)];
  return outcome(call, await runVm(call, operation, settings.RUN_TIMEOUT_S), "input");
}

export { vncTokens, touchCommands, toolScreenshot, toolInput };
