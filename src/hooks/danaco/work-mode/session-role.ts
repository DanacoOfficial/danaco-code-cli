// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// Danaco Code — moduł work-mode/session-role.
//
// Odpowiedzialność: moduł ustala rolę rozmówcy na podstawie konta sesji, obsługuje uwierzytelnienie
// oraz warunki dołączania znacznika roli, rozpoznając pochodzenie tury. Błędy odczytu plików i danych
// JSON są obsługiwane wewnątrz poszczególnych operacji.
//
// Zależności: biblioteka standardowa node:fs, moduł config (grupy zmiennych), moduły python-format,
// python-regex oraz moduły work-mode python-io, notice i python-value.
//
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Holding Group Sp. z o.o.

import { readFileSync } from "node:fs";
import { defineGroup, readGroup, readHead } from "../../../config/index.ts";
import type { EnvSource } from "../../../config/index.ts";
import { pythonStrip } from "../python-format.ts";
import { pythonRegex } from "../python-regex.ts";
import { decodeUtf8, isOsError, readFirstLines } from "./python-io.ts";
import { routeNotice } from "./notice.ts";
import type { NoticeDeps } from "./notice.ts";
import { isPyDict, parsePythonJson, pyStr, pyTruthy } from "./python-value.ts";
import type { PyDict } from "./python-value.ts";

/** Głowa grupy warunków znacznika roli; brak oznacza włączoną. */
const MARKER_RULES = defineGroup("ROLE_MARKER_RULES_ENABLED", {});

/** Zmienne warunków znacznika roli. */
const ROLE_MARKER = defineGroup("ROLE_MARKER", {
  ORIGIN_KINDS: { kind: "optional" },
  ORIGIN_UNKNOWN: { kind: "optional" },
  FORK_AUTH_INHERIT: { kind: "optional" },
});

/** Konta sesji deweloperskich z kodu. */
const DEVELOPER_ACCOUNTS: readonly string[] = ["danaco-official", "danaco-diagnostic-agent"];

/** Role rozmówcy. */
const DEVELOPER = "developer";
const USER = "user";

/** Rodzaje pochodzenia tury i wartości przyjmowane. */
const ORIGIN_KINDS: readonly string[] = ["human", "task-notification", "system", "*"];
const ORIGIN_UNKNOWN_CHOICES: readonly string[] = ["human", "deny"];
const ORIGIN_UNKNOWN = "unknown";

/** Uruchomienia z harmonogramu. */
const SCHEDULED_ORIGIN_KINDS: readonly string[] = ["cron", "scheduled", "scheduled-task", "scheduled_task"];

/** Treść wiadomości systemowej. */
const SYSTEM_CONTENT = pythonRegex(
  "^\\s*<(task-notification|system-reminder|local-command|command-name|command-message|bash-|user-prompt-submit-hook)",
  { ignoreCase: true },
);

/** Treść powiadomienia o zadaniu. */
const NOTIFICATION_CONTENT = pythonRegex("^\\s*<task-notification", { ignoreCase: true });

/** Rodzaj wiadomości innej sesji i liczba przeglądanych wierszy transkryptu. */
const PEER = "peer";
const FORK_SCAN_ROWS = 400;

/** Identyfikator sesji. */
const SESSION_ID = pythonRegex("^[A-Za-z0-9][A-Za-z0-9-]{7,63}$");

/** Rozstrzygnięcie znacznika zakresu bieżącego procesu. */
interface MarkerDecision {
  readonly mode?: string | null;
  readonly marker?: PyDict | null;
}

/** Moduł znacznika zakresu (`session_marker`). */
interface SessionMarkers {
  readonly MODE_MARKER: string;
  decision(): MarkerDecision | null;
  unlockedByMarker(decision: MarkerDecision): boolean;
}

/** Odblokowanie hasłem (moduł `password`). */
interface PasswordChecks {
  unlockedFlag(sessionId: string): boolean;
  unlockedByParent(): boolean;
}

/** Pochodzenie tury z transkryptu (moduł `transcript`). */
interface TranscriptOrigin {
  originByPromptId(path: string, promptId: string): string | null;
}

/** Zależności roli: komunikaty, środowisko, plik, moduły opcjonalne i konto procesu. */
interface SessionRoleDeps {
  readonly notice: NoticeDeps;
  readonly env: EnvSource;
  readonly configFile: string;
  readonly peerPrefix: string;
  readonly markers: SessionMarkers | null;
  readonly password: PasswordChecks | null;
  readonly transcript: TranscriptOrigin | null;
  readonly uidAccount: () => string;
}

/** Wartość przełącznika zmiennej konta: `1` włącza, `0` wyłącza, inna daje wartość domyślną. */
function switchValue(value: string | undefined, fallback: boolean): boolean {
  const text = pythonStrip(value ?? "");
  return text === "1" ? true : text === "0" ? false : fallback;
}

