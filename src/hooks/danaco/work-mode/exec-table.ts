// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// Danaco Code — moduł work-mode/exec-table.
//
// Odpowiedzialność: moduł definiuje deklaratywną tabelę wykonawców poleceń grup sesji, śledzenia,
// bramy oraz zasobów. Każdy wpis określa rodzaj wykonawcy (flaga, program, funkcja wewnętrzna, brak,
// wpis wycofany, widok bramy), grupę, klasę (natychmiastowe albo widok), wymaganie potwierdzenia
// dla poleceń zmieniających stan, program oraz pola szczegółowe właściwe rodzajowi.
//
// Zależności: brak zależności zewnętrznych.
//
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Holding Group Sp. z o.o.

/** Wpis wykonawcy polecenia: pola wspólne i szczegółowe rodzaju. */
interface ExecSpec {
  rodzaj: string;
  grupa: string;
  program: string;
  klasa: string;
  potwierdz: boolean;
  [key: string]: unknown;
}

/** Stała dotyczy: tabela wykonawców po identyfikatorze polecenia z katalogu. */
const EXEC: Record<string, ExecSpec> = {};

/** Typ dotyczy: dane szczegółowe wpisu. */
type ExecData = Record<string, unknown>;

/**
 * Dodaje wpis wykonawcy polecenia do tabeli pod zadanym identyfikatorem.
 *
 * @param id Identyfikator polecenia.
 * @param rodzaj Rodzaj wykonawcy.
 * @param grupa Grupa polecenia.
 * @param program Nazwa programu albo źródła wykonawcy.
 * @param klasa Klasa wykonawcy: natychmiastowe albo widok.
 * @param potwierdz Znacznik wymagania potwierdzenia dla poleceń zmieniających stan.
 * @param data Pola szczegółowe właściwe rodzajowi wpisu.
 * @returns Brak wartości; dodanie wpisu jest efektem ubocznym na tabeli wykonawców.
 */
function add(id: string, rodzaj: string, grupa: string, program = "", klasa = "widok", potwierdz = false, data: ExecData = {}): void {
  EXEC[id] = { rodzaj, grupa, program, klasa, potwierdz, ...data };
}

/**
 * Dodaje wpis flagi zapisywanej w stanie sesji pod wskazanym kluczem.
 *
 * @param id Identyfikator polecenia.
 * @param grupa Grupa polecenia.
 * @param key Klucz albo klucze stanu sesji ustawiane przez polecenie.
 * @param value Wartość zapisywana pod kluczem.
 * @param arg Opis argumentu polecenia.
 * @param required Znacznik wymagania argumentu.
 * @returns Brak wartości; dodanie wpisu jest efektem ubocznym na tabeli wykonawców.
 */
function flag(id: string, grupa: string, key: string | string[], value: unknown = true, arg = "", required = false): void {
  add(id, "flag", grupa, "stan sesji", "natychmiastowe", false, { key, value, arg, required });
}

/**
 * Dodaje wpis programu uruchamianego poleceniem.
 *
 * @param id Identyfikator polecenia.
 * @param grupa Grupa polecenia.
 * @param name Nazwa programu.
 * @param argv Argumenty uruchomienia programu.
 * @param confirm Znacznik wymagania potwierdzenia.
 * @param timeout Limit czasu uruchomienia w sekundach.
 * @param data Dodatkowe pola szczegółowe wpisu.
 * @returns Brak wartości; dodanie wpisu jest efektem ubocznym na tabeli wykonawców.
 */
function program(id: string, grupa: string, name: string, argv: string[], confirm = false, timeout = 15, data: ExecData = {}): void {
  add(id, "program", grupa, name, "widok", confirm, { argv, timeout, ...data });
}

