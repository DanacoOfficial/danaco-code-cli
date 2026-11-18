// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł schematów narzędzi pul. Odpowiada za tabelę operacji jednej puli: tytuł, opis podstawowy,
// schemat wejścia z limitami z ustawień, adnotacje, skutki uboczne oraz opis w układzie kontraktu.

import type { JsonSchemaObject, JsonSchemaProperty, SideEffects, ToolAnnotations } from "../tool.ts";
import type { VmSettings } from "./config.ts";
import { ANDROID_PROFILES, GUI_POOLS, OPERATION_ORDER, OPERATIONS, POOL_SKILLS, RENDER_FORMATS, RENDER_QUALITY, STUDIO_PROFILES, namesOf } from "./names.ts";
import type { Operation, Pool } from "./names.ts";

// --- Opis jednej operacji ---
/** Opis operacji puli: tytuł, opis podstawowy, schemat wejścia, adnotacje i skutki uboczne. */
interface OperationSpec {
  title: string;
  base: string;
  schema: JsonSchemaObject;
  annotations: ToolAnnotations;
  sideEffects: SideEffects;
}

/** Adnotacje narzędzia tylko do odczytu. */
const READ_ONLY: ToolAnnotations = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false };
/** Adnotacje narzędzia zapisującego bez skutków nieodwracalnych. */
const WRITE: ToolAnnotations = { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false };
/** Adnotacje narzędzia o skutkach nieodwracalnych. */
const DESTRUCTIVE: ToolAnnotations = { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true };

/** Skutki uboczne operacji: odczyt bez pytania bramki, zapis plików albo wykonanie w maszynie. */
const SIDE_EFFECTS: Record<Operation, SideEffects> = {
  info: "read", status: "read", ui: "read", logcat: "read", preview: "read",
  upload: "write", get: "write", screenshot: "write", sheet: "write",
  start: "exec", stop: "exec", exec: "exec", input: "exec", install: "exec", run: "exec", render: "exec", profile: "exec",
};

// --- Schemat wejścia ---
/** Schemat wejścia: jeden płaski obiekt bez pól spoza `properties`. */
function schema(properties: Record<string, JsonSchemaProperty>, required?: string[]): JsonSchemaObject {
  const result: JsonSchemaObject = { type: "object", properties, additionalProperties: false };
  if (required !== undefined && required.length > 0) result.required = required;
  return result;
}

/** Pole `job`: identyfikator zadania klienta (`--zadanie`). */
function jobField(settings: VmSettings): JsonSchemaProperty {
  return {
    type: "string",
    maxLength: settings.JOB_MAX_CHARS,
    description: "Job identifier (--zadanie): a separate session. Defaults to the first " + settings.JOB_SESSION_CHARS + " characters of the Code CLI session id; for several studio sandboxes use <session8>-<name>. Pass the same value in every call of one piece of work.",
  };
}

/** Pole `profile` sandboxa studia. */
const PROFILE_STUDIO: JsonSchemaProperty = {
  type: "string",
  enum: Object.keys(STUDIO_PROFILES),
  description: "Sandbox profile: graphics, web, 3d, animation, video. Required at start; with several open sandboxes it selects the right one.",
};

/** Dokłada pole `job` przed pozostałymi polami. */
function withJob(settings: VmSettings, props: Record<string, JsonSchemaProperty>): Record<string, JsonSchemaProperty> {
  return { job: jobField(settings), ...props };
}

/** Pole tekstowe z opisem i limitem długości. */
function text(maxLength: number, description: string): JsonSchemaProperty {
  return { type: "string", maxLength, description };
}

/** Pole całkowite z zakresem i opisem. */
function integer(minimum: number, maximum: number, description: string): JsonSchemaProperty {
  return { type: "integer", minimum, maximum, description };
}

/** Pole logiczne z wartością domyślną false i opisem. */
function flag(description: string): JsonSchemaProperty {
  return { type: "boolean", default: false, description };
}

