// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0

import { randomBytes } from "node:crypto";
import { closeSync, existsSync, lstatSync, openSync, readdirSync, readSync } from "node:fs";
import { basename, dirname, extname, join } from "node:path";
import { ArchiveError, copyTree, listTree, relativeParts } from "../archive.ts";
import type { ArchiveLimits, CopyResult } from "../archive.ts";
import { RENDER_FORMATS, RENDER_QUALITY } from "../names.ts";
import type { RenderOptions, RenderRequest } from "../requests.ts";
import { MEGABYTE } from "./settings.ts";
import { fetchArchive, unpackInto } from "./studio-files.ts";
import { checked, discard, ensureDirectory, mountSpec, readExchange, readJson, runtime, StudioError, userArguments, writeJson } from "./studio-host.ts";
import type { StudioRun } from "./studio-host.ts";
import { imageTag } from "./studio-image.ts";
import { brokerProfile, removeContainer } from "./studio-session.ts";
import type { Session } from "./studio-session.ts";
import { words } from "./studio-settings.ts";

type RenderKind = "blend" | "hyperframes" | "melt";

/** Wpis rejestru renderów (plik `zadanie.json` w katalogu renderu); czasy w sekundach epoki. */
interface RenderEntry {
  id: string;
  rodzaj: RenderKind;
  plik: string;
  nazwa: string;
  profil: string;
  projekt: string;
  zadanie: string;
  ustawienia: Record<string, unknown>;
  stan: string;
  od: number;
  start: number;
  koniec: number;
  komunikat: string;
  wyniki: string[];
  do_pobrania: boolean;
  wygasa: number;
  kontener: string;
  postep: Record<string, number>;
}

const FINAL_STATES = ["gotowe", "blad", "anulowane", "przerwane"];
const ENTRY_FILE = "zadanie.json";
const LOCK_DIRECTORY = ".blokada";
const STATE_LIMIT_BYTES = 65536;
const RENDER_ID = /^[0-9a-f]{12}$/;
const ALLOWED: Record<RenderKind, readonly string[]> = {
  blend: ["probki", "rozdzielczosc", "klatki", "format", "fps", "crf"],
  hyperframes: ["jakosc", "format", "fps"],
  melt: ["crf"],
};
const FORMATS: Partial<Record<RenderKind, readonly string[]>> = { blend: ["png", "exr"], hyperframes: RENDER_FORMATS.filter((format) => !["png", "exr"].includes(format)) };

function rendersDirectory(run: StudioRun): string {
  return ensureDirectory(join(run.root, "renders"));
}

function nowSeconds(run: StudioRun): number {
  return run.local.call.context.clock.now() / 1000;
}

function isFinal(entry: RenderEntry): boolean {
  return FINAL_STATES.includes(entry.stan);
}

function loadEntries(run: StudioRun): RenderEntry[] {
  const directory = rendersDirectory(run);
  const entries: RenderEntry[] = [];
  for (const id of readdirSync(directory)) {
    if (!RENDER_ID.test(id)) continue;
    const entry = readJson<RenderEntry>(join(directory, id, ENTRY_FILE));
    if (entry !== undefined && entry.id === id) entries.push(entry);
  }
  return entries.sort((left, right) => left.od - right.od);
}

function saveEntry(run: StudioRun, entry: RenderEntry): void {
  writeJson(join(rendersDirectory(run), entry.id, ENTRY_FILE), entry);
}

function fileStart(path: string): string {
  const descriptor = openSync(path, "r");
  try {
    const buffer = new Uint8Array(65536);
    return new TextDecoder().decode(buffer.subarray(0, readSync(descriptor, buffer, 0, buffer.byteLength, 0)));
  } finally {
    closeSync(descriptor);
  }
}

function isComposition(path: string): boolean {
  return existsSync(path) && lstatSync(path).isFile() && fileStart(path).includes("data-composition-id");
}

