// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł operacji sandboxa design-studio. Odpowiada za render finalny (zlecenie, lista, anulowanie,
// odbiór), arkusz podglądu, tunel podglądu noVNC i zmianę profilu sandboxa.

import { boolArg, intArg, invalid, pathArg, serverPath, textArg } from "./arguments.ts";
import { outcome, profileArgs, runVm } from "./client.ts";
import { CLIENT_FLAGS, CLIENT_OPERATIONS, RENDER_FORMATS, RENDER_QUALITY, STUDIO_PROFILES } from "./names.ts";
import type { Call, Outcome } from "./types.ts";

// --- Render finalny ---
/** Opcje renderu pliku `.blend`, HyperFrames i `.kdenlive` jako pary flaga–wartość. */
function renderOptions(call: Call): string[] {
  const { settings } = call.runtime;
  const format = textArg(call.input, "format", settings.FORMAT_MAX_CHARS);
  const quality = textArg(call.input, "quality", settings.QUALITY_MAX_CHARS);
  if (format !== "" && !(RENDER_FORMATS as readonly string[]).includes(format)) throw invalid("field format accepts only: " + RENDER_FORMATS.join(", "));
  if (quality !== "" && !(RENDER_QUALITY as readonly string[]).includes(quality)) throw invalid("field quality accepts only: " + RENDER_QUALITY.join(", "));
  const pairs: [string, number | string | null][] = [
    [CLIENT_FLAGS.samples, intArg(call.input, "samples", null, 1, settings.SAMPLES_MAX)],
    [CLIENT_FLAGS.resolution, textArg(call.input, "resolution", settings.RESOLUTION_MAX_CHARS)],
    [CLIENT_FLAGS.frames, textArg(call.input, "frames", settings.FRAMES_MAX_CHARS)],
    [CLIENT_FLAGS.format, format],
    [CLIENT_FLAGS.quality, quality],
    [CLIENT_FLAGS.fps, intArg(call.input, "fps", null, 1, settings.FPS_MAX)],
    [CLIENT_FLAGS.crf, intArg(call.input, "crf", null, 0, settings.CRF_MAX)],
  ];
  const tokens: string[] = [];
  for (const [flag, value] of pairs) if (value !== null && value !== "") tokens.push(flag, pathArg(String(value), flag));
  return tokens;
}

/**
 * Render finalny poza gniazdem: dokładnie jeden tryb — zlecenie (`path`), lista (`list` z `all`
 * i `wait_s`), anulowanie (`cancel_id`) albo odbiór (`fetch_id` z kontrolowanym `target_dir`).
 */
async function toolRender(call: Call): Promise<Outcome> {
  const { settings } = call.runtime;
  const path = textArg(call.input, "path", settings.TEXT_MAX_CHARS);
  const cancel = textArg(call.input, "cancel_id", settings.JOB_MAX_CHARS);
  const fetch = textArg(call.input, "fetch_id", settings.JOB_MAX_CHARS);
  const listing = boolArg(call.input, "list", false);
  if ([path !== "", cancel !== "", fetch !== "", listing].filter(Boolean).length !== 1) throw invalid("provide exactly one of: path (render order), list, cancel_id, fetch_id");
  const operation: string[] = [CLIENT_OPERATIONS.render];
  if (listing) {
    operation.push(CLIENT_FLAGS.list);
    if (boolArg(call.input, "all", false)) operation.push(CLIENT_FLAGS.all);
    const waitS = intArg(call.input, "wait_s", null, 0, settings.WAIT_MAX_S);
    if (waitS !== null) operation.push(CLIENT_FLAGS.wait, String(waitS));
  } else if (cancel !== "") {
    operation.push(CLIENT_FLAGS.cancel, pathArg(cancel, "cancel_id"));
  } else if (fetch !== "") {
    const target = serverPath(textArg(call.input, "target_dir", settings.TEXT_MAX_CHARS, true), "target_dir", "write", call.runtime.env, call.ctx.cwd);
    operation.push(CLIENT_FLAGS.fetch, pathArg(fetch, "fetch_id"), CLIENT_FLAGS.target, target);
  } else {
    operation.push(pathArg(path, "path"), ...renderOptions(call));
  }
  operation.push(...profileArgs(call.input, call.runtime));
  return outcome(call, await runVm(call, operation, settings.RENDER_TIMEOUT_S), "render");
}

// --- Arkusz, podgląd i profil ---
/**
 * Bieżący arkusz podglądu: zapis PNG do `target` (`--do`) albo sam JSON stanu (`--stan`), dokładnie
 * jedno; opcjonalnie `--plik` i `--czekaj`.
 */
async function toolSheet(call: Call): Promise<Outcome> {
  const { settings } = call.runtime;
  const state = boolArg(call.input, "state", false);
  const target = textArg(call.input, "target", settings.TEXT_MAX_CHARS);
  if (state === (target !== "")) throw invalid("provide exactly one of: target (sheet file, --do) or state=true (JSON only, --stan)");
  const operation = state
    ? [CLIENT_OPERATIONS.sheet, CLIENT_FLAGS.state]
    : [CLIENT_OPERATIONS.sheet, CLIENT_FLAGS.target, serverPath(target, "target", "write", call.runtime.env, call.ctx.cwd)];
  const file = textArg(call.input, "file", settings.TEXT_MAX_CHARS);
  if (file !== "") operation.push(CLIENT_FLAGS.file, pathArg(file, "file"));
  const waitS = intArg(call.input, "wait_s", null, 0, settings.SHEET_WAIT_MAX_S);
  if (waitS !== null) operation.push(CLIENT_FLAGS.wait, String(waitS));
  operation.push(...profileArgs(call.input, call.runtime));
  return outcome(call, await runVm(call, operation, (waitS ?? settings.SHEET_WAIT_DEFAULT_S) + settings.SHEET_MARGIN_S), "sheet");
}

/** Tunel SSH i adres noVNC podglądu sandboxa. */
async function toolPreview(call: Call): Promise<Outcome> {
  const operation = [CLIENT_OPERATIONS.preview, ...profileArgs(call.input, call.runtime)];
  return outcome(call, await runVm(call, operation, call.runtime.settings.SHORT_TIMEOUT_S), "preview");
}

/** Zmiana narzędzia głównego sandboxa: `zmien-profil <nowy> [--profil bieżący]`. */
async function toolProfile(call: Call): Promise<Outcome> {
  const { settings } = call.runtime;
  const next = textArg(call.input, "new_profile", settings.PROFILE_MAX_CHARS, true);
  const value = STUDIO_PROFILES[next];
  if (value === undefined) throw invalid("field new_profile accepts only: " + Object.keys(STUDIO_PROFILES).join(", ") + "; got " + JSON.stringify(next));
  const operation = [CLIENT_OPERATIONS.changeProfile, value, ...profileArgs(call.input, call.runtime)];
  return outcome(call, await runVm(call, operation, settings.RUN_TIMEOUT_S), "profile");
}

export { renderOptions, toolRender, toolSheet, toolPreview, toolProfile };