// --- Tabela operacji jednej puli ---
/** Opis powłoki `exec` dla puli. */
const SHELLS: Record<Pool, string> = {
  windows: "PowerShell (ssh) in C:\\praca",
  android: "device shell (root)",
  linux: "bash in /home/danaco/praca",
  "design-studio": "bash in /praca of the sandbox",
};

/** Operacje wspólne wszystkich pul: info, status, start, stop, exec, get, upload. */
function commonSpecs(pool: Pool, settings: VmSettings, profile: Record<string, JsonSchemaProperty>): Partial<Record<Operation, OperationSpec>> {
  const n = namesOf(pool);
  const studio = pool === "design-studio";
  const startProps: Record<string, JsonSchemaProperty> = { wait_s: integer(0, settings.WAIT_MAX_S, "Longest queue waiting time in seconds (--czekaj).") };
  let startRequired: string[] = [];
  if (pool === "android") startProps["profile"] = { type: "string", enum: Object.keys(ANDROID_PROFILES), description: "Device profile (default phone)." };
  if (studio) {
    startProps["profile"] = PROFILE_STUDIO;
    startProps["project"] = text(settings.TEXT_MAX_CHARS, "Project directory under /danaco-nexus/danaco-projects (visible in the sandbox as /projekt, read-only).");
    startRequired = ["profile", "project"];
  }
  const execProps: Record<string, JsonSchemaProperty> = {
    command: { type: "string", minLength: 1, maxLength: settings.COMMAND_MAX_CHARS, description: "Command: " + SHELLS[pool] + "." },
    timeout_s: integer(1, settings.EXEC_TIMEOUT_MAX_S, "Time limit of the command inside the machine in seconds (--czas)."),
  };
  if (pool === "windows") execProps["desktop"] = flag("Run in the desktop session window (--pulpit).");
  return {
    info: { title: "Machine description and skill", base: "Returns the description of pool " + pool + " and the machine skill (" + POOL_SKILLS[pool] + "). Reading the skill is mandatory before `" + n["start"] + "` and `" + n["exec"] + "` in a session.", schema: schema({ include_skill: { type: "boolean", default: true, description: "Whether to include SKILL.md. Default true." } }), annotations: READ_ONLY, sideEffects: SIDE_EFFECTS.info },
    status: { title: "Pool state", base: "Pool state: slots, sessions, queue, template, free space (danaco-vm stan). Does not start a machine.", schema: schema(withJob(settings, profile)), annotations: READ_ONLY, sideEffects: SIDE_EFFECTS.status },
    start: { title: "Session start", base: "Session from a clean template (danaco-vm start); waits in the queue when slots are taken. Holds a slot until stop.", schema: schema(withJob(settings, startProps), startRequired), annotations: WRITE, sideEffects: SIDE_EFFECTS.start },
    stop: { title: "Session end", base: "Ends the session: the machine and all its data disappear. Fetch results first (`" + n["get"] + "`).", schema: schema(withJob(settings, profile)), annotations: DESTRUCTIVE, sideEffects: SIDE_EFFECTS.stop },
    exec: { title: "Command in the machine", base: "Runs a command in the machine: " + SHELLS[pool] + ". Returns the exit code and output.", schema: schema(withJob(settings, { ...execProps, ...profile }), ["command"]), annotations: DESTRUCTIVE, sideEffects: SIDE_EFFECTS.exec },
    get: { title: "Fetch results", base: "Fetches files from the machine work directory (relative paths) into a target directory (danaco-vm pobierz). Run before `" + n["stop"] + "`.", schema: schema(withJob(settings, { paths: { type: "array", minItems: 1, maxItems: settings.PATHS_MAX, items: { type: "string", minLength: 1 }, description: "Paths relative to the machine work directory (a star is allowed in the name)." } as JsonSchemaProperty, target_dir: text(settings.TEXT_MAX_CHARS, "Target directory on the server (--do)."), ...profile }), ["paths", "target_dir"]), annotations: WRITE, sideEffects: SIDE_EFFECTS.get },
    upload: { title: "Send files to the machine", base: "Sends the content of a server directory into the machine work directory (danaco-vm przeslij; without symlinks). Pairs with `" + n["get"] + "`.", schema: schema(withJob(settings, { source_dir: text(settings.TEXT_MAX_CHARS, "Server directory to send."), replace: flag("Mirror copy (--zastap)."), ...profile }), ["source_dir"]), annotations: WRITE, sideEffects: SIDE_EFFECTS.upload },
  };
}