/** Rola, konto sesji i uwierzytelnienie rozmówcy. */
class SessionRole {
  readonly #deps: SessionRoleDeps;
  readonly #peer: RegExp;

  /**
   * Tworzy obiekt roli sesji.
   *
   * @param deps Zależności roli sesji.
   */
  constructor(deps: SessionRoleDeps) {
    this.#deps = deps;
    const prefix = deps.peerPrefix.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    this.#peer = pythonRegex(`^\\s*(?:${prefix}\\s*)?<cross-session-message\\b`, { ignoreCase: true });
  }

  /** Konta sesji deweloperskich z pliku; błąd pliku daje wartości z kodu. */
  developerAccounts(): readonly string[] {
    try {
      const data = parsePythonJson(decodeUtf8(readFileSync(this.#deps.configFile)));
      if (!isPyDict(data)) return DEVELOPER_ACCOUNTS;
      const accounts = data["developer_accounts"];
      if (Array.isArray(accounts) && accounts.length > 0 && accounts.every((item) => typeof item === "string" && item !== "")) {
        return accounts as string[];
      }
    } catch (failure) {
      const name = (failure as Error).name;
      if (!isOsError(failure) && name !== "JSONDecodeError" && name !== "UnicodeDecodeError") throw failure;
    }
    return DEVELOPER_ACCOUNTS;
  }

  /**
   * Wyznacza rozstrzygnięcie znacznika zakresu.
   *
   * @returns Rozstrzygnięcie znacznika zakresu albo wartość null przy braku modułu lub błędzie.
   */
  markersDecision(): MarkerDecision | null {
    try {
      return this.#deps.markers?.decision() ?? null;
    } catch {
      return null;
    }
  }

  /** Pole `account` znacznika zakresu; pusty napis bez znacznika. */
  markerAccount(): string {
    const decision = this.markersDecision();
    if (decision === null || (decision.mode ?? null) !== (this.#deps.markers?.MODE_MARKER ?? null)) return "";
    const account = pyTruthy(decision.marker) ? (decision.marker as PyDict)["account"] : undefined;
    return pyTruthy(account) ? pyStr(account) : "";
  }

  /** Konto sesji: znacznik zakresu, a bez niego konto procesu. */
  sessionAccount(): string {
    return this.markerAccount() || this.#deps.uidAccount();
  }

  /** Rola konta. */
  roleOf(account: string): string {
    return this.developerAccounts().includes(account) ? DEVELOPER : USER;
  }

  /** Czy warunki znacznika działają; brak zmiennej oznacza włączone. */
  rulesEnabled(env: EnvSource = this.#deps.env): boolean {
    return switchValue(readHead(MARKER_RULES, env), true);
  }

  /** Rodzaje pochodzenia tur ze znacznikiem; brak albo zła wartość daje `human`. */
  originKinds(env: EnvSource = this.#deps.env): readonly string[] {
    const text = pythonStrip(readGroup(ROLE_MARKER, env).ORIGIN_KINDS ?? "");
    if (!text) return ["human"];
    const items = text.split(",").map((item) => pythonStrip(item));
    if (items.some((item) => !ORIGIN_KINDS.includes(item)) || new Set(items).size !== items.length) return ["human"];
    return items;
  }

  /** Zachowanie przy pochodzeniu nieustalonym: `human` albo `deny`. */
  originUnknown(env: EnvSource = this.#deps.env): string {
    const text = pythonStrip(readGroup(ROLE_MARKER, env).ORIGIN_UNKNOWN ?? "");
    return ORIGIN_UNKNOWN_CHOICES.includes(text) && text !== "" ? text : "human";
  }

  /** Czy fork sesji uwierzytelnionej dziedziczy uwierzytelnienie. */
  forkAuthInherit(env: EnvSource = this.#deps.env): boolean {
    return this.rulesEnabled(env) && switchValue(readGroup(ROLE_MARKER, env).FORK_AUTH_INHERIT, true);
  }

  /** Pochodzenie tury z transkryptu po `prompt_id`; null bez modułu albo przy błędzie. */
  transcriptOrigin(event: PyDict): string | null {
    try {
      return this.#deps.transcript?.originByPromptId(pyStr(pyTruthy(event["transcript_path"]) ? event["transcript_path"] : ""), pyStr(pyTruthy(event["prompt_id"]) ? event["prompt_id"] : "")) ?? null;
    } catch {
      return null;
    }
  }

  /** (rodzaj, źródło) pochodzenia wiadomości. */
  messageOrigin(event: PyDict): [string, string] {
    const field = event["origin"];
    const kind = isPyDict(field) ? field["kind"] : pyTruthy(field) ? field : event["source"];
    const name = event["hook_event_name"];
    if (typeof kind === "string" && kind && (name === undefined || name === null || name === "UserPromptSubmit")) return [kind, "event"];
    const fromTranscript = this.transcriptOrigin(event);
    if (fromTranscript) return [fromTranscript, "transcript"];
    const prompt = pyStr(pyTruthy(event["prompt"]) ? event["prompt"] : "");
    if (this.#peer.test(prompt)) return [PEER, "content"];
    if (NOTIFICATION_CONTENT.test(prompt)) return ["task-notification", "content"];
    if (SYSTEM_CONTENT.test(prompt)) return ["system", "content"];
    return [ORIGIN_UNKNOWN, "none"];
  }

  /** Czy tura o pochodzeniu z `event` dostaje znacznik roli. */
  markerAllowed(event: PyDict, env: EnvSource = this.#deps.env): boolean {
    if (!this.rulesEnabled(env)) return true;
    let [kind] = this.messageOrigin(event);
    if (kind === PEER) return false;
    if (kind === ORIGIN_UNKNOWN) {
      if (this.originUnknown(env) === "deny") return false;
      kind = "human";
    }
    const kinds = this.originKinds(env);
    if (SCHEDULED_ORIGIN_KINDS.includes(kind) && kinds.includes("human")) return true;
    return kinds.includes("*") || kinds.includes(kind);
  }

  /** Rodzic forka z `forkedFrom` albo obcego `sessionId`; pusty napis, gdy to nie fork. */
  forkParent(transcriptPath: string, sessionId: string): string {
    if (!transcriptPath || !sessionId) return "";
    let lines: string[];
    try {
      lines = readFirstLines(transcriptPath, FORK_SCAN_ROWS);
    } catch (failure) {
      if (isOsError(failure)) return "";
      throw failure;
    }
    for (const line of lines) {
      if (!line.includes('"sessionId"')) continue;
      let ids: unknown[];
      try {
        const entry = parsePythonJson(line);
        if (!isPyDict(entry)) continue;
        const source = entry["forkedFrom"];
        ids = [isPyDict(source) ? source["sessionId"] : undefined, entry["sessionId"]];
      } catch (failure) {
        if ((failure as Error).name === "JSONDecodeError") continue;
        throw failure;
      }
      const parent = ids.find((id): id is string => typeof id === "string" && id !== sessionId && SESSION_ID.test(id));
      if (parent !== undefined) return parent;
    }
    return "";
  }

  /**
   * Uwierzytelnienie `/auth`: plik odblokowania, sesja nadrzędna, rodzic forka albo znacznik
   * zakresu.
   */
  passwordAuthenticated(sessionId: string, event?: PyDict | null): boolean {
    const { markers, password } = this.#deps;
    if (markers === null) return false;
    try {
      if (password === null) return false;
      if (password.unlockedFlag(sessionId) || password.unlockedByParent()) return true;
      if (event && pyTruthy(event) && this.forkAuthInherit()) {
        const parent = this.forkParent(pyStr(pyTruthy(event["transcript_path"]) ? event["transcript_path"] : ""), sessionId);
        if (parent && password.unlockedFlag(parent)) return true;
      }
      const decision = this.markersDecision();
      return decision !== null && markers.unlockedByMarker(decision);
    } catch {
      return false;
    }
  }

  /** Znacznik roli z konta sesji; pusty napis dla tury spoza dozwolonego pochodzenia. */
  roleMarker(sessionId: string, event?: PyDict | null): string {
    const name = event && Object.hasOwn(event, "hook_event_name") ? event["hook_event_name"] : "UserPromptSubmit";
    if (event && pyTruthy(event) && name === "UserPromptSubmit" && !this.markerAllowed(event)) return "";
    const account = this.sessionAccount();
    if (this.roleOf(account) !== DEVELOPER) {
      return routeNotice(this.#deps.notice, "work_mode.role.user", { account: account || "nieznane" });
    }
    const lines = [routeNotice(this.#deps.notice, "work_mode.role.developer", { account })];
    if (this.passwordAuthenticated(sessionId, event)) lines.push(routeNotice(this.#deps.notice, "work_mode.role.password_full"));
    return lines.join("\n");
  }
}

export { MARKER_RULES, ROLE_MARKER, DEVELOPER_ACCOUNTS, DEVELOPER, USER, ORIGIN_KINDS, ORIGIN_UNKNOWN, PEER, SessionRole };
export type { MarkerDecision, SessionMarkers, PasswordChecks, TranscriptOrigin, SessionRoleDeps };

// Copyright (c) 2026 Danaco Holding Group Sp. z o.o. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe; wykorzystanie i redystrybucja wyłącznie na podstawie odrębnej licencji.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
