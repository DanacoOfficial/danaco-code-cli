// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// Danaco Code — moduł work-mode/gateway-runner.
//
// Odpowiedzialność: moduł uruchamia procesy Code CLI przez launcher na potrzeby nadzorcy,
// weryfikatora oraz debugera, składa polecenie uruchomienia profilu, rozpoznaje odmowę launchera i
// błąd bramy oraz ustala pochodzenie wyniku na podstawie znacznika zakresu.
//
// Zależności: biblioteki standardowe node:crypto i node:fs, moduł config (grupy zmiennych), typ
// HookMessages, moduły python-format i gate/python oraz moduły pomocnicze work-mode.
//
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Holding Group Sp. z o.o.

import { createHash } from "node:crypto";
import { accessSync, constants, statSync } from "node:fs";
import { readGroup } from "../../../config/index.ts";
import type { EnvSource } from "../../../config/index.ts";
import type { HookMessages } from "../messages.ts";
import { pythonSplitLines, pythonStrip, render } from "../python-format.ts";
import { compareText, pyRepr, pyStr } from "../gate/python.ts";
import { GATEWAY } from "./gateway-accounts.ts";
import { PythonRuntimeError } from "./python-errors.ts";
import { runProcess, decodeLossy } from "./python-process.ts";
import { headCodePoints } from "./python-io.ts";
import { isPyDict, parsePythonJson, pyTruthy } from "./python-value.ts";
import type { PyDict, PyValue } from "./python-value.ts";

/** Zbiór stałych konfigurujących uruchomienie launchera: ścieżki systemowe, prefiksy oraz wzorce. */
const SYSTEM_PATH: readonly string[] = ["/usr/local/sbin", "/usr/local/bin", "/usr/sbin", "/usr/bin", "/sbin", "/bin"];
const LAUNCHER_REFUSAL_PREFIX = "launcher:";
const SUPERVISOR_SCOPE_PREFIX = "danaco-agent-supervisor-";
const PROFILE_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*\/[a-z0-9]+(?:-[a-z0-9]+)*$/;
const VARIABLE_NAME = /^[A-Z][A-Z0-9_]*$/;
const LIMIT_MARKERS: readonly string[] = ["limit", "quota", "overloaded", "credit balance"];
const AUTH_MARKERS: readonly string[] = ["authenticate", "oauth", "expired", "unauthorized", "invalid token", "invalid api key", "login"];

/** Znacznik zakresu nadzorcy: katalog domyślny i odczyt wyniku zakresu. */
interface MarkerPort {
  readonly directory: string;
  supervisorResult(scope: string, directory: string, requireRoot: boolean): PyDict | null;
}

/** Zależności runnera: komunikaty, środowisko, nazwa hosta, konto procesu i znaczniki zakresu. */
interface GatewayDeps {
  readonly messages: HookMessages;
  readonly env: EnvSource;
  readonly nodeName: string;
  readonly account: () => string;
  readonly marker: MarkerPort | null;
  readonly randomBytes: (length: number) => Uint8Array;
}

/** Wynik procesu launchera: kod, wyjścia i pochodzenie wyniku. */
interface GatewayResult {
  readonly args: readonly string[];
  readonly returncode: number;
  readonly stdout: string;
  readonly stderr: string;
  readonly origin: PyDict | null;
  readonly scope: string | null;
  readonly profile: string;
}

/** Opcje wywołania runnera. */
interface RunOptions {
  readonly arguments?: readonly string[];
  readonly cwd?: string | null;
  readonly backgroundEnvironment?: PyDict | null;
  readonly supervisorScope?: boolean;
}

/** Wywołanie runnera wstrzykiwane do modułów trybów pracy. */
type GatewayRun = (profile: string, model: string | null, prompt: string, timeout: number, config: PyDict, options?: RunOptions) => GatewayResult;

/**
 * Ścieżka launchera z konfiguracji wywołującego albo magazynu serwera; brak programu to wyjątek.
 */