/** Operacje ekranu: zrzut i wejście (pule z ekranem). */
function screenSpecs(pool: Pool, settings: VmSettings, profile: Record<string, JsonSchemaProperty>): Partial<Record<Operation, OperationSpec>> {
  if (!GUI_POOLS.includes(pool)) return {};
  const actions = pool === "android"
    ? "Actions: {action: tap, x, y} | {action: swipe, x, y, x2, y2} | {action: type, text (ASCII)} | {action: key, key: wstecz|home|enter}."
    : "Actions: {action: move, x, y} | {action: click, button: 1|3} | {action: type, text} | {action: paste, text} | {action: key, key} | {action: pause, seconds}.";
  return {
    screenshot: { title: "Screenshot", base: "Machine screenshot (danaco-vm ekran) saved to a PNG file and returned as an image.", schema: schema(withJob(settings, { path: text(settings.TEXT_MAX_CHARS, "PNG file to write. Defaults to a file in $TMPDIR."), ...profile })), annotations: WRITE, sideEffects: SIDE_EFFECTS.screenshot },
    input: { title: "Mouse, keyboard, touch", base: "Input on the machine screen. " + actions, schema: schema(withJob(settings, { actions: { type: "array", minItems: 1, maxItems: settings.ACTIONS_MAX, items: { type: "object" }, description: actions } as JsonSchemaProperty, ...profile }), ["actions"]), annotations: WRITE, sideEffects: SIDE_EFFECTS.input },
  };
}

/** Operacje emulatora android: install, run, ui, logcat. */
function androidSpecs(pool: Pool, settings: VmSettings): Partial<Record<Operation, OperationSpec>> {
  if (pool !== "android") return {};
  const n = namesOf(pool);
  return {
    install: { title: "APK/AAB installation", base: "Installs an APK or AAB file from the directory sent by `" + n["upload"] + "` (danaco-vm instaluj).", schema: schema(withJob(settings, { file: text(settings.TEXT_MAX_CHARS, "Name of the .apk or .aab file from the directory sent by `" + n["upload"] + "`.") }), ["file"]), annotations: WRITE, sideEffects: SIDE_EFFECTS.install },
    run: { title: "Application launch", base: "Launches an application (danaco-vm uruchom).", schema: schema(withJob(settings, { package: text(settings.PACKAGE_MAX_CHARS, "Package name."), activity: text(settings.PACKAGE_MAX_CHARS, "Activity; defaults to the launcher activity.") }), ["package"]), annotations: WRITE, sideEffects: SIDE_EFFECTS.run },
    ui: { title: "Interface tree", base: "Interface elements with centre coordinates for `" + n["input"] + "` (danaco-vm ui).", schema: schema(withJob(settings, {})), annotations: READ_ONLY, sideEffects: SIDE_EFFECTS.ui },
    logcat: { title: "Logcat journal", base: "Journal and crash buffer (danaco-vm logcat).", schema: schema(withJob(settings, { package: text(settings.PACKAGE_MAX_CHARS, "Narrows to one package."), lines: integer(1, settings.LOGCAT_LINES_MAX, "Number of lines (--linie)."), filter: text(settings.FILTER_MAX_CHARS, "Logcat tags, e.g. 'flutter:V *:S' (--filtr).") })), annotations: READ_ONLY, sideEffects: SIDE_EFFECTS.logcat },
  };
}

