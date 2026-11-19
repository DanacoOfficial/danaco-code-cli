// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0

import { cleanOutput, formatDuration, ToolError } from "../core/index.ts";
import type { ToolResult } from "../core/index.ts";
import { openSafety } from "../safety/index.ts";
import { clientValue, flagOf, invalid, listOf, numberOf, runClient, studioProfile, textOf } from "./call.ts";
import type { Call } from "./call.ts";
import { describePools, syncCatalog } from "./catalog.ts";
import { mergedOutput } from "./client.ts";
import type { ClientResult } from "./client.ts";
import { runCommand } from "./exec.ts";
import { idleLeftMs, idleStop } from "./idle.ts";
import { ANDROID_PROFILES, CLIENT_FLAGS, CLIENT_OPERATIONS, POOL_SKILLS, STUDIO_PROFILES, toolName } from "./names.ts";
import { clientOutcome, failure, isRecord, parseJson, shortHash, sizeText } from "./output.ts";
import type { Json } from "./output.ts";
import { findMachine, forgetMachine, loadState, machineKey, newMachine, updateState } from "./state.ts";
import { fetchPaths, uploadDirectory } from "./transfer.ts";

/** Liczba wierszy dziennika startu zachowywanych w wyniku. */
const START_LOG_LINES = 3;
/** Liczba niepobranych plików wymienianych w planie zatrzymania. */
const PLAN_SAMPLE = 12;

async function toolInfo(call: Call): Promise<ToolResult> {
  await syncCatalog(call.context, call.settings);
  return describePools(call.context, call.settings, [call.pool], { includeSkill: flagOf(call.input, "include_skill", true), section: textOf(call.input, "section") });
}

/** Odmawia operacji wymagającej znajomości maszyny, gdy skill puli nie został odczytany w tej sesji. */
function requireSkill(call: Call): void {
  if (!call.settings.skillGuard || loadState(call.context).skills[POOL_SKILLS[call.pool]] !== undefined) return;
  throw new ToolError("skill_required", "Skill maszyny " + POOL_SKILLS[call.pool] + " nie został odczytany w tej sesji.", "Najpierw wywołaj " + toolName(call.pool, "info") + ".");
}

/** Sesje konta widoczne w stanie puli: własna (zgodna sesja, a w studiu także profil) i pozostałe nazwane. */
function ownSessions(call: Call, sessions: Json | undefined): { own: Record<string, Json> | undefined; others: string[] } {
  const items = Array.isArray(sessions) ? sessions.filter(isRecord) : [];
  const matching = items.filter((item) => item["zadanie"] === call.vmSession);
  const profile = STUDIO_PROFILES[textOf(call.input, "profile")];
  const own = matching.find((item) => profile !== undefined && item["profil"] === profile) ?? matching[0];
  const others = items.filter((item) => typeof item["zadanie"] === "string" && item["zadanie"] !== call.vmSession).map((item) => String(item["zadanie"]));
  return { own, others: [...new Set(others)] };
}

function ttlText(call: Call): string {
  const machine = findMachine(call.context, call.pool, call.vmSession);
  if (machine === undefined || machine.ttlMin === null) return "";
  return ", samoczynne zatrzymanie za " + formatDuration(Math.max(idleLeftMs(call, machine), 0));
}

/** Minuta: próg, od którego wiersz sesji podaje bezczynność zgłoszoną przez pulę. */
const IDLE_SHOWN_S = 60;

function sessionLine(call: Call, own: Record<string, Json> | undefined, others: readonly string[]): string {
  if (own === undefined) return "sesja " + call.vmSession + ": brak" + (others.length === 0 ? "" : " (inne sesje konta: " + others.join(", ") + ")");
  const ready = own["gotowa"] === false ? "startuje" : "gotowa";
  const idle = Number(own["bezczynna_s"] ?? 0);
  const idleText = idle >= IDLE_SHOWN_S ? ", bezczynna " + formatDuration(idle * 1000) : "";
  return "sesja " + call.vmSession + ": " + ready + ", gniazdo " + String(own["gniazdo"] ?? "?") + ", trwa " + formatDuration(Number(own["trwa_s"] ?? 0) * 1000) + idleText + ttlText(call);
}