/** Rodzaj renderu i punkt wejścia (względem katalogu wejścia) jak w maszynach Danaco. */
function recognizeInput(directory: string, path: string): [RenderKind, string] {
  const target = join(directory, path);
  if (!existsSync(target)) throw new StudioError("nie ma w katalogu pracy: " + path);
  const stat = lstatSync(target);
  if (stat.isFile()) {
    const extension = extname(path).toLowerCase();
    if (extension === ".blend") return ["blend", path];
    if (extension === ".kdenlive" || extension === ".mlt") return ["melt", path];
    if ((extension === ".html" || extension === ".htm") && isComposition(target)) return ["hyperframes", dirname(path)];
    throw new StudioError("renderować można: plik .blend, projekt .kdenlive lub .mlt, kompozycję HyperFrames (index.html z data-composition-id)");
  }
  if (isComposition(join(target, "index.html"))) return ["hyperframes", path];
  const candidates = readdirSync(target).filter((name) => [".blend", ".kdenlive", ".mlt"].includes(extname(name).toLowerCase()) && lstatSync(join(target, name)).isFile()).sort();
  if (candidates.length === 1) return recognizeInput(directory, path + "/" + (candidates[0] ?? ""));
  throw new StudioError("w katalogu nie ma jednoznacznego wejścia renderu: wskaż plik .blend, .kdenlive, .mlt albo katalog kompozycji HyperFrames");
}

function inRange(value: number, lower: number, upper: number, name: string): number {
  if (!Number.isInteger(value) || value < lower || value > upper) throw new StudioError("niepoprawne ustawienie renderu: " + name + " poza zakresem " + lower + "-" + upper);
  return value;
}

/** Opcje żądania w nazwach ustawień maszyn Danaco; pola puste i `null` zostawiają wartość projektu. */
function rawSettings(options: RenderOptions): Record<string, string | number> {
  const raw: Record<string, string | number> = {};
  if (options.samples !== null) raw["probki"] = options.samples;
  if (options.resolution !== "") raw["rozdzielczosc"] = options.resolution;
  if (options.frames !== "") raw["klatki"] = options.frames;
  if (options.format !== "") raw["format"] = options.format;
  if (options.quality !== "") raw["jakosc"] = options.quality;
  if (options.fps !== null) raw["fps"] = options.fps;
  if (options.crf !== null) raw["crf"] = options.crf;
  return raw;
}

function checkSettings(run: StudioRun, kind: RenderKind, options: RenderOptions): Record<string, unknown> {
  const raw = rawSettings(options);
  const unknown = Object.keys(raw).filter((key) => !ALLOWED[kind].includes(key));
  if (unknown.length > 0) throw new StudioError("ustawienia renderu " + kind + ": dozwolone " + ALLOWED[kind].join(", ") + "; nieznane: " + unknown.join(", "));
  const s = run.settings;
  const result: Record<string, unknown> = {};
  if (raw["probki"] !== undefined) result["probki"] = inRange(Number(raw["probki"]), 1, s.RENDER_SAMPLES_MAX, "probki");
  if (raw["rozdzielczosc"] !== undefined) {
    const [width = "", height = ""] = String(raw["rozdzielczosc"]).toLowerCase().split("x");
    result["rozdzielczosc"] = [inRange(Number(width), s.RENDER_SIZE_MIN, s.RENDER_SIZE_MAX, "rozdzielczosc"), inRange(Number(height), s.RENDER_SIZE_MIN, s.RENDER_SIZE_MAX, "rozdzielczosc")];
  }
  if (raw["klatki"] !== undefined) {
    const [start = "", end = start] = String(raw["klatki"]).split("-");
    const range = [inRange(Number(start), 0, s.RENDER_FRAME_MAX, "klatki"), inRange(Number(end), 0, s.RENDER_FRAME_MAX, "klatki")];
    if ((range[0] ?? 0) > (range[1] ?? 0)) throw new StudioError("niepoprawne ustawienie renderu: klatki: początek po końcu");
    result["klatki"] = range;
  }
  if (raw["jakosc"] !== undefined) {
    if (!(RENDER_QUALITY as readonly string[]).includes(String(raw["jakosc"]))) throw new StudioError("niepoprawne ustawienie renderu: jakosc: " + RENDER_QUALITY.join(", "));
    result["jakosc"] = raw["jakosc"];
  }
  if (raw["format"] !== undefined) {
    const allowed = FORMATS[kind] ?? [];
    const format = String(raw["format"]).toLowerCase();
    if (!allowed.includes(format)) throw new StudioError("niepoprawne ustawienie renderu: format dla " + kind + ": " + allowed.join(", "));
    result["format"] = format;
  }
  if (raw["fps"] !== undefined) result["fps"] = inRange(Number(raw["fps"]), 1, s.RENDER_FPS_MAX, "fps");
  if (raw["crf"] !== undefined) result["crf"] = inRange(Number(raw["crf"]), 0, s.RENDER_CRF_MAX, "crf");
  return result;
}