/** Operacje sandboxa studia: render, sheet, preview, profile. */
function studioSpecs(pool: Pool, settings: VmSettings, profile: Record<string, JsonSchemaProperty>): Partial<Record<Operation, OperationSpec>> {
  if (pool !== "design-studio") return {};
  const n = namesOf(pool);
  return {
    render: { title: "Final render", base: "Final render outside the slot (danaco-vm renderuj): order (path), list, cancel_id or fetch_id with target_dir; exactly one mode. .blend options: samples, resolution WxH, frames A-B, format png|exr, fps, crf; HyperFrames: quality draft|looks|delivery, format mp4|webm|mov, fps; .kdenlive: crf.", schema: schema(withJob(settings, {
      path: text(settings.TEXT_MAX_CHARS, "File or directory in /praca to render."),
      list: flag("List of the account renders (--lista)."),
      all: flag("With list: also older ones (--wszystkie)."),
      wait_s: integer(0, settings.WAIT_MAX_S, "With list: waiting for completion (--czekaj)."),
      cancel_id: text(settings.JOB_MAX_CHARS, "Render identifier to cancel."),
      fetch_id: text(settings.JOB_MAX_CHARS, "Render identifier to fetch (with target_dir)."),
      target_dir: text(settings.TEXT_MAX_CHARS, "Target directory of the fetch (--do)."),
      samples: integer(1, settings.SAMPLES_MAX, "Samples (--probki)."),
      resolution: text(settings.RESOLUTION_MAX_CHARS, "Resolution WxH."),
      frames: text(settings.FRAMES_MAX_CHARS, "Frame range A-B."),
      format: { type: "string", enum: [...RENDER_FORMATS], description: "Output format." },
      quality: { type: "string", enum: [...RENDER_QUALITY], description: "HyperFrames quality (--jakosc)." },
      fps: integer(1, settings.FPS_MAX, "Frames per second. Default none (project value)."),
      crf: integer(0, settings.CRF_MAX, "CRF quality factor from 0 to " + settings.CRF_MAX + " (lower is better). Default none (project value)."),
      ...profile,
    })), annotations: WRITE, sideEffects: SIDE_EFFECTS.render },
    sheet: { title: "Preview sheet", base: "Current preview sheet of the profile (danaco-vm arkusz): target writes PNG studio-arkusz-<id>.png into a directory or file and returns JSON (arkusz_id, ocena, plik); state=true returns JSON only. Viewing the sheet is required before `" + n["get"] + "`.", schema: schema(withJob(settings, {
      target: text(settings.TEXT_MAX_CHARS, "Directory or PNG file (--do)."),
      state: flag("JSON only, no file (--stan)."),
      file: text(settings.TEXT_MAX_CHARS, "Path relative to /praca: sheet of this file (--plik)."),
      wait_s: integer(0, settings.SHEET_WAIT_MAX_S, "Waiting for the sheet build (--czekaj)."),
      ...profile,
    })), annotations: WRITE, sideEffects: SIDE_EFFECTS.sheet },
    preview: { title: "Sandbox preview", base: "SSH tunnel and noVNC preview address (danaco-vm podglad).", schema: schema(withJob(settings, profile)), annotations: READ_ONLY, sideEffects: SIDE_EFFECTS.preview },
    profile: { title: "Profile change", base: "Changes the main tool within the sandbox kind; files in /praca stay (danaco-vm zmien-profil).", schema: schema(withJob(settings, { new_profile: PROFILE_STUDIO, ...profile }), ["new_profile"]), annotations: WRITE, sideEffects: SIDE_EFFECTS.profile },
  };
}

/** Tabela operacji jednej puli w kolejności wykazu narzędzi. */
function baseDefinitions(pool: Pool, settings: VmSettings): Map<Operation, OperationSpec> {
  const profile: Record<string, JsonSchemaProperty> = pool === "design-studio" ? { profile: PROFILE_STUDIO } : {};
  const all: Partial<Record<Operation, OperationSpec>> = { ...commonSpecs(pool, settings, profile), ...screenSpecs(pool, settings, profile), ...androidSpecs(pool, settings), ...studioSpecs(pool, settings, profile) };
  const result = new Map<Operation, OperationSpec>();
  for (const operation of OPERATION_ORDER) {
    const spec = all[operation];
    if (spec !== undefined && OPERATIONS[pool].includes(operation)) result.set(operation, spec);
  }
  return result;
}