/** Stan puli w trzech wierszach i znacznik stanu bez pól zmiennych w czasie. */
function statusView(call: Call, state: Record<string, Json>): { text: string; etag: string } {
  const sessions = Array.isArray(state["sesje"]) ? state["sesje"] : [];
  const queue = Array.isArray(state["kolejka"]) ? state["kolejka"].filter(isRecord) : [];
  const { own, others } = ownSessions(call, sessions);
  const slots = Number(state["gniazda"] ?? 0);
  const position = queue.findIndex((item) => item["zadanie"] === call.vmSession);
  const etag = shortHash(JSON.stringify([slots, sessions.length, queue.length, position, own?.["gotowa"] ?? null, own?.["gniazdo"] ?? null]), 8);
  const lines = [
    "gniazda: wolne " + Math.max(slots - sessions.length, 0) + "/" + slots + (state["wolne_gb"] === undefined || state["wolne_gb"] === null ? "" : ", wolne miejsce " + String(state["wolne_gb"]) + " GB") + " [etag " + etag + "]",
    "kolejka: " + queue.length + (position >= 0 ? " (pozycja własna " + (position + 1) + ")" : ""),
    sessionLine(call, own, others),
  ];
  return { text: lines.join("\n"), etag };
}

async function toolStatus(call: Call): Promise<ToolResult> {
  const result = await runClient(call, [CLIENT_OPERATIONS.status, ...studioProfile(call)], call.settings.numbers.STATUS_TIMEOUT_S);
  const json = result.code === 0 ? parseJson(result.stdout) : undefined;
  if (!isRecord(json)) return clientOutcome(result);
  const view = statusView(call, json);
  if (textOf(call.input, "unchanged_since") === view.etag) return { text: "bez zmian [etag " + view.etag + "]", data: { etag: view.etag, unchanged: true } };
  return { text: view.text, data: { etag: view.etag, pool: call.pool, vm_session: call.vmSession, response: json } };
}

/** Argumenty profilu startu: urządzenie android albo profil i projekt sandboxa studia (oba wymagane). */
function startProfile(call: Call): string[] {
  const profile = textOf(call.input, "profile");
  if (call.pool === "android") {
    const value = ANDROID_PROFILES[profile];
    if (profile !== "" && value === undefined) throw invalid("Pole profile puli android przyjmuje: " + Object.keys(ANDROID_PROFILES).join(", ") + ".");
    return value === undefined ? [] : [CLIENT_FLAGS.profile, value];
  }
  if (call.pool !== "design-studio") return [];
  const project = textOf(call.input, "project");
  if (profile === "" || project === "") throw invalid("Start sandboxa studia wymaga pól profile i project.");
  return [...studioProfile(call), CLIENT_FLAGS.project, call.context.guard.check("read", clientValue(project, "project"), call.context.cwd)];
}

/** Sprawdza limity Operatora: liczbę sesji maszyn tej sesji Code CLI i najdłuższy czas bezczynności. */
function checkStartLimits(call: Call): number | null {
  const { MAX_SESSIONS, MAX_TTL_MIN } = call.settings.numbers;
  const others = Object.keys(loadState(call.context).machines).filter((key) => key !== machineKey(call.pool, call.vmSession));
  if (others.length >= MAX_SESSIONS) throw new ToolError("session_limit", "Limit Operatora: najwyżej " + MAX_SESSIONS + " sesji maszyn naraz; działają: " + others.join(", ") + ".", "Zatrzymaj zbędną sesję.");
  const ttl = numberOf(call.input, "ttl_min");
  if (ttl !== null && ttl > MAX_TTL_MIN) throw invalid("Pole ttl_min może wynosić najwyżej " + MAX_TTL_MIN + " (limit Operatora).");
  if (listOf(call.input, "get_on_stop").length > 0 && (ttl === null || textOf(call.input, "target_dir") === "")) throw invalid("Pole get_on_stop wymaga pól ttl_min i target_dir.");
  return ttl;
}

interface StartReport {
  lines: string[];
  resumed: boolean;
  slot: Json | null;
}

/** Wiersze wyniku startu: z odpowiedzi JSON klienta gniazdo i katalog pracy, a z tekstu koniec dziennika. */
function startReport(result: ClientResult): StartReport {
  const tail = (text: string): string[] => text.split("\n").filter((line) => line.trim() !== "").slice(-START_LOG_LINES);
  const json = parseJson(result.stdout);
  if (!isRecord(json)) return { lines: tail(mergedOutput(result)), resumed: false, slot: null };
  const session = isRecord(json["sesja"]) ? json["sesja"] : {};
  const slot = json["gniazdo"] ?? session["gniazdo"] ?? null;
  const resumed = json["juz_trwala"] === true;
  const parts = [
    slot === null ? "" : "gniazdo " + String(slot),
    typeof json["katalog_pracy"] === "string" ? "katalog pracy " + json["katalog_pracy"] : "",
    resumed ? "sesja już działała — bez ponownego startu z wzorca" : "",
  ].filter((part) => part !== "");
  return { lines: [...(parts.length === 0 ? [] : [parts.join(", ")]), ...tail(cleanOutput(result.stderr))], resumed, slot };
}