function outputName(point: string): string {
  return basename(point, extname(point)).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40) || "render";
}

/** Polecenie renderu w kontenerze (ścieżki wejścia, wyników i stanu z konfiguracji); `threads` to limit wątków renderu. */
function renderCommand(run: StudioRun, kind: RenderKind, point: string, settings: Record<string, unknown>, name: string): string[] {
  const s = run.settings;
  const input = s.RENDER_INPUT_DIR + "/" + point;
  const output = s.RENDER_OUTPUT_DIR + "/" + name;
  if (kind === "blend") {
    const code = ["import bpy", "s = bpy.context.scene", "s.render.resolution_percentage = 100"];
    const size = settings["rozdzielczosc"] as number[] | undefined;
    const frames = settings["klatki"] as number[] | undefined;
    if (size !== undefined) code.push("s.render.resolution_x, s.render.resolution_y = " + size[0] + ", " + size[1]);
    if (settings["probki"] !== undefined) code.push("s.cycles.samples = " + String(settings["probki"]) + " if s.render.engine == 'CYCLES' else s.cycles.samples");
    if (frames !== undefined) code.push("s.frame_start, s.frame_end = " + frames[0] + ", " + frames[1]);
    code.push("s.cycles.device = 'CPU'", "open('" + s.RENDER_STATE_DIR + "/fps', 'w').write(str(s.render.fps / s.render.fps_base))", "print('ZAKRES', s.frame_start, s.frame_end, flush=True)");
    const exr = settings["format"] === "exr";
    return [
      "blender", "-b", input, "--factory-startup", "-noaudio", "--python-exit-code", "1", "-t", String(s.RENDER_THREADS), "--python-expr", code.join("; "),
      "-o", output + "/klatka_####", "-F", exr ? "OPEN_EXR" : "PNG",
      ...(exr ? ["--python-expr", "import bpy; bpy.context.scene.render.image_settings.color_depth = '16'"] : []),
      "-a", "--", "--cycles-device", "CPU",
    ];
  }
  if (kind === "hyperframes") {
    const quality = typeof settings["jakosc"] === "string" ? settings["jakosc"] : RENDER_QUALITY[RENDER_QUALITY.length - 1] ?? "";
    const format = typeof settings["format"] === "string" ? settings["format"] : FORMATS.hyperframes?.[0] ?? "";
    return [
      "hyperframes", "render", input, "-o", output + "." + format, "-q", quality, "-w", String(Math.min(s.RENDER_COMPOSITION_WORKERS, s.RENDER_THREADS)), "--quiet",
      ...(settings["fps"] === undefined ? [] : ["-f", String(settings["fps"])]),
    ];
  }
  return ["melt", "-progress", input, "-consumer", "avformat:" + output + ".mp4", "vcodec=libx264", "crf=" + String(settings["crf"] ?? s.RENDER_MELT_CRF), "preset=medium", "acodec=aac", "threads=" + s.RENDER_THREADS];
}

