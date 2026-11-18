// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł renderowania pulpitu sesji (Status). Odpowiada za czyste funkcje układu tekstowego,
// jednowierszowego, zwartego i Markdown oraz za odcisk pulpitu do etagu.

import { clip, epoch, STATUS_LABELS } from "./activity.ts";

// --- Sekcje pulpitu i etykiety ---
/** Sekcje pulpitu w stałej kolejności wyświetlania. */
const SECTIONS = ["tasks", "jobs", "agents", "activity", "results", "warnings"] as const;
/** Nazwa sekcji pulpitu. */
type Section = (typeof SECTIONS)[number];
/** Klucze obiektu danych należące do każdej sekcji. */
const SECTION_KEYS: Record<Section, readonly string[]> = {
  tasks: ["tasks"],
  jobs: ["jobs"],
  agents: ["agents"],
  activity: ["last_events"],
  results: ["results_dir", "results"],
  warnings: ["warnings"],
};
/** Klucze bazowe obiektu danych zwracane niezależnie od sekcji. */
const BASE_KEYS = ["schema_version", "generated_at", "session", "account", "server", "counters", "running"] as const;
/** Etykiety stanów zadań w tle. */
const JOB_LABELS: Record<string, string> = {
  running: STATUS_LABELS.running ?? "RUNNING",
  done: STATUS_LABELS.ok ?? "OK",
  failed: STATUS_LABELS.exited ?? "EXIT",
  stopped: STATUS_LABELS.stopped ?? "STOPPED",
  lost: "LOST",
};
/** Stany agenta liczone jako praca. */
const AGENT_WORKING_STATES = new Set(["starting", "working"]);
/** Liczniki wchodzące do etagu (bez `calls`, `ok`, `unchanged`, które zwiększa każde wywołanie). */
const ETAG_COUNTERS = ["error", "denied", "limit", "exited", "stopped", "masked", "truncated", "partial"] as const;
/** Własny wiersz dziennika narzędzia Status (pomijany w odcisku). */
const OWN_ROW = /^\d{2}:\d{2}:\d{2}Z .{10} Status\s/;

/** Ustawienia renderowania: granica przycięcia postępu i liczba pokazywanych zakończonych zadań. */
interface RenderOptions {
  progressMax: number;
  jobsFinishedShown: number;
}

/** Obiekt pulpitu w postaci luźnej (renderery tolerują brak pól). */
type Sparse = Record<string, unknown>;

// --- Odczyt obiektu odporny na brakujące pola ---
/** Liczba całkowita z wartości albo 0 (bool i inne typy liczone jako 0). */
function asInt(value: unknown): number {
  return typeof value === "number" && Number.isInteger(value) ? value : 0;
}