/** Zapisuje sesję w stanie; sesja wznowiona zachowuje znaczniki przesyłów i czas startu. */
function recordStart(call: Call, ttl: number | null, resumed: boolean): void {
  const now = call.context.clock.now();
  updateState(call.context, (state) => {
    const key = machineKey(call.pool, call.vmSession);
    const machine = (resumed ? state.machines[key] : undefined) ?? newMachine(call.pool, call.vmSession, now);
    machine.ttlMin = ttl;
    machine.getOnStop = listOf(call.input, "get_on_stop");
    machine.getTarget = textOf(call.input, "target_dir");
    machine.profile = textOf(call.input, "profile");
    state.machines[key] = machine;
  });
}

/** Start sesji z czystego wzorca; etapy kolejki i rozruchu trafiają do notatki zadania, gotowość do wyniku. */
async function toolStart(call: Call): Promise<ToolResult> {
  const ttl = checkStartLimits(call);
  const { START_QUEUE_S, START_TIMEOUT_S } = call.settings.numbers;
  const operation = [CLIENT_OPERATIONS.start, CLIENT_FLAGS.queue, String(START_QUEUE_S), ...startProfile(call)];
  call.context.emit("start sesji " + call.pool + "/" + call.vmSession + ": oczekiwanie na gniazdo");
  const result = await runClient(call, operation, START_QUEUE_S + START_TIMEOUT_S);
  if (result.code !== 0) return failure(result);
  const report = startReport(result);
  recordStart(call, ttl, report.resumed);
  const lines = ["gotowa: " + call.pool + "/" + call.vmSession + " po " + formatDuration(result.durationMs) + (ttl === null ? "" : ", samoczynne zatrzymanie po " + ttl + " min bezczynności"), ...report.lines];
  const data: Record<string, unknown> = { pool: call.pool, vm_session: call.vmSession, state: "running", ...(report.slot === null ? {} : { slot: report.slot }), ...(report.resumed ? { resumed: true } : {}) };
  const upload = textOf(call.input, "upload_dir");
  if (upload === "") return { text: lines.join("\n"), data };
  const sent = await uploadDirectory(call, upload);
  return { text: [...lines, sent.text].join("\n"), data: { ...data, upload: sent.data }, ...(sent.isError === true ? { isError: true } : {}) };
}

/** Polecenie wykazu plików katalogu pracy maszyny: ścieżka względna, tabulator, rozmiar. */
function listingCommand(call: Call): string | undefined {
  const limit = call.settings.numbers.LISTING_MAX_FILES;
  if (call.pool === "android") return undefined;
  if (call.pool === "windows") return "Get-ChildItem -Recurse -File | Select-Object -First " + limit + " | ForEach-Object { (Resolve-Path -Relative $_.FullName) + \"`t\" + $_.Length }";
  return "find . -type f -printf '%P\\t%s\\n' | head -n " + limit;
}

interface RemoteFile {
  path: string;
  bytes: number;
}

/** Pliki katalogu pracy maszyny albo `undefined`, gdy wykaz jest niedostępny (pula bez wykazu, brak sesji). */
async function listRemote(call: Call): Promise<RemoteFile[] | undefined> {
  const command = listingCommand(call);
  if (command === undefined) return undefined;
  const result = await runCommand(call, command, 60);
  if (result.code !== 0) return undefined;
  const files: RemoteFile[] = [];
  for (const line of result.stdout.split("\n")) {
    const [path, bytes] = line.trim().split("\t");
    if (path !== undefined && path !== "" && bytes !== undefined) files.push({ path: path.replace(/^\.[\\/]/, "").replaceAll("\\", "/"), bytes: Number(bytes) });
  }
  return files.sort((left, right) => left.path.localeCompare(right.path));
}

function listingHash(files: RemoteFile[] | undefined): string {
  return files === undefined ? "brak" : shortHash(files.map((file) => file.path + ":" + file.bytes).join("\n"));
}

function unfetched(call: Call, files: readonly RemoteFile[]): RemoteFile[] {
  const fetched = findMachine(call.context, call.pool, call.vmSession)?.fetched ?? {};
  return files.filter((file) => !(fetched[file.path] ?? "").startsWith(file.bytes + ":"));
}