/** Zlecenie dla programu `studio-sesja render` (plik tylko do odczytu w kontenerze renderu). */
function renderOrder(run: StudioRun, kind: RenderKind, point: string, settings: Record<string, unknown>, name: string): Record<string, unknown> {
  const s = run.settings;
  const frames = s.RENDER_OUTPUT_DIR + "/" + name;
  const compose = kind === "blend" && settings["format"] !== "exr";
  return {
    polecenie: renderCommand(run, kind, point, settings, name),
    priorytet: words(s.RENDER_PRIORITY),
    wyniki: s.RENDER_OUTPUT_DIR,
    stan: s.RENDER_STATE_DIR,
    blokada: s.RENDER_LOCK_DIR,
    maks_s: s.RENDER_MAX_S,
    nazwa: name,
    katalog: kind === "blend" ? frames : "",
    skladanie: compose ? { katalog: frames, plik: frames + ".mp4", fps: settings["fps"] ?? null, fps_plik: s.RENDER_STATE_DIR + "/fps", fps_domyslne: s.RENDER_FPS, crf: settings["crf"] ?? s.RENDER_VIDEO_CRF, watki: s.RENDER_THREADS } : null,
  };
}

async function renderRunArgs(run: StudioRun, entry: RenderEntry, image: string): Promise<string[]> {
  const s = run.settings;
  const directory = join(rendersDirectory(run), entry.id);
  const tmpfs = ":rw,mode=1777,size=" + s.TMPFS_MB + "m";
  return [
    "run", "-d", "--name", entry.kontener,
    "--label", s.LABEL + ".stan=" + run.stateKey, "--label", s.LABEL + ".rola=render", "--label", s.LABEL + ".render=" + entry.id,
    ...(s.INIT ? ["--init"] : []),
    ...(s.READ_ONLY ? ["--read-only"] : []),
    ...(await userArguments(run)),
    "--network", "none",
    "--cpu-shares", String(s.RENDER_CPU_SHARES),
    ...(s.RENDER_CPUS > 0 ? ["--cpus", String(s.RENDER_CPUS)] : []),
    ...(s.MEMORY_MB > 0 ? ["--memory", s.MEMORY_MB + "m"] : []),
    "--tmpfs", s.TMP_DIR + tmpfs, "--tmpfs", s.HOME_DIR + tmpfs,
    "--mount", mountSpec(join(directory, "wejscie"), s.RENDER_INPUT_DIR, true),
    "--mount", mountSpec(join(directory, "wyniki"), s.RENDER_OUTPUT_DIR, false),
    "--mount", mountSpec(join(directory, "stan"), s.RENDER_STATE_DIR, false),
    "--mount", mountSpec(join(directory, "zlecenie.json"), s.RENDER_ORDER_FILE, true),
    "--mount", mountSpec(ensureDirectory(join(rendersDirectory(run), LOCK_DIRECTORY)), s.RENDER_LOCK_DIR, false),
    "-e", "HOME=" + s.HOME_DIR, "-e", "TMPDIR=" + s.TMP_DIR, "-e", "LANG=" + s.LANG, "-e", "DANACO_STUDIO_RENDER=1",
    "-w", s.RENDER_OUTPUT_DIR,
    image, s.PROGRAM_PATH, "render", s.RENDER_ORDER_FILE,
  ];
}

function deliveryTarget(run: StudioRun, entry: RenderEntry): string | null {
  const target = join(entry.projekt, run.settings.RENDER_DIRECTORY, "render-" + entry.id);
  try {
    return run.local.call.context.guard.check("write", target, run.local.call.context.cwd);
  } catch {
    return null;
  }
}