/**
 * Dodaje wpis polecenia, dla którego program docelowy nie jest dostępny.
 *
 * @param id Identyfikator polecenia.
 * @param grupa Grupa polecenia.
 * @param name Nazwa brakującego programu.
 * @param confirm Znacznik wymagania potwierdzenia.
 * @returns Brak wartości; dodanie wpisu jest efektem ubocznym na tabeli wykonawców.
 */
function missing(id: string, grupa: string, name: string, confirm = false): void {
  add(id, "missing", grupa, name, "widok", confirm);
}

/**
 * Dodaje wpis polecenia obsługiwanego przez funkcję wewnętrzną.
 *
 * @param id Identyfikator polecenia.
 * @param grupa Grupa polecenia.
 * @param fn Nazwa funkcji wewnętrznej obsługującej polecenie.
 * @param executor Źródło danych wykorzystywane przez funkcję.
 * @param confirm Znacznik wymagania potwierdzenia.
 * @param data Dodatkowe pola szczegółowe wpisu.
 * @returns Brak wartości; dodanie wpisu jest efektem ubocznym na tabeli wykonawców.
 */
function internal(id: string, grupa: string, fn: string, executor: string, confirm = false, data: ExecData = {}): void {
  add(id, "internal", grupa, executor, "widok", confirm, { funkcja: fn, ...data });
}

for (const id of ["account-list", "account-info", "account-usage", "account-cost", "account-balance", "account-refresh", "billing",
  "billing-month", "billing-day", "billing-session", "billing-model", "billing-account", "billing-export", "billing-detail",
  "billing-summary"]) add(id, "gate-view", "GATE", "account_billing.py", "widok", false, { alias: id });
for (const [id, alias] of [["gateway-usage", "account-usage"], ["gateway-limits", "account-balance"],
  ["gateway-accounts", "account-list"], ["gateway-cost", "billing"]] as const) {
  add(id, "gate-view", "GATE", "account_billing.py", "widok", false, { alias });
}
flag("account-set", "GATE", "konto_preferowane", "arg", "account-N", true);
flag("account-pin", "GATE", "konto_przypiete", "arg", "account-N");
flag("account-protect", "GATE", "konto_przypiete", "arg", "account-N");
flag("account-release", "GATE", "konto_przypiete", null);
add("account-reset", "flag", "GATE", "stan sesji", "natychmiastowe", true,
  { key: ["konto_preferowane", "konto_przypiete"], value: null, arg: "", required: false });
missing("account-rotate", "GATE", "danaco-api-gateway account-rotate", true);
program("account-recover", "GATE", "danaco-api-gateway", ["timeout-accounts", "probe", "{arg0}"], true, 60, { required: 1 });
flag("danaco-account-switch-on", "GATE", "account_switch", true);
flag("danaco-account-switch-off", "GATE", "account_switch", false);
flag("danaco-model-fallback-on", "GATE", "model_fallback", "arg", "model");
flag("danaco-model-fallback-off", "GATE", "model_fallback", false);
flag("danaco-gateway-direct-on", "GATE", "gateway_direct", true);
flag("danaco-gateway-direct-off", "GATE", "gateway_direct", false);
flag("model-set", "GATE", "model_wybrany", "arg", "model", true);
flag("model-switch", "GATE", "model_wybrany", "arg", "model", true);
flag("model-restore", "GATE", "model_wybrany", null);
flag("model-reset", "GATE", "model_wybrany", null);
flag("model-pin", "GATE", "model_przypiety", true);
flag("model-limit-on", "GATE", "model_limit", "arg", "tokeny|Nk|Nm");
flag("model-limit-off", "GATE", "model_limit", false);
internal("model-list", "GATE", "model_list", "cost-rates.json");
internal("gateway-models", "GATE", "model_list", "cost-rates.json");
internal("model-info", "GATE", "model_cost", "reports.py");
internal("model-cost", "GATE", "model_cost", "reports.py");
internal("model-usage", "GATE", "model_cost", "reports.py");
missing("model-benchmark", "GATE", "danaco-api-gateway model-benchmark");
missing("model-compare", "GATE", "danaco-api-gateway model-compare");
program("gateway-status", "GATE", "danaco-api-gateway", ["status"]);
program("gateway-info", "GATE", "danaco-api-gateway", ["status"]);
program("gateway-health", "GATE", "danaco-api-gateway", ["status", "--health"]);
program("gateway-logs", "GATE", "journalctl", ["--no-pager", "-q", "-n", "{n}", "-u", "danaco-api-gateway"], false, 15, { n_default: 30 });
missing("gateway-reload", "GATE", "danaco-api-gateway reload", true);
missing("gateway-restart", "GATE", "danaco-api-gateway restart", true);
missing("gateway-queue", "GATE", "danaco-api-gateway queue");
add("gateway-cache-clear", "removed", "GATE", "");
missing("billing-forecast", "GATE", "danaco-api-gateway billing-forecast");
flag("billing-alert-on", "GATE", "billing_alert", "arg", "USD", true);
flag("billing-alert-off", "GATE", "billing_alert", false);
flag("billing-limit-on", "GATE", "billing_limit", "arg", "USD", true);
flag("billing-limit-off", "GATE", "billing_limit", false);
add("billing-reset", "flag", "GATE", "stan sesji", "natychmiastowe", true,
  { key: "billing_reset_od", value: "teraz", arg: "", required: false });

