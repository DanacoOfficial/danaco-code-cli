// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł: wspólne operacje narzędzi pul maszyn wirtualnych.
// Odpowiedzialność: moduł udostępnia opis puli i dokumentacji środowiska, stan puli ze znacznikiem
// zmian, start sesji z kontrolą limitów oraz zapisem stanu, wysyłkę i porównanie plików katalogu
// pracy, a także podgląd i wykonanie planu zatrzymania wraz z pobraniem plików przed zatrzymaniem.
// Zależności: moduł korzysta z funkcji systemu plików środowiska wykonawczego, z funkcji formatowania
// i obsługi błędów oraz typu ToolResult rdzenia narzędzi, z usługi bezpieczeństwa oraz z pozostałych
// modułów pakietu obsługujących katalog, wykonywanie poleceń, formy, dokumentację, bezczynność,
// nazewnictwo, formatowanie wyniku, stan maszyn, operacje na plikach oraz przesył.

import { statSync } from "node:fs";
import { join } from "node:path";
import { cleanOutput, errorText, formatDuration, ToolError } from "../core/index.ts";
import type { ToolResult } from "../core/index.ts";
import { openSafety } from "../safety/index.ts";
import { mergedOutput } from "./backend.ts";
import type { VmResult } from "./backend.ts";
import { dispatch, flagOf, invalid, listOf, numberOf, profileOf, requestValue, serverPath, textOf } from "./call.ts";
import type { Call, CallBase } from "./call.ts";
import { describePools, syncCatalog } from "./catalog.ts";
import { powershellQuote, runCommand, unixQuote } from "./exec.ts";
import { formsReport, recordSession, releaseSession, sessionForm } from "./forms.ts";
import { guideData, guideHeadings, guideLine, guideSection, writeGuide } from "./guides.ts";
import type { GuideRecord } from "./guides.ts";
import { idleLeftMs, idleStop } from "./idle.ts";
import { ANDROID_PROFILES, POOL_SKILLS, STUDIO_PROFILES, toolName } from "./names.ts";
import { operationOutcome, failure, isRecord, parseJson, shortHash, sizeText } from "./output.ts";
import type { Json } from "./output.ts";
import { findMachine, forgetMachine, loadState, machineKey, newMachine, updateState } from "./state.ts";
import { walkFiles } from "./files.ts";
import { fetchPaths, uploadDirectory, uploadSource } from "./transfer.ts";

/** Wiersz wyniku polecenia skrótów: 64 znaki szesnastkowe, odstęp, ścieżka. */
const HASH_LINE = /^\\?([0-9a-f]{64})[ \t]+\*?(.+)$/i;

/** Błędy odczytu skilla, po których `section` szuka rozdziału w dokumentacji środowiska. */
const GUIDE_FALLBACK: readonly string[] = ["not_found", "catalog_unavailable"];

/**
 * Odczyt wbudowanej dokumentacji środowiska spełnia wymóg odczytu skilla maszyny, gdy katalogu wzorców nie ma na
 * hoście Code CLI (laptop, serwer klienta): bez tego Start i Exec formy lokalnej byłyby tam niedostępne.
 */
function markGuideRead(call: Call): void {
  if (!flagOf(call.input, "include_skill", true)) return;
  updateState(call.context, (state) => {
    state.skills[POOL_SKILLS[call.pool]] = call.context.clock.now();
  });
}

/** Sekcja skilla albo rozdział dokumentacji środowiska; brak obu podaje nagłówki dokumentacji. */
function infoSection(call: Call, guide: GuideRecord, section: string): ToolResult {
  try {
    return describePools(call.context, call.settings, [call.pool], { includeSkill: flagOf(call.input, "include_skill", true), section });
  } catch (error) {
    if (!(error instanceof ToolError) || !GUIDE_FALLBACK.includes(error.code)) throw error;
    const body = guideSection(guide.text, section);
    if (body !== undefined && error.code === "catalog_unavailable") markGuideRead(call);
    if (body !== undefined) return { text: body, data: { pools: [call.pool], guide: guideData(guide) } };
    throw new ToolError(error.code, error.message, (error.hint + " Rozdziały dokumentacji środowiska: " + guideHeadings(guide.text).join("; ") + ".").trim());
  }
}