/** Obiekt pod kluczem albo pusty obiekt. */
function record(summary: Sparse, key: string): Record<string, unknown> {
  const value = summary[key];
  return typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

/** Lista obiektów pod kluczem (pozycje niebędące obiektami pomijane). */
function records(summary: Sparse, key: string): Record<string, unknown>[] {
  const value = summary[key];
  return Array.isArray(value) ? value.filter((item): item is Record<string, unknown> => typeof item === "object" && item !== null) : [];
}

/** Lista napisów pod kluczem. */
function strings(summary: Sparse, key: string): string[] {
  const value = summary[key];
  return Array.isArray(value) ? value.map((item) => String(item)) : [];
}

/** Liczba trwających zadań w tle. */
function runningJobs(summary: Sparse): number {
  return records(summary, "jobs").filter((job) => job.state === "running").length;
}

/** Liczba pracujących agentów. */
function workingAgents(summary: Sparse): number {
  return records(summary, "agents").filter((agent) => AGENT_WORKING_STATES.has(String(agent.state))).length;
}

// --- Czas ---
/** Czas `hh:mm:ss` z liczby milisekund; wartość ujemna daje `00:00:00`. */
function hms(milliseconds: number): string {
  const total = Math.max(0, Math.trunc(milliseconds / 1000));
  const two = (value: number): string => String(value).padStart(2, "0");
  return two(Math.trunc(total / 3600)) + ":" + two(Math.trunc((total % 3600) / 60)) + ":" + two(total % 60);
}

/** Czas od chwili ISO do `nowMs`; niepoprawny czas daje `--:--:--`. */
function elapsed(stamp: unknown, nowMs: number): string {
  const started = epoch(stamp);
  return started === undefined ? "--:--:--" : hms(nowMs - started);
}

// --- Wiersze tekstu ---
/** Wiersz zadań z dopiskiem o terminach tylko, gdy są zadania po terminie. */
function tasksLine(summary: Sparse): string {
  const tasks = record(summary, "tasks");
  const line = "Tasks: " + asInt(tasks.open) + " open (" + asInt(tasks.in_progress) + " in progress, " + asInt(tasks.blocked) + " blocked, " + asInt(tasks.ready) + " ready) · " + asInt(tasks.done) + " closed";
  return line + (asInt(tasks.overdue) ? " · overdue: " + asInt(tasks.overdue) : "");
}

/**
 * Pozycja zadania w tle: trwające z czasem, procentem, etykietą i postępem; nieudane z kodem i
 * chwilą.
 */
function jobEntry(job: Record<string, unknown>, nowMs: number, options: RenderOptions): string {
  const identifier = String(job.id ?? "-");
  const state = String(job.state ?? "");
  const label = JOB_LABELS[state] ?? (state.toUpperCase() || "-");
  if (state === "running") {
    const parts = [identifier + " " + label + " " + elapsed(job.since, nowMs)];
    if (typeof job.progress_pct === "number") parts.push(Math.round(job.progress_pct) + " %");
    if (job.label) parts.push(String(job.label));
    if (job.last_progress) parts.push("progress: " + clip(String(job.last_progress), options.progressMax));
    return parts.join(" · ");
  }
  if (state === "failed") {
    const moment = String(job.since ?? "").slice(11, 19);
    return identifier + " " + label + (Number.isInteger(job.exit_code) ? " " + String(job.exit_code) : "") + (moment ? " (" + moment + "Z)" : "");
  }
  return identifier + " " + label;
}

/** Pozycje zadań w tle: trwające i ostatnie zakończone, z liczbą ukrytych. */
function jobEntries(summary: Sparse, nowMs: number, options: RenderOptions): string[] {
  const jobs = records(summary, "jobs");
  const active = jobs.filter((job) => job.state === "running");
  const finished = jobs.filter((job) => job.state !== "running");
  const shown = [...active, ...finished.slice(Math.max(0, finished.length - options.jobsFinishedShown))];
  const hidden = finished.length - Math.min(finished.length, options.jobsFinishedShown);
  return [...shown.map((job) => jobEntry(job, nowMs, options)), ...(hidden ? ["… +" + hidden] : [])];
}

/** Wiersz `Jobs`; brak zadań daje `Jobs: none`. */
function jobsLine(summary: Sparse, nowMs: number, options: RenderOptions): string {
  const entries = jobEntries(summary, nowMs, options);
  return entries.length === 0 ? "Jobs: none" : "Jobs: " + entries.join(" · ");
}

/** Pozycja agenta: numer, typ, model, czas pracy i koszt z dwoma miejscami. */
function agentEntry(agent: Record<string, unknown>, nowMs: number): string {
  const price = typeof agent.cost_usd === "number" ? agent.cost_usd.toFixed(2) : "0.00";
  return String(agent.number ?? "-") + " " + String(agent.type || "-") + " " + String(agent.model || "-") + " " + elapsed(agent.started_at, nowMs) + " " + price + " USD";
}

/**
 * Wiersz `Agents`: pracujący z pozycjami i liczba zakończonych; brak agentów daje `Agents: none`.
 */
function agentsLine(summary: Sparse, nowMs: number): string {
  const agents = records(summary, "agents");
  if (agents.length === 0) return "Agents: none";
  const working = agents.filter((agent) => AGENT_WORKING_STATES.has(String(agent.state)));
  const finished = agents.length - working.length;
  const entries = working.map((agent) => agentEntry(agent, nowMs));
  if (finished) entries.push(finished + " finished");
  return "Agents: " + working.length + " working" + (working.length ? " — " : " · ") + entries.join(" · ");
}

/** Wiersze sekcji `Recent`: nagłówek z liczbą i wiersze dziennika. */
function activityLines(summary: Sparse): string[] {
  const rows = strings(summary, "last_events");
  return ["Recent (" + rows.length + "):", ...rows];
}

/** Wiersz `Results` z katalogiem i licznikami plików. */
function resultsLine(summary: Sparse): string {
  const results = record(summary, "results");
  return "Results: " + String(summary.results_dir ?? "-") + " (files: " + asInt(results.files) + ", reports: " + asInt(results.reports) + ", overflow: " + asInt(results.overflow) + ")";
}

/** Wiersz ostrzeżeń albo pusty napis, gdy ich brak. */
function warningsLine(summary: Sparse): string {
  const items = strings(summary, "warnings");
  return items.length ? "Warnings: " + items.join(" · ") : "";
}

/** Sekcje do pokazania w stałej kolejności; brak listy oznacza wszystkie. */
function chosen(sections: readonly Section[] | undefined): Section[] {
  return sections === undefined ? [...SECTIONS] : SECTIONS.filter((name) => sections.includes(name));
}

// --- Układy wyniku ---
/**
 * Układ tekstowy (verbosity normal): wiersze sekcji w stałej kolejności. Sekcja pusta ma postać
 * `<Nazwa>: brak`; wiersz ostrzeżeń znika, gdy ich brak; sam brak ostrzeżeń daje
 * `Warnings: none`.
 */
function renderText(summary: Sparse, sections: readonly Section[] | undefined, nowMs: number, options: RenderOptions): string {
  const lines: string[] = [];
  for (const name of chosen(sections)) {
    if (name === "tasks") lines.push(tasksLine(summary));
    else if (name === "jobs") lines.push(jobsLine(summary, nowMs, options));
    else if (name === "agents") lines.push(agentsLine(summary, nowMs));
    else if (name === "activity") lines.push(...activityLines(summary));
    else if (name === "results") lines.push(resultsLine(summary));
    else if (warningsLine(summary)) lines.push(warningsLine(summary));
  }
  return lines.length ? lines.join("\n") : "Warnings: none";
}

/**
 * Jeden wiersz (verbosity quiet): zadania otwarte/zamknięte, joby w toku, agenci, odmowy i błędy.
 */
function renderQuiet(summary: Sparse): string {
  const tasks = record(summary, "tasks");
  const counters = record(summary, "counters");
  return "OK tasks " + asInt(tasks.open) + "/" + asInt(tasks.done) + " · jobs " + runningJobs(summary) + " · agents " + workingAgents(summary) + " · denied " + asInt(counters.denied) + " · errors " + asInt(counters.error);
}

/** Wiersz `Liczniki` dodawany w verbosity verbose. */
function renderCounters(summary: Sparse): string {
  const counters = record(summary, "counters");
  const names: [string, string][] = [["calls", "calls"], ["ok", "ok"], ["errors", "error"], ["denied", "denied"], ["limits", "limit"], ["exits", "exited"], ["masked", "masked"], ["truncated", "truncated"]];
  return "Counters: " + names.map(([label, key]) => label + " " + asInt(counters[key])).join(", ");
}

/** Postać compact: wiersz quiet i sekcja `Recent`, gdy jest wybrana. */
function renderCompact(summary: Sparse, sections: readonly Section[] | undefined): string {
  const lines = [renderQuiet(summary)];
  if (chosen(sections).includes("activity")) lines.push(...activityLines(summary));
  return lines.join("\n");
}

/** Pulpit jako Markdown: sekcje jako nagłówki `###` z listami, oddzielone pustym wierszem. */
function renderMarkdown(summary: Sparse, sections: readonly Section[] | undefined, nowMs: number, options: RenderOptions): string {
  const blocks: string[] = [];
  for (const name of chosen(sections)) {
    if (name === "tasks") {
      const tasks = record(summary, "tasks");
      const items = ["open: " + asInt(tasks.open) + " (in progress " + asInt(tasks.in_progress) + ", blocked " + asInt(tasks.blocked) + ", ready " + asInt(tasks.ready) + ")", "closed: " + asInt(tasks.done)];
      if (asInt(tasks.overdue)) items.push("overdue: " + asInt(tasks.overdue));
      blocks.push("### Tasks\n" + items.map((item) => "- " + item).join("\n"));
    } else if (name === "jobs") {
      const entries = jobEntries(summary, nowMs, options);
      blocks.push("### Jobs\n" + (entries.length ? entries : ["none"]).map((entry) => "- " + entry).join("\n"));
    } else if (name === "agents") {
      blocks.push("### Agents\n" + markdownAgents(summary, nowMs).join("\n"));
    } else if (name === "activity") {
      const rows = strings(summary, "last_events");
      blocks.push("### Recent (" + rows.length + ")" + (rows.length ? "\n" + rows.map((row) => "- " + row).join("\n") : ""));
    } else if (name === "results") {
      const results = record(summary, "results");
      blocks.push("### Results\n- directory: " + String(summary.results_dir ?? "-") + "\n- files: " + asInt(results.files) + " · reports: " + asInt(results.reports) + " · overflow: " + asInt(results.overflow));
    } else {
      const items = strings(summary, "warnings");
      if (items.length) blocks.push("### Warnings\n" + items.map((item) => "- " + item).join("\n"));
    }
  }
  return blocks.length ? blocks.join("\n\n") : "### Warnings\n- none";
}

/** Pozycje Markdown sekcji agentów: liczba pracujących, pozycje i liczba zakończonych. */
function markdownAgents(summary: Sparse, nowMs: number): string[] {
  const agents = records(summary, "agents");
  if (agents.length === 0) return ["- none"];
  const working = agents.filter((agent) => AGENT_WORKING_STATES.has(String(agent.state)));
  const rows = ["- working: " + working.length, ...working.map((agent) => "- " + agentEntry(agent, nowMs))];
  return agents.length > working.length ? [...rows, "- finished: " + (agents.length - working.length)] : rows;
}

// --- Odcisk do etagu i dane wyniku ---
/**
 * Odcisk pulpitu: wybrane sekcje bez `generated_at`, liczniki bez `calls`, `ok` i `unchanged`,
 * `running`, a dziennik (`rows` = szeroki ogon) bez własnych wierszy Status, przycięty do `lines`.
 */
function fingerprint(summary: Sparse, rows: string[], sections: readonly Section[], lines: number): Record<string, unknown> {
  const keys = new Set(sections.flatMap((name) => SECTION_KEYS[name]));
  const stable: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(summary)) if (keys.has(key) && key !== "last_events") stable[key] = value;
  const counters = record(summary, "counters");
  stable.counters = Object.fromEntries(ETAG_COUNTERS.map((key) => [key, counters[key] ?? null]));
  stable.running = summary.running ?? [];
  if (sections.includes("activity")) stable.last_events = lines > 0 ? rows.filter((row) => !OWN_ROW.test(row)).slice(-lines) : [];
  return stable;
}

/** Dane wyniku: klucze bazowe i klucze wybranych sekcji. */
function sectionData(summary: Sparse, sections: readonly Section[]): Record<string, unknown> {
  const keys = new Set<string>([...BASE_KEYS, ...sections.flatMap((name) => SECTION_KEYS[name])]);
  const result: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(summary)) if (keys.has(key)) result[key] = value;
  return result;
}

export {
  SECTIONS,
  SECTION_KEYS,
  BASE_KEYS,
  JOB_LABELS,
  AGENT_WORKING_STATES,
  asInt,
  record,
  records,
  runningJobs,
  workingAgents,
  hms,
  elapsed,
  renderText,
  renderQuiet,
  renderCounters,
  renderCompact,
  renderMarkdown,
  fingerprint,
  sectionData,
};
export type { Section, RenderOptions, Sparse };