/** Zlecenie renderu: wejście z katalogu pracy sesji trafia do rejestru, a osobny kontener renderuje je po zwolnieniu blokady renderu. */
async function orderRender(run: StudioRun, session: Session, request: Extract<RenderRequest, { mode: "order" }>): Promise<Record<string, unknown>> {
  const s = run.settings;
  const stripped = request.path.trim().replace(new RegExp("^" + s.WORK_DIR.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "/"), "").replace(/^\.\//, "");
  let path: string;
  try {
    path = relativeParts(stripped).join("/");
  } catch (error) {
    throw new StudioError("niedozwolona ścieżka: " + (error instanceof Error ? error.message : String(error)));
  }
  await refreshRenders(run);
  const active = loadEntries(run).filter((entry) => !isFinal(entry));
  if (active.length >= s.RENDER_MAX_ACTIVE) throw new StudioError("na tym hoście są już " + active.length + " aktywne rendery — poczekaj na koniec albo anuluj jeden (DANACO_VM_LOCAL_STUDIO_RENDER_MAX_ACTIVE)");
  const id = randomBytes(6).toString("hex");
  const directory = ensureDirectory(join(rendersDirectory(run), id));
  for (const part of ["wejscie", "wyniki", "stan"]) ensureDirectory(join(directory, part));
  const image = session.record.obraz || imageTag(s);
  const limits = { maxBytes: s.RENDER_INPUT_MAX_MB * MEGABYTE, maxFiles: s.RESULTS_MAX_FILES };
  let entry: RenderEntry;
  try {
    run.local.call.progress("pakowanie wejścia renderu w sandboxie");
    const { file } = await fetchArchive(run, session, [path], s.RENDER_INPUT_MAX_MB);
    await unpackInto(file, join(directory, "wejscie"), limits, false, "wejście renderu");
    const [kind, point] = recognizeInput(join(directory, "wejscie"), path);
    const settings = checkSettings(run, kind, request.options);
    const name = outputName(point);
    writeJson(join(directory, "zlecenie.json"), renderOrder(run, kind, point, settings, name), 0o644);
    entry = {
      id, rodzaj: kind, plik: point, nazwa: name, profil: brokerProfile(session.record.profil), projekt: session.record.projekt, zadanie: session.record.zadanie,
      ustawienia: settings, stan: "w kolejce", od: nowSeconds(run), start: 0, koniec: 0, komunikat: "", wyniki: [], do_pobrania: false, wygasa: 0,
      kontener: s.NAME_PREFIX + "-" + run.stateKey.slice(0, 8) + "-render-" + id, postep: {},
    };
    saveEntry(run, entry);
    await checked(run, await renderRunArgs(run, entry, image), "start kontenera renderu");
  } catch (error) {
    await discard(run, directory, image);
    throw error;
  }
  const target = deliveryTarget(run, entry);
  return { ...describe(run, entry, loadEntries(run)), katalog_wynikow: target === null ? null : dirname(target), dostarczenie: target === null ? "pobranie" : "projekt" };
}

/** Stan zapisany przez program renderu w katalogu stanu kontenera (plik kontenera czytany bez podążania za dowiązaniem). */
function containerState(run: StudioRun, entry: RenderEntry): Record<string, unknown> {
  try {
    const data = readExchange(join(rendersDirectory(run), entry.id, "stan", "stan.json"), STATE_LIMIT_BYTES);
    const value: unknown = JSON.parse(new TextDecoder().decode(data));
    return typeof value === "object" && value !== null ? (value as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

function countFrames(directory: string): number {
  try {
    return readdirSync(directory).filter((name) => /^klatka_\d+\.(png|exr)$/.test(name)).length;
  } catch {
    return 0;
  }
}

/** Postęp z końca dziennika kontenera: Blender (`ZAKRES`, `Fra:`, zapisane klatki), HyperFrames (ślad JSON) i melt (`percentage`). */
function progressOf(run: StudioRun, entry: RenderEntry, log: string): Record<string, number> {
  const elapsed = Math.max(0, nowSeconds(run) - entry.start);
  let percent: number | null = null;
  const result: Record<string, number> = {};
  if (entry.rodzaj === "blend") {
    const range = [...log.matchAll(/ZAKRES (\d+) (\d+)/g)].pop();
    const frame = [...log.matchAll(/Fra:\s*(\d+)/g)].pop();
    const saved = countFrames(join(rendersDirectory(run), entry.id, "wyniki", entry.nazwa));
    if (frame !== undefined) result["klatka"] = Number(frame[1]);
    if (range !== undefined) {
      const total = Number(range[2]) - Number(range[1]) + 1;
      result["z_klatek"] = total;
      result["zrobione_klatki"] = saved;
      if (total > 0) percent = (100 * saved) / total;
    }
  } else if (entry.rodzaj === "hyperframes") {
    const done = [...log.matchAll(/"framesCompleted":(\d+)/g)].pop();
    const total = [...log.matchAll(/"totalFrames":(\d+)/g)].pop();
    if (done !== undefined && total !== undefined && Number(total[1]) > 0) {
      result["klatka"] = Number(done[1]);
      result["z_klatek"] = Number(total[1]);
      percent = (100 * Number(done[1])) / Number(total[1]);
    }
  } else {
    const found = [...log.matchAll(/percentage:\s*(\d+)/g)].pop();
    if (found !== undefined) percent = Number(found[1]);
  }
  if (percent !== null) {
    result["procent"] = Math.round(percent * 10) / 10;
    if (percent >= 1) result["pozostalo_s"] = Math.round((elapsed * (100 - percent)) / percent);
  }
  return result;
}

function exitCodeOf(status: string): number | null {
  const match = /exited \((-?\d+)\)/i.exec(status);
  return match === null ? null : Number(match[1]);
}

/** Kopia wyników renderu plik po pliku z kontrolą nazw i limitów; odrzucenie jest błędem studia. */
function copyResults(source: string, target: string, limits: ArchiveLimits, overwrite: boolean): CopyResult {
  try {
    return copyTree(source, target, limits, overwrite);
  } catch (error) {
    if (error instanceof ArchiveError) throw new StudioError("wyniki renderu odrzucone: " + error.message);
    throw error;
  }
}

/** Wyniki zakończonego renderu: do `<projekt>/<RENDER_DIRECTORY>/render-<id>` albo zostają w rejestrze do odbioru. */
async function deliver(run: StudioRun, entry: RenderEntry): Promise<void> {
  const s = run.settings;
  const results = join(rendersDirectory(run), entry.id, "wyniki");
  const limits = { maxBytes: s.RENDER_RESULTS_MAX_MB * MEGABYTE, maxFiles: s.RESULTS_MAX_FILES };
  let listed: ReturnType<typeof listTree>;
  try {
    listed = listTree(results, limits);
  } catch (error) {
    entry.stan = "blad";
    entry.komunikat = "wyniki odrzucone: " + (error instanceof ArchiveError ? error.message : String(error));
    return;
  }
  if (listed.files === 0) {
    entry.stan = "blad";
    entry.komunikat = "render zakończył się, ale nie zostawił żadnych plików";
    return;
  }
  const names = [...listed.names].sort();
  const target = deliveryTarget(run, entry);
  let reason = target === null ? "zapis w projekcie niedozwolony" : "";
  if (target !== null) {
    try {
      copyResults(results, target, limits, false);
    } catch (error) {
      reason = error instanceof Error ? error.message : String(error);
    }
  }
  entry.stan = "gotowe";
  if (target !== null && reason === "") {
    entry.wyniki = names.map((name) => join(target, name));
    entry.komunikat = (entry.komunikat === "" ? "" : entry.komunikat + "; ") + "wyniki w " + target;
    return;
  }
  entry.do_pobrania = true;
  entry.wygasa = nowSeconds(run) + s.RENDER_KEEP_S;
  entry.wyniki = names;
  entry.komunikat = "zapis do projektu się nie udał (" + reason + "); wyniki czekają na odbiór przez " + Math.max(1, Math.floor(s.RENDER_KEEP_S / 3600)) + " h: Render z fetch_id " + entry.id;
}

async function finish(run: StudioRun, entry: RenderEntry, status: string): Promise<void> {
  const state = containerState(run, entry);
  const code = typeof state["kod"] === "number" ? state["kod"] : exitCodeOf(status);
  entry.start = typeof state["start"] === "number" ? state["start"] : entry.start;
  const reported = typeof state["koniec"] === "number" ? state["koniec"] : 0;
  entry.koniec = reported > 0 && reported <= nowSeconds(run) ? reported : nowSeconds(run);
  entry.komunikat = typeof state["komunikat"] === "string" ? state["komunikat"] : "";
  if (code === 0) await deliver(run, entry);
  else {
    const logs = await runtime(run, ["logs", "--tail", String(run.settings.LOG_LINES), entry.kontener]);
    const last = (logs.stdout + logs.stderr).trim().split("\n").slice(-3).join(" | ");
    entry.stan = "blad";
    entry.komunikat = [entry.komunikat, "kod " + String(code ?? "?"), last].filter((part) => part !== "").join("; ").slice(0, 600);
  }
  if (entry.stan === "gotowe") entry.postep = { ...entry.postep, procent: 100, pozostalo_s: 0 };
}

/** Odświeża rejestr: postęp trwających, dostarczenie zakończonych i porządek wpisów przedawnionych. */
async function refreshRenders(run: StudioRun): Promise<void> {
  const entries = loadEntries(run);
  const open = entries.filter((entry) => !isFinal(entry));
  const image = imageTag(run.settings);
  if (open.length > 0) {
    const listing = await checked(run, ["ps", "-a", "--filter", "label=" + run.settings.LABEL + ".stan=" + run.stateKey, "--filter", "label=" + run.settings.LABEL + ".rola=render", "--format", "{{.Names}}\t{{.State}}\t{{.Status}}"], "wykaz renderów");
    const states = new Map(listing.stdout.split("\n").map((line) => line.trim().split("\t")).filter((parts) => (parts[0] ?? "") !== "").map((parts) => [parts[0] ?? "", { state: (parts[1] ?? "").toLowerCase(), status: parts[2] ?? "" }]));
    for (const entry of open) {
      const found = states.get(entry.kontener);
      if (found === undefined) {
        Object.assign(entry, { stan: "przerwane", komunikat: "kontener renderu zniknął przed końcem pracy", koniec: nowSeconds(run) });
      } else if (found.state === "running" || found.state === "created") {
        const state = containerState(run, entry);
        if (state["stan"] === "trwa") {
          entry.stan = "trwa";
          entry.start = typeof state["start"] === "number" ? state["start"] : entry.start;
          const logs = await runtime(run, ["logs", "--tail", String(run.settings.LOG_LINES), entry.kontener]);
          entry.postep = progressOf(run, entry, logs.stdout + "\n" + logs.stderr);
        }
        saveEntry(run, entry);
        continue;
      } else {
        await finish(run, entry, found.status);
        await removeContainer(run, entry.kontener);
      }
      saveEntry(run, entry);
      await discard(run, join(rendersDirectory(run), entry.id, "wejscie"), image);
      if (!entry.do_pobrania) await discard(run, join(rendersDirectory(run), entry.id, "wyniki"), image);
    }
  }
  const now = nowSeconds(run);
  for (const entry of entries.filter((item) => isFinal(item) && ((item.do_pobrania && item.wygasa < now) || now - item.koniec > run.settings.RENDER_RETENTION_S))) {
    await discard(run, join(rendersDirectory(run), entry.id), image);
  }
}

function iso(seconds: number): string {
  return new Date(seconds * 1000).toISOString().replace(/\.\d+Z$/, "Z");
}

/** Opis wpisu w kształcie odpowiedzi maszyn Danaco (`render-lista`). */
function describe(run: StudioRun, entry: RenderEntry, entries: readonly RenderEntry[]): Record<string, unknown> {
  const now = nowSeconds(run);
  const waiting = entries.filter((item) => item.stan === "w kolejce");
  const position = waiting.findIndex((item) => item.id === entry.id);
  return {
    id: entry.id,
    profil: entry.profil,
    plik: entry.plik,
    rodzaj: entry.rodzaj,
    stan: entry.stan,
    ustawienia: entry.ustawienia,
    zgloszono_s_temu: Math.floor(now - entry.od),
    ...(isFinal(entry) ? {} : { w_kolejce_od_s: Math.floor(now - entry.od) }),
    ...(position >= 0 ? { pozycja_w_kolejce: position + 1 } : {}),
    ...(entry.start > 0 ? { trwa_s: Math.floor((entry.koniec > 0 ? entry.koniec : now) - entry.start) } : {}),
    ...(isFinal(entry) && entry.koniec > 0 ? { zakonczono: iso(entry.koniec), zakonczono_s_temu: Math.floor(now - entry.koniec) } : {}),
    ...(Object.keys(entry.postep).length === 0 ? {} : { postep: entry.postep }),
    ...(entry.komunikat === "" ? {} : { komunikat: entry.komunikat }),
    ...(entry.wyniki.length === 0 ? {} : { wyniki: entry.wyniki, wyniki_razem: entry.wyniki.length }),
    ...(entry.do_pobrania ? { do_pobrania: true, wygasa: iso(entry.wygasa) } : {}),
  };
}

function visible(run: StudioRun, entry: RenderEntry, all: boolean): boolean {
  if (all || !isFinal(entry) || entry.do_pobrania) return true;
  return nowSeconds(run) - entry.koniec <= run.settings.RENDER_HIDE_S;
}

function listRenders(run: StudioRun, all: boolean): Record<string, unknown>[] {
  const entries = loadEntries(run);
  return entries.filter((entry) => visible(run, entry, all)).map((entry) => describe(run, entry, entries));
}

function renderLoad(run: StudioRun): Record<string, unknown> {
  const entries = loadEntries(run);
  return { trwa: entries.filter((entry) => entry.stan === "trwa").length, w_kolejce: entries.filter((entry) => entry.stan === "w kolejce").length, rownolegle: 1 };
}

function findEntry(run: StudioRun, id: string): RenderEntry {
  const entry = RENDER_ID.test(id) ? loadEntries(run).find((item) => item.id === id) : undefined;
  if (entry === undefined) throw new StudioError("nie ma renderu " + id + " w formie lokalnej tego hosta");
  return entry;
}

async function cancelRender(run: StudioRun, id: string): Promise<Record<string, unknown>> {
  await refreshRenders(run);
  const entry = findEntry(run, id);
  if (isFinal(entry)) return describe(run, entry, loadEntries(run));
  const waiting = entry.stan === "w kolejce";
  await removeContainer(run, entry.kontener);
  Object.assign(entry, { stan: "anulowane", komunikat: waiting ? "anulowane w kolejce" : "anulowane podczas renderu", koniec: nowSeconds(run) });
  saveEntry(run, entry);
  const image = imageTag(run.settings);
  await discard(run, join(rendersDirectory(run), entry.id, "wejscie"), image);
  await discard(run, join(rendersDirectory(run), entry.id, "wyniki"), image);
  return describe(run, entry, loadEntries(run));
}

/** Odbiór wyniku zostawionego w rejestrze do `<targetDir>/render-<id>`. */
async function fetchRender(run: StudioRun, id: string, targetDir: string): Promise<Record<string, unknown>> {
  await refreshRenders(run);
  const entry = findEntry(run, id);
  if (!entry.do_pobrania) throw new StudioError(entry.stan === "gotowe" ? "wyniki renderu " + id + " są już w projekcie: " + (entry.wyniki[0] ?? "") : "render " + id + " nie ma wyników do odbioru (stan: " + entry.stan + ")");
  const limits = { maxBytes: run.settings.RENDER_RESULTS_MAX_MB * MEGABYTE, maxFiles: run.settings.RESULTS_MAX_FILES };
  const target = join(targetDir, "render-" + id);
  const copied = copyResults(join(rendersDirectory(run), entry.id, "wyniki"), target, limits, true);
  return { render: id, plikow: copied.files, bajtow: copied.size, katalog: target, pominiete: copied.skipped.slice(0, run.settings.SKIPPED_MAX) };
}

/** Render w czterech trybach: zlecenie z sesji, wykaz, anulowanie i odbiór (trzy ostatnie bez sesji). */
async function renderOperation(run: StudioRun, request: RenderRequest, session: () => Promise<Session>): Promise<unknown> {
  if (request.mode === "order") return orderRender(run, await session(), request);
  if (request.mode === "cancel") return cancelRender(run, request.id);
  if (request.mode === "fetch") return fetchRender(run, request.id, request.targetDir);
  await refreshRenders(run);
  return { rendery: listRenders(run, request.all) };
}

export { recognizeInput, checkSettings, renderCommand, renderOrder, refreshRenders, listRenders, renderLoad, renderOperation, progressOf };
export type { RenderEntry, RenderKind };