/** Opis puli z katalogu wzorców, dokumentacja środowiska dla formy z pola `form` (bez pola obu form) i stan obu form. */
async function toolInfo(call: Call): Promise<ToolResult> {
  await syncCatalog(call.context, call.settings);
  const section = textOf(call.input, "section");
  const guide = writeGuide(call);
  if (section !== "") return infoSection(call, guide, section);
  let described: ToolResult;
  try {
    described = describePools(call.context, call.settings, [call.pool], { includeSkill: flagOf(call.input, "include_skill", true), section });
  } catch (error) {
    if (!(error instanceof ToolError) || error.code !== "catalog_unavailable") throw error;
    markGuideRead(call);
    described = { text: "katalog wzorców niedostępny: " + error.message + " Opis maszyny i zasady pracy podaje dokumentacja środowiska.", data: { pools: [call.pool], catalog: "unavailable" } };
  }
  const forms = await formsReport(call);
  const data = { ...(isRecord(described.data) ? described.data : {}), guide: guideData(guide), ...forms.data };
  return { text: described.text + "\n" + guideLine(guide) + "\n" + forms.text, data };
}

/** Odmawia operacji wymagającej znajomości maszyny, gdy skill puli nie został odczytany w ramach sesji. */
function requireSkill(call: CallBase): void {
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
  const machine = findMachine(call.context, call.pool, call.vmSession, profileOf(call));
  if (machine === undefined || machine.ttlMin === null) return "";
  return ", samoczynne zatrzymanie za " + formatDuration(Math.max(idleLeftMs(call, machine), 0));
}