internal("program-list", "RESOURCES", "program_list", "registry/*.json");
internal("program-category", "RESOURCES", "program_list", "registry/*.json");
internal("program-info", "RESOURCES", "program_info", "registry/*.json", false, { pole: "info" });
internal("program-doc", "RESOURCES", "program_info", "registry/*.json", false, { pole: "doc" });
internal("program-skill", "RESOURCES", "program_info", "registry/*.json", false, { pole: "skill" });
internal("program-version", "RESOURCES", "program_info", "registry/*.json", false, { pole: "version" });
internal("program-search", "RESOURCES", "program_search", "registry/*.json");
internal("program-check", "RESOURCES", "program_check", "registry/*.json");
missing("program-run", "RESOURCES", "danaco_programs_run");
missing("program-install", "RESOURCES", "danaco-registry install");
missing("program-upgrade", "RESOURCES", "danaco-registry upgrade");
missing("program-rollback", "RESOURCES", "danaco-registry rollback");
program("program-remove", "RESOURCES", "danaco-registry", ["usun", "{arg0}"], true, 20, { required: 1 });
flag("danaco-program-sandbox-on", "RESOURCES", "program_sandbox", true);
flag("danaco-program-sandbox-off", "RESOURCES", "program_sandbox", false);
flag("danaco-vm-share-on", "RESOURCES", "vm_share", true);
flag("danaco-vm-share-off", "RESOURCES", "vm_share", false);
internal("vm-list", "RESOURCES", "vm_zones", "danaco-vm");
internal("vm-info", "RESOURCES", "vm_zones", "danaco-vm", false, { info: true });
internal("vm-queue", "RESOURCES", "vm_zones", "danaco-vm", false, { kolejka: true });
internal("vm-start", "RESOURCES", "vm_operation", "danaco-vm", false, { operacja: "start" });
internal("vm-stop", "RESOURCES", "vm_operation", "danaco-vm", true, { operacja: "stop" });
internal("vm-exec", "RESOURCES", "vm_operation", "danaco-vm", true, { operacja: "exec" });
internal("vm-screenshot", "RESOURCES", "vm_operation", "danaco-vm", false, { operacja: "ekran" });
internal("vm-send", "RESOURCES", "vm_operation", "danaco-vm", false, { operacja: "przeslij" });
internal("vm-fetch", "RESOURCES", "vm_operation", "danaco-vm", false, { operacja: "pobierz" });
internal("vm-reset", "RESOURCES", "vm_operation", "danaco-vm", true, { operacja: "reset" });
program("vm-logs", "RESOURCES", "journalctl", ["--no-pager", "-q", "-n", "{n}", "-u", "danaco-vm-broker"], false, 15, { n_default: 30 });
add("vm-snapshot", "removed", "RESOURCES", "");
add("vm-restore", "removed", "RESOURCES", "");