function workedText(call: Call): string {
  const machine = findMachine(call.context, call.pool, call.vmSession);
  return machine === undefined ? "" : " po " + formatDuration(call.context.clock.now() - machine.startedAt);
}

interface StopPayload {
  pool: string;
  vmSession: string;
  listing: string;
}

/** Podgląd zatrzymania: pliki maszyny niepobrane od ostatniego Get i identyfikator planu do wykonania. */
async function planStop(call: Call): Promise<ToolResult> {
  const files = await listRemote(call);
  const pending = files === undefined ? [] : unfetched(call, files);
  const payload: StopPayload = { pool: call.pool, vmSession: call.vmSession, listing: listingHash(files) };
  const plan = openSafety(call.context).plans.create({ tool: call.tool, kind: "vm-stop", summary: "zatrzymanie " + call.pool + "/" + call.vmSession, files: [], payload });
  const sample = pending.slice(0, PLAN_SAMPLE).map((file) => file.path + " " + sizeText(file.bytes));
  const lines = [
    "PLAN " + plan.id + ": zatrzymanie " + call.pool + "/" + call.vmSession + workedText(call) + " — maszyna i wszystkie jej dane znikają",
    files === undefined
      ? "wykaz plików maszyny niedostępny; pobierz wyniki przed wykonaniem"
      : "niepobrane pliki: " + pending.length + " z " + files.length + " (" + sizeText(pending.reduce((sum, file) => sum + file.bytes, 0)) + ")" + (sample.length > 0 ? ": " + sample.join("; ") : "") + (pending.length > sample.length ? "; …" : ""),
    "wykonanie: plan_id=" + plan.id + (pending.length > 0 ? " z get_paths i target_dir, aby pobrać pliki przed zatrzymaniem" : ""),
  ];
  return { text: lines.join("\n"), data: { plan_id: plan.id, unfetched: pending.map((file) => file.path) } };
}

/** Wykonanie planu: kontrola aktualności wykazu, opcjonalne pobranie plików, zatrzymanie i usunięcie stanu sesji. */
async function applyStop(call: Call, planId: string): Promise<ToolResult> {
  const safety = openSafety(call.context);
  const plan = safety.plans.peek<StopPayload>(planId);
  if (plan.payload.pool !== call.pool || plan.payload.vmSession !== call.vmSession) throw new ToolError("plan_mismatch", "Plan " + planId + " dotyczy sesji " + plan.payload.pool + "/" + plan.payload.vmSession + ".");
  if (listingHash(await listRemote(call)) !== plan.payload.listing) throw new ToolError("plan_stale", "Plan " + planId + " jest nieaktualny: pliki maszyny zmieniły się po podglądzie.", "Wykonaj podgląd ponownie.");
  const lines: string[] = [];
  const paths = listOf(call.input, "get_paths");
  if (paths.length > 0) {
    if (textOf(call.input, "target_dir") === "") throw invalid("Pole get_paths wymaga pola target_dir.", "Plan " + planId + " pozostaje ważny.");
    const fetched = await fetchPaths(call, paths, textOf(call.input, "target_dir"), { replace: flagOf(call.input, "replace"), newerOnly: false });
    if (fetched.isError === true) return { ...fetched, text: fetched.text + "\nmaszyna NIE została zatrzymana; plan " + planId + " pozostaje ważny" };
    lines.push(fetched.text.split("\n")[0] ?? "");
  }
  safety.plans.redeem<StopPayload>(planId, call.tool);
  const worked = workedText(call);
  const result = await runClient(call, [CLIENT_OPERATIONS.stop, ...studioProfile(call)], call.settings.numbers.STOP_TIMEOUT_S);
  if (result.code !== 0) return failure(result);
  forgetMachine(call.context, call.pool, call.vmSession);
  return { text: ["zatrzymano " + call.pool + "/" + call.vmSession + worked, ...lines].join("\n"), data: { pool: call.pool, vm_session: call.vmSession, state: "stopped" } };
}

async function toolStop(call: Call): Promise<ToolResult> {
  if (flagOf(call.input, "idle_stop")) return idleStop(call);
  const planId = textOf(call.input, "plan_id");
  if (planId !== "") return applyStop(call, planId);
  if (listOf(call.input, "get_paths").length > 0) throw invalid("Pole get_paths działa razem z plan_id.", "Najpierw wywołaj podgląd bez plan_id.");
  return planStop(call);
}

export { requireSkill, statusView, listRemote, toolInfo, toolStatus, toolStart, toolStop, planStop, applyStop };