function launcherProgram(deps: GatewayDeps, config: PyDict): string {
  const configured = config["launcher"];
  const server = deps.nodeName.split(".")[0] as string;
  const path = pyStr(pyTruthy(configured) ? configured : render(readGroup(GATEWAY, deps.env).LAUNCHER_PATH_PATTERN, { server }));
  let executable = false;
  try {
    executable = statSync(path).isFile();
    if (executable) accessSync(path, constants.X_OK);
  } catch {
    executable = false;
  }
  if (!executable) throw new PythonRuntimeError(deps.messages.text("work_mode.gateway.launcher_missing", { path }));
  return path;
}

/** Środowisko procesu launchera. */
function launcherEnvironment(env: EnvSource): Record<string, string> {
  return { PATH: SYSTEM_PATH.join(":"), LANG: env["LANG"] || "C.UTF-8", TERM: env["TERM"] || "dumb" };
}

/** Opcje `--background-env` w kolejności nazw. */
function backgroundOptions(environment: PyDict | null | undefined): string[] {
  const options: string[] = [];
  for (const name of Object.keys(environment ?? {}).sort(compareText)) {
    if (!VARIABLE_NAME.test(name)) throw new PythonRuntimeError(`zła nazwa zmiennej procesu w tle: ${pyRepr(name)}`);
    options.push("--background-env", `${name}=${pyStr((environment as PyDict)[name])}`);
  }
  return options;
}

/**
 * Polecenie `<launcher> --profile … [--role background …] [--result-pipe …] -- [--model …]
 * <argumenty>`.
 */
function profileCommand(deps: GatewayDeps, profile: string, config: PyDict, model: string | null, args: readonly string[] = [],
  scopeId: string | null = null, backgroundEnvironment: PyDict | null = null): string[] {
  if (!PROFILE_PATTERN.test(profile || "")) throw new PythonRuntimeError(`identyfikator profilu ma postać <project>/<profile>: ${pyRepr(profile)}`);
  const command = [launcherProgram(deps, config), "--profile", profile];
  if (backgroundEnvironment && pyTruthy(backgroundEnvironment)) command.push("--role", "background", ...backgroundOptions(backgroundEnvironment));
  if (scopeId) command.push("--result-pipe", "--scope-id", scopeId);
  command.push("--");
  if (model) command.push("--model", model);
  return [...command, ...args];
}

/** Jedyny obiekt JSON albo ostatni wiersz `{"type": "result", …}`. */
function resultEnvelope(stdout: string): PyDict | null {
  try {
    const envelope = parsePythonJson(stdout);
    return isPyDict(envelope) ? envelope : null;
  } catch {
    // Wynik nie jest całościowym obiektem JSON, dlatego następuje wyszukanie wiersza wyniku.
  }
  for (const line of pythonSplitLines(stdout).reverse()) {
    if (line.startsWith("{") && line.replaceAll(" ", "").includes('"type":"result"')) {
      try {
        return parsePythonJson(line) as PyDict;
      } catch {
        return null;
      }
    }
  }
  return null;
}

/** "limit", "uwierzytelnienie" albo null (sukces lub błąd, przy którym ponowienie nic nie da). */
function errorKind(result: Pick<GatewayResult, "stdout" | "stderr" | "returncode">): string | null {
  const envelope = resultEnvelope(result.stdout);
  const failed = result.returncode !== 0 || (envelope !== null && pyTruthy(envelope["is_error"]));
  if (!failed) return null;
  const text = ((envelope !== null ? pyStr(envelope["result"] ?? null) : "") + " " + (result.stderr || "")).toLowerCase();
  if (AUTH_MARKERS.some((marker) => text.includes(marker))) return "uwierzytelnienie";
  if (LIMIT_MARKERS.some((marker) => text.includes(marker))) return "limit";
  return null;
}