for (const [id, source] of [["log-session", "sesja"], ["log-hook", "hook"], ["log-system", "system"],
  ["log-audit", "audit"], ["log-tail", "sesja"]] as const) internal(id, "TRACKER", "log_show", "dziennik.jsonl", false, { zrodlo: source });
internal("log-search", "TRACKER", "log_search", "dziennik.jsonl");
internal("log-filter", "TRACKER", "log_search", "dziennik.jsonl");
internal("log-stats", "TRACKER", "log_stats", "dziennik.jsonl");
internal("log-export", "TRACKER", "log_export", "dziennik.jsonl");
internal("log-archive", "TRACKER", "log_archive", "dziennik.jsonl");
internal("log-rotate", "TRACKER", "log_rotate", "dziennik.jsonl");
internal("log-check", "TRACKER", "log_check", "dziennik.jsonl");
internal("log-purge", "TRACKER", "log_purge", "dziennik.jsonl", true);
flag("log-level-on", "TRACKER", "log_level", "szczegolowy");
flag("log-level-off", "TRACKER", "log_level", "standardowy");

internal("agent-start", "SESSION", "agent_start", "background_agents.py");
internal("agent-stop", "SESSION", "agent_stop", "background_agents.py");
missing("agent-pause", "SESSION", "danaco-agent pause");
internal("agent-list", "SESSION", "agent_list", "background_agents.py");
internal("agent-stats", "SESSION", "agent_stats", "background_agents.py");
internal("agent-info", "SESSION", "agent_info", "background_agents.py", false, { pole: "info" });
internal("agent-cost", "SESSION", "agent_info", "background_agents.py", false, { pole: "cost" });
internal("agent-worktree", "SESSION", "agent_info", "background_agents.py", false, { pole: "worktree" });
internal("agent-logs", "SESSION", "agent_logs", "background_agents.py");
internal("agent-send", "SESSION", "agent_send", "background_agents.py");
internal("agent-resume", "SESSION", "agent_send", "background_agents.py", false, { tekst: "Wznów przerwaną pracę." });
internal("agent-restart", "SESSION", "agent_send", "background_agents.py", false, { tekst: "Rozpocznij pracę od ostatniego kroku." });
internal("agent-result", "SESSION", "agent_result", "background_agents.py");
add("agent-priority", "removed", "SESSION", "");
add("agent-cleanup", "removed", "SESSION", "");

/** Stała dotyczy: klucze `state["flagi"]` ustawiane przez polecenia rodzaju `flag`. */
const FLAG_KEYS: readonly string[] = [...new Set(Object.values(EXEC).filter((spec) => spec.rodzaj === "flag")
  .flatMap((spec) => (Array.isArray(spec.key) ? (spec.key as string[]) : [spec.key as string])))].sort();

/** Stała dotyczy: huby poleceń grup. */
const HUBS: Readonly<Record<string, string>> = {
  "hub-mode": "MODE",
  "hub-guard": "GUARD",
  "hub-sup": "SUPERVISION",
  "hub-ses": "SESSION",
  "hub-track": "TRACKER",
  "hub-gate": "GATE",
  "hub-res": "RESOURCES",
};
for (const [hub, group] of Object.entries(HUBS)) internal(hub, group, "hub", "command-catalog.json", false, { grupa_huba: group });

export { EXEC, FLAG_KEYS, HUBS };
export type { ExecSpec };

// Copyright (c) 2026 Danaco Holding Group Sp. z o.o. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe; wykorzystanie i redystrybucja wyłącznie na podstawie odrębnej licencji.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