// --- Opis narzędzia w układzie kontraktu ---
/** Pierwszy wiersz opisu i zdanie „Do NOT …” każdej operacji; `{nazwa}` to narzędzie tej puli. */
const GUIDES: Record<Operation, [string, string]> = {
  info: ["Returns the description of this pool's virtual machine and its skill; reading the skill is mandatory before {start} and {exec}.", "Do NOT use for operations on the machine; the other tools of this pool do that."],
  status: ["Shows the machine pool state: slots, sessions, queue, template and free space, without starting a machine.", "Do NOT use to start a session; {start} does that."],
  start: ["Starts a machine session from a clean template; with busy slots it waits in the queue.", "Do NOT use when the session is already running; {status} shows its state."],
  stop: ["Ends the session: the machine and all its data disappear for good.", "NEVER use before fetching results with {get}."],
  exec: ["Runs a command in the machine and returns the exit code and the command output.", "Do NOT use to send files; {upload} does that."],
  upload: ["Sends the content of a server directory into the machine work directory.", "Do NOT use to fetch results; {get} does that."],
  get: ["Fetches files from the machine work directory into a server directory; run before {stop}.", "Do NOT use after {stop}; the machine data no longer exist."],
  screenshot: ["Saves a machine screenshot to a PNG file and returns it as an image.", "Do NOT use to control the machine; {input} does that."],
  input: ["Sends mouse moves, keys or touch to the machine screen (list of up to 50 actions).", "Do NOT use for shell commands; {exec} does that."],
  install: ["Installs an APK or AAB file sent earlier with {upload}.", "Do NOT use to launch the application; {run} does that."],
  run: ["Launches an installed application on the device.", "Do NOT use to install a file; {install} does that."],
  ui: ["Returns device interface elements with centre coordinates for {input}.", "Do NOT use to read the journal; {logcat} does that."],
  logcat: ["Returns the device logcat journal and crash buffer, optionally for one package.", "Do NOT use to read interface elements; {ui} does that."],
  sheet: ["Returns the current preview sheet of the sandbox profile as a PNG file or the state alone as JSON.", "Do NOT use to fetch results; {get} does that and requires viewing the sheet."],
  render: ["Orders a final render outside the slot or lists, cancels and fetches ordered renders.", "Do NOT use for a working preview; {preview} does that."],
  preview: ["Returns the SSH tunnel and noVNC preview address of the sandbox.", "Do NOT use for the final render; {render} does that."],
  profile: ["Changes the main tool of the sandbox within its kind; files in /praca stay.", "Do NOT use to change the project; that requires a new {start}."],
};

/** Zasada wspólna wszystkich operacji: znaczenie pola `job`. */
const GUIDE_COMMON = "Field `job` selects the session; by default it is the first 8 characters of the Code CLI session id, and when working with several studio sandboxes pass the same `job` in every call.";

/** Zamienia `{operacja}` w tekście na nazwę narzędzia tej puli w odwróconych apostrofach. */
function fillRefs(template: string, pool: Pool): string {
  const names = namesOf(pool);
  return template.replace(/\{([a-z]+)\}/g, (match, key: string) => (names[key] !== undefined ? "`" + names[key] + "`" : match));
}

/**
 * Opis narzędzia w układzie kontraktu: pierwszy wiersz, `# Instructions` (opis podstawowy, zasada
 * `job`, dla start i exec wymóg odczytu skilla narzędziem Info), zdanie „Do NOT …”.
 */
function describeTool(pool: Pool, operation: Operation, base: string): string {
  const guide = GUIDES[operation];
  const points = [base.trim(), GUIDE_COMMON];
  if (operation === "start" || operation === "exec") points.push("Before the first use in a session read the machine skill with " + fillRefs("{info}", pool) + " (include_skill=true).");
  return fillRefs(guide[0], pool) + "\n\n# Instructions\n" + points.map((point) => "- " + point).join("\n") + "\n\n" + fillRefs(guide[1], pool);
}

export { SIDE_EFFECTS, READ_ONLY, WRITE, DESTRUCTIVE, GUIDES, GUIDE_COMMON, schema, baseDefinitions, describeTool, fillRefs };
export type { OperationSpec };