/** Treść odmowy launchera, gdy proces nie wystartował. */
function launcherRefusal(stdout: Uint8Array | string, returncode: number, stderr: string): string | null {
  if (stdout.length > 0 || returncode === 0) return null;
  const lines = pythonSplitLines(stderr || "").map((line) => pythonStrip(line)).filter((line) => line !== "");
  const last = lines[lines.length - 1];
  if (last !== undefined && last.startsWith(LAUNCHER_REFUSAL_PREFIX)) return pythonStrip(last.slice(LAUNCHER_REFUSAL_PREFIX.length));
  return null;
}

/**
 * Znacznik zakresu nadzorcy ze skrótem wyniku; ustawienia `marker_verification` tylko z
 * konfiguracji prób.
 */
function markerResult(deps: GatewayDeps, scope: string, config: PyDict): PyDict | null {
  if (deps.marker === null) return null;
  const raw = config["marker_verification"];
  const settings: PyDict = pyTruthy(raw) ? (raw as PyDict) : {};
  const directory = settings["directory"];
  return deps.marker.supervisorResult(scope, pyTruthy(directory) ? (directory as string) : deps.marker.directory, settings["require_root"] !== false);
}

/** Pochodzenie wyniku: znacznik roota opisuje ten profil i konto, a skrót wyjścia się zgadza. */
function resultOrigin(deps: GatewayDeps, profile: string, scope: string, stdout: Uint8Array, config: PyDict): PyDict | null {
  const digest = createHash("sha256").update(stdout).digest("hex");
  const marker = markerResult(deps, scope, config);
  if (!marker || !pyTruthy(marker) || marker["result_sha256"] !== digest || marker["profile"] !== profile || marker["account"] !== deps.account()) return null;
  return { scope, profile, sha256: digest };
}

/**
 * Proces profilu przez launcher z zadaniem na standardowym wejściu; odmowa launchera lub bramy to
 * wyjątek.
 */
function runLauncher(deps: GatewayDeps, profile: string, model: string | null, prompt: string, timeout: number, config: PyDict, options: RunOptions = {}): GatewayResult {
  const scopeId = options.supervisorScope === true ? Buffer.from(deps.randomBytes(4)).toString("hex") : null;
  const command = profileCommand(deps, profile, config, model, options.arguments ?? [], scopeId, options.backgroundEnvironment ?? null);
  const process = runProcess(command, { input: Buffer.from(prompt, "utf-8"), timeoutSeconds: timeout, env: launcherEnvironment(deps.env), cwd: options.cwd ?? null });
  const stderr = decodeLossy(process.stderrBytes);
  const refusal = launcherRefusal(process.stdoutBytes, process.returncode, stderr);
  if (refusal !== null) throw new PythonRuntimeError(deps.messages.text("work_mode.gateway.launcher_refused", { reason: headCodePoints(refusal, 300) }));
  const scope = scopeId ? `${SUPERVISOR_SCOPE_PREFIX}${scopeId}` : null;
  let origin = scope ? resultOrigin(deps, profile, scope, process.stdoutBytes, config) : null;
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(process.stdoutBytes);
  } catch {
    text = decodeLossy(process.stdoutBytes);
    origin = null;
  }
  const result: GatewayResult = { args: command, returncode: process.returncode, stdout: text, stderr, origin, scope, profile };
  const kind = errorKind(result);
  if (kind !== null) throw new PythonRuntimeError(deps.messages.text("work_mode.gateway.request_failed", { reason: kind }));
  return result;
}

/** Wywołanie runnera związane z zależnościami. */
function bindGatewayRun(deps: GatewayDeps): GatewayRun {
  return (profile, model, prompt, timeout, config, options) => runLauncher(deps, profile, model, prompt, timeout, config, options);
}

export { launcherProgram, launcherEnvironment, backgroundOptions, profileCommand, resultEnvelope, errorKind, launcherRefusal, markerResult, resultOrigin, runLauncher, bindGatewayRun };
export type { MarkerPort, GatewayDeps, GatewayResult, GatewayRun, RunOptions, PyValue };

// Copyright (c) 2026 Danaco Holding Group Sp. z o.o. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe; wykorzystanie i redystrybucja wyłącznie na podstawie odrębnej licencji.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