function sessionLine(call: Call, own: Record<string, Json> | undefined, others: readonly string[]): string {
  if (own === undefined) return "sesja " + call.vmSession + ": brak" + (others.length === 0 ? "" : " (inne sesje konta: " + others.join(", ") + ")");
  const ready = own["gotowa"] === false ? "startuje" : "gotowa";
  const idle = Number(own["bezczynna_s"] ?? 0);
  const idleText = idle >= call.settings.numbers.IDLE_SHOWN_S ? ", bezczynna " + formatDuration(idle * 1000) : "";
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

/**
 * Obsługuje operację stanu puli: pobiera stan, składa widok oraz rozpoznaje brak zmian względem znacznika.
 *
 * @param call Wywołanie narzędzia.
 * @returns Wynik narzędzia z widokiem stanu albo informacją o braku zmian przy zgodnym znaczniku.
 */
async function toolStatus(call: Call): Promise<ToolResult> {
  const result = await dispatch(call, { op: "status" }, call.settings.numbers.STATUS_TIMEOUT_S);
  const json = result.code === 0 ? parseJson(result.stdout) : undefined;
  if (!isRecord(json)) return operationOutcome(result);
  const view = statusView(call, json);
  const warnings = cleanOutput(result.stderr);
  if (warnings === "" && textOf(call.input, "unchanged_since") === view.etag) return { text: "bez zmian [etag " + view.etag + "]", data: { etag: view.etag, unchanged: true } };
  return { text: view.text + (warnings === "" ? "" : "\n" + warnings), data: { etag: view.etag, pool: call.pool, vm_session: call.vmSession, form: call.form, response: json } };
}

/**
 * Sandbox studia widzi cały katalog projektu (montowanie albo archiwum dla chmury), więc projekt z plikami chronionymi
 * strażnicy jest odrzucany przed startem: polecenie w sandboxie nie może odczytać tego, czego nie przepuszcza Read.
 */
function refuseProtectedProject(call: Call, project: string): void {
  const found: string[] = [];
  walkFiles(project, call.settings.numbers.UPLOAD_MAX_FILES, (path) => {
    if (call.context.guard.isProtected(join(project, path))) found.push(path);
    return false;
  });
  if (found.length === 0) return;
  const sample = call.settings.numbers.PLAN_SAMPLE;
  const listed = found.sort().slice(0, sample).join(", ") + (found.length > sample ? ", …" : "");
  throw new ToolError("protected_path", "Projekt " + project + " zawiera pliki chronione (" + listed + "), które sandbox widziałby w katalogu projektu.", "Przenieś pliki chronione poza katalog projektu albo wskaż katalog bez nich.");
}

/** Pola startu: urządzenie android albo projekt sandboxa studia (profil i projekt wymagane); w pozostałych pulach puste. */
function startFields(call: Call): { device: string; project: string } {
  const profile = textOf(call.input, "profile");
  if (call.pool === "android") {
    if (profile !== "" && ANDROID_PROFILES[profile] === undefined) throw invalid("Pole profile puli android przyjmuje: " + Object.keys(ANDROID_PROFILES).join(", ") + ".");
    return { device: profile, project: "" };
  }
  if (call.pool !== "design-studio") return { device: "", project: "" };
  const project = textOf(call.input, "project");
  if (profile === "" || project === "") throw invalid("Start sandboxa studia wymaga pól profile i project.");
  const path = call.context.guard.check("read", requestValue(project, "project"), call.context.cwd);
  if (statSync(path, { throwIfNoEntry: false })?.isDirectory() === true) refuseProtectedProject(call, path);
  return { device: "", project: path };
}

/** Sprawdza limity Operatora: liczbę sesji maszyn w ramach sesji Code CLI oraz najdłuższy czas bezczynności. */
function checkStartLimits(call: Call): number | null {
  const { MAX_SESSIONS, MAX_TTL_MIN } = call.settings.numbers;
  const others = Object.keys(loadState(call.context).machines).filter((key) => key !== machineKey(call.pool, call.vmSession, profileOf(call)));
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

/** Wiersze wyniku startu: z odpowiedzi JSON gniazdo i katalog pracy, a z tekstu koniec dziennika. */
function startReport(result: VmResult, logLines: number): StartReport {
  const tail = (text: string): string[] => text.split("\n").filter((line) => line.trim() !== "").slice(-logLines);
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

/**
 * Zapisuje sesję w stanie i zwraca obowiązujący limit bezczynności. Sesja wznowiona zachowuje znaczniki przesyłów
 * i czas startu, a bez nowego `ttl_min` także dotychczasowy limit z pobraniem przed zatrzymaniem.
 */
function recordStart(call: Call, ttl: number | null, resumed: boolean): number | null {
  const now = call.context.clock.now();
  return updateState(call.context, (state) => {
    const key = machineKey(call.pool, call.vmSession, profileOf(call));
    const known = resumed ? state.machines[key] : undefined;
    const machine = known ?? newMachine(call.pool, call.vmSession, now);
    if (known === undefined || ttl !== null) {
      machine.ttlMin = ttl;
      machine.getOnStop = listOf(call.input, "get_on_stop");
      machine.getTarget = textOf(call.input, "target_dir");
    }
    if (known === undefined || textOf(call.input, "profile") !== "") machine.profile = textOf(call.input, "profile");
    state.machines[key] = machine;
    return machine.ttlMin;
  });
}

/** Dopisek wiersza gotowości o samoczynnym zatrzymaniu; limit bez nowego `ttl_min` pochodzi z poprzedniego startu. */
function idleNote(ttl: number | null, kept: number | null): string {
  if (ttl !== null) return ", samoczynne zatrzymanie po " + ttl + " min bezczynności";
  return kept === null ? "" : ", samoczynne zatrzymanie po " + kept + " min bezczynności (limit z poprzedniego startu)";
}

/** Wysyłka po starcie; błąd wysyłki jest wierszem wyniku, a wiersz gotowości uruchomionej sesji pozostaje. */
async function uploadAfterStart(call: Call, upload: string): Promise<ToolResult> {
  try {
    return await uploadDirectory(call, upload);
  } catch (error) {
    if (!(error instanceof ToolError)) throw error;
    return { text: errorText(error), isError: true, data: { error: error.code } };
  }
}

/** Maszyna tej nazwy działająca w drugiej formie blokuje start: rejestr sesji i stan maszyn mają jeden wpis na maszynę. */
function refuseOtherForm(call: Call): void {
  const known = sessionForm(call, call.pool, call.vmSession, profileOf(call));
  if (known === undefined || known === call.form) return;
  throw new ToolError("form_conflict", "Maszyna " + call.pool + "/" + call.vmSession + " działa w formie " + known + ".", "Zatrzymaj ją narzędziem " + toolName(call.pool, "stop") + " z form=\"" + known + "\" albo podaj inną vm_session.");
}

/** Start sesji z czystego wzorca; etapy kolejki i rozruchu trafiają do notatki zadania, gotowość do wyniku. */
async function toolStart(call: Call): Promise<ToolResult> {
  refuseOtherForm(call);
  const ttl = checkStartLimits(call);
  const upload = textOf(call.input, "upload_dir");
  if (upload !== "") uploadSource(call, upload, "upload_dir");
  const { START_QUEUE_S, START_TIMEOUT_S } = call.settings.numbers;
  const fields = startFields(call);
  call.context.emit("start sesji " + call.pool + "/" + call.vmSession + " (" + call.form + "): oczekiwanie na gniazdo");
  const result = await dispatch(call, { op: "start", queueS: START_QUEUE_S, ...fields }, START_QUEUE_S + START_TIMEOUT_S);
  if (result.code !== 0) return failure(result);
  const report = startReport(result, call.settings.numbers.START_LOG_LINES);
  const kept = recordStart(call, ttl, report.resumed);
  recordSession(call);
  const lines = ["gotowa: " + call.pool + "/" + call.vmSession + " (" + call.form + ") po " + formatDuration(result.durationMs) + idleNote(ttl, kept), ...report.lines];
  const data: Record<string, unknown> = { pool: call.pool, vm_session: call.vmSession, form: call.form, state: "running", ...(report.slot === null ? {} : { slot: report.slot }), ...(report.resumed ? { resumed: true } : {}) };
  if (upload === "") return { text: lines.join("\n"), data };
  const sent = await uploadAfterStart(call, upload);
  return { text: [...lines, sent.text].join("\n"), data: { ...data, upload: sent.data }, ...(sent.isError === true ? { isError: true } : {}) };
}

/** Polecenie wykazu plików katalogu pracy maszyny: ścieżka względna, rozmiar i czas modyfikacji rozdzielone tabulatorami. */
function listingCommand(call: Call): string | undefined {
  const limit = call.settings.numbers.LISTING_MAX_FILES;
  if (call.pool === "android") return undefined;
  if (call.pool === "windows") return "Get-ChildItem -Recurse -File | Select-Object -First " + limit + " | ForEach-Object { (Resolve-Path -Relative $_.FullName) + \"`t\" + $_.Length + \"`t\" + $_.LastWriteTimeUtc.Ticks }";
  return "find . -type f -printf '%P\\t%s\\t%T@\\n' | head -n " + limit;
}

interface RemoteFile {
  path: string;
  bytes: number;
  /** Czas modyfikacji w zapisie maszyny; pusty, gdy wykaz go nie podaje. */
  stamp: string;
}

/** Ścieżka wykazu w zapisie wspólnym: bez przedrostka katalogu bieżącego i z ukośnikami zwykłymi. */
function listedPath(path: string): string {
  return path.replace(/^\.[\\/]/, "").replaceAll("\\", "/");
}

/** Pliki katalogu pracy maszyny albo `undefined`, gdy wykaz jest niedostępny (pula bez wykazu, brak sesji). */
async function listRemote(call: Call): Promise<RemoteFile[] | undefined> {
  const command = listingCommand(call);
  if (command === undefined) return undefined;
  const result = await runCommand(call, command, call.settings.numbers.LISTING_TIMEOUT_S);
  if (result.code !== 0) return undefined;
  const files: RemoteFile[] = [];
  for (const line of result.stdout.split("\n")) {
    const [path, bytes, stamp] = line.trim().split("\t");
    if (path !== undefined && path !== "" && bytes !== undefined) files.push({ path: listedPath(path), bytes: Number(bytes), stamp: stamp ?? "" });
  }
  return files.sort((left, right) => left.path.localeCompare(right.path));
}

function listingHash(files: RemoteFile[] | undefined): string {
  return files === undefined ? "brak" : shortHash(files.map((file) => file.path + ":" + file.bytes + ":" + file.stamp).join("\n"));
}

/** Polecenie skrótów SHA-256 plików katalogu pracy: skrót, odstęp, ścieżka względna. */
function hashCommand(call: Call, paths: readonly string[]): string {
  if (call.pool === "windows") return "Get-FileHash -Algorithm SHA256 -LiteralPath " + paths.map(powershellQuote).join(",") + " | ForEach-Object { $_.Hash.ToLower() + \"`t\" + (Resolve-Path -Relative -LiteralPath $_.Path) }";
  return "sha256sum -- " + paths.map((path) => unixQuote("./" + path)).join(" ");
}

/** Skróty SHA-256 treści plików maszyny; plik, którego skrótu maszyna nie podała, nie ma wpisu. */
async function remoteHashes(call: Call, paths: readonly string[]): Promise<Map<string, string>> {
  const hashes = new Map<string, string>();
  const { HASH_BATCH, HASH_TIMEOUT_S } = call.settings.numbers;
  for (let start = 0; start < paths.length; start += HASH_BATCH) {
    const result = await runCommand(call, hashCommand(call, paths.slice(start, start + HASH_BATCH)), HASH_TIMEOUT_S);
    for (const line of result.stdout.split("\n")) {
      const match = HASH_LINE.exec(line.trim());
      if (match !== null) hashes.set(listedPath(match[2] ?? ""), (match[1] ?? "").toLowerCase());
    }
  }
  return hashes;
}

/**
 * Pliki maszyny bez pobranej kopii o tej samej treści. Rozmiar wybiera kandydatów, a o zgodności rozstrzyga skrót
 * treści policzony w maszynie: plik zmieniony po pobraniu bez zmiany rozmiaru jest niepobrany.
 */
async function unfetched(call: Call, files: readonly RemoteFile[]): Promise<RemoteFile[]> {
  const fetched = findMachine(call.context, call.pool, call.vmSession, profileOf(call))?.fetched ?? {};
  const sized = files.filter((file) => (fetched[file.path] ?? "").startsWith(file.bytes + ":"));
  const hashes = sized.length === 0 ? new Map<string, string>() : await remoteHashes(call, sized.map((file) => file.path));
  return files.filter((file) => {
    const expected = (fetched[file.path] ?? "").split(":")[1] ?? "";
    const actual = hashes.get(file.path);
    return expected === "" || actual === undefined || !actual.startsWith(expected);
  });
}

function workedText(call: Call): string {
  const machine = findMachine(call.context, call.pool, call.vmSession, profileOf(call));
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
  const pending = files === undefined ? [] : await unfetched(call, files);
  const payload: StopPayload = { pool: call.pool, vmSession: call.vmSession, listing: listingHash(files) };
  const plan = openSafety(call.context).plans.create({ tool: call.tool, kind: "vm-stop", summary: "zatrzymanie " + call.pool + "/" + call.vmSession, files: [], payload });
  const sample = pending.slice(0, call.settings.numbers.PLAN_SAMPLE).map((file) => file.path + " " + sizeText(file.bytes));
  const lines = [
    "PLAN " + plan.id + ": zatrzymanie " + call.pool + "/" + call.vmSession + workedText(call) + " — maszyna i wszystkie jej dane znikają",
    files === undefined
      ? "wykaz plików maszyny niedostępny; pobierz wyniki przed wykonaniem"
      : "niepobrane pliki: " + pending.length + " z " + files.length + " (" + sizeText(pending.reduce((sum, file) => sum + file.bytes, 0)) + ")" + (sample.length > 0 ? ": " + sample.join("; ") : "") + (pending.length > sample.length ? "; …" : ""),
    "wykonanie: plan_id=" + plan.id + (pending.length > 0 ? " z get_paths i target_dir, aby pobrać pliki przed zatrzymaniem" : ""),
  ];
  return { text: lines.join("\n"), data: { plan_id: plan.id, unfetched: pending.map((file) => file.path) } };
}

/** Oznacza plan jako wykorzystany po zatrzymaniu; plan wykorzystany równolegle nie zmienia wyniku zatrzymania. */
function consumePlan(safety: ReturnType<typeof openSafety>, planId: string): void {
  try {
    safety.plans.consume(planId);
  } catch (error) {
    if (!(error instanceof ToolError)) throw error;
  }
}

/** Wykonanie planu: kontrola planu, pól pobrania i wykazu przed pobraniem plików, zatrzymanie, a po nim wykorzystanie planu i usunięcie stanu sesji. */
async function applyStop(call: Call, planId: string): Promise<ToolResult> {
  const safety = openSafety(call.context);
  const plan = safety.plans.inspect<StopPayload>(planId, call.tool);
  if (plan.payload.pool !== call.pool || plan.payload.vmSession !== call.vmSession) throw new ToolError("plan_mismatch", "Plan " + planId + " dotyczy sesji " + plan.payload.pool + "/" + plan.payload.vmSession + ".");
  const paths = listOf(call.input, "get_paths");
  if (paths.length > 0 && textOf(call.input, "target_dir") === "") throw invalid("Pole get_paths wymaga pola target_dir.", "Plan " + planId + " pozostaje ważny.");
  for (const path of paths) requestValue(path, "get_paths");
  const target = paths.length > 0 ? serverPath(call.context, "write", textOf(call.input, "target_dir"), "target_dir") : "";
  if (listingHash(await listRemote(call)) !== plan.payload.listing) throw new ToolError("plan_stale", "Plan " + planId + " jest nieaktualny: pliki maszyny zmieniły się po podglądzie.", "Wykonaj podgląd ponownie.");
  const lines: string[] = [];
  if (paths.length > 0) {
    const fetched = await fetchPaths(call, paths, target, { replace: flagOf(call.input, "replace"), newerOnly: false });
    if (fetched.isError === true) return { ...fetched, text: fetched.text + "\nmaszyna NIE została zatrzymana; plan " + planId + " pozostaje ważny" };
    lines.push(fetched.text.split("\n")[0] ?? "");
  }
  const worked = workedText(call);
  const result = await dispatch(call, { op: "stop" }, call.settings.numbers.STOP_TIMEOUT_S);
  if (result.code !== 0) {
    const failed = failure(result);
    return { ...failed, text: [failed.text, ...lines, "maszyna NIE została zatrzymana; plan " + planId + " pozostaje ważny"].join("\n") };
  }
  consumePlan(safety, planId);
  if (releaseSession(call)) forgetMachine(call.context, call.pool, call.vmSession, profileOf(call));
  return { text: ["zatrzymano " + call.pool + "/" + call.vmSession + worked, ...lines].join("\n"), data: { pool: call.pool, vm_session: call.vmSession, form: call.form, state: "stopped" } };
}

/**
 * Obsługuje operację zatrzymania: rozróżnia zatrzymanie po bezczynności, wykonanie planu oraz podgląd planu.
 *
 * @param call Wywołanie narzędzia.
 * @returns Wynik narzędzia odpowiedni do wybranej ścieżki zatrzymania.
 * @throws ToolError, gdy pole get_paths zostało podane bez identyfikatora planu.
 */
async function toolStop(call: Call): Promise<ToolResult> {
  if (flagOf(call.input, "idle_stop")) return idleStop(call);
  const planId = textOf(call.input, "plan_id");
  if (planId !== "") return applyStop(call, planId);
  if (listOf(call.input, "get_paths").length > 0) throw invalid("Pole get_paths działa razem z plan_id.", "Najpierw wywołaj podgląd bez plan_id.");
  return planStop(call);
}

export { requireSkill, statusView, listRemote, toolInfo, toolStatus, toolStart, toolStop, planStop, applyStop };

// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe produktu Danaco Code udostępniane na warunkach licencji własnościowej;
// redystrybucja oraz modyfikacja bez pisemnej zgody podmiotu uprawnionego są zabronione.
// Wsparcie: support@danaco-group.pl.
// Koniec pliku.
