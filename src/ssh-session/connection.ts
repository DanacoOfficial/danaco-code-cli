// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: ssh-session/connection (sektor pracy przez SSH Danaco Code CLI).
// Odpowiedzialność: moduł prowadzi połączenie z hostem przez systemowy program ssh użytkownika, czyli z jego
//   kluczami, agentem kluczy, konfiguracją i hostami pośrednimi. Utrzymuje połączenie główne (multipleksowanie),
//   dzięki któremu kolejne polecenia nie wymagają ponownego uwierzytelnienia, uruchamia polecenia na hoście,
//   przekazuje sekrety wyłącznie przez standardowe wejście procesu zdalnego i rozpoznaje przyczyny błędów.
// Zależności: Bun.spawn, moduły node:fs, node:os, node:path oraz moduły ssh-session/errors i ssh-session/host-spec.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { classifySshFailure, opensshIsSupported, parseOpensshVersion, SshSessionError } from "./errors.ts";
import type { HostSpec } from "./host-spec.ts";

/** Interfejs opisuje opcje połączenia: host, nazwę programu ssh, katalog gniazd multipleksowania i limity czasu. */
interface ConnectionOptions {
  readonly host: HostSpec;
  readonly sshProgram: string;
  readonly controlDirectory?: string | undefined;
  readonly connectTimeoutS: number;
  readonly aliveIntervalS: number;
  readonly onStderr?: ((text: string) => void) | undefined;
}

/** Interfejs opisuje polecenie uruchamiane na hoście: zmienne jawne, nazwy zmiennych z sekretami i katalog roboczy. */
interface RemoteCommand {
  readonly script: string;
  readonly env?: Readonly<Record<string, string>>;
  readonly secretNames?: readonly string[];
  readonly secrets?: Readonly<Record<string, string>>;
  readonly cwd?: string;
}

/** Interfejs opisuje wynik polecenia zdalnego wykonanego do końca. */
interface RunOutcome {
  readonly exitCode: number | null;
  readonly stdout: string;
  readonly stderr: string;
}

const NAME_PATTERN = /^[A-Za-z_][A-Za-z0-9_]*$/;
const STDERR_TAIL_LIMIT = 8192;
const MAXIMUM_CONTROL_PATH = 90;

/**
 * Cytuje wartość do bezpiecznego użycia w powłoce zgodnej z POSIX.
 *
 * @param value Wartość do zacytowania.
 * @returns Wartość w postaci pojedynczego tokenu powłoki.
 */
function quoteShell(value: string): string {
  return `'${value.replaceAll("'", "'\\''")}'`;
}

/**
 * Buduje polecenie przekazywane programowi ssh: powłokę `sh -c` ze skryptem, który najpierw odczytuje sekrety z
 * początku standardowego wejścia, eksportuje zmienne jawne i przechodzi do katalogu roboczego.
 *
 * @param command Opis polecenia zdalnego.
 * @returns Jeden argument polecenia zdalnego, poprawny w powłoce zgodnej z POSIX.
 * @throws Error, gdy nazwa zmiennej jest niepoprawna.
 */
function buildRemoteCommand(command: RemoteCommand): string {
  const names = [...(command.secretNames ?? []), ...Object.keys(command.env ?? {})];
  for (const name of names) if (!NAME_PATTERN.test(name)) throw new Error(`niepoprawna nazwa zmiennej środowiska: ${name}`);
  const reads = (command.secretNames ?? []).map((name) => `IFS= read -r ${name} && export ${name}; `).join("");
  const exports = Object.entries(command.env ?? {})
    .map(([name, value]) => `export ${name}=${quoteShell(value)}; `)
    .join("");
  const change = command.cwd === undefined ? "" : `cd ${quoteShell(command.cwd)} || exit 1; `;
  return `sh -c ${quoteShell(reads + exports + change + command.script)}`;
}

/** Klasa opisuje proces uruchomiony przez program ssh: zapis na standardowe wejście, odczyt wierszy wyjścia i zakończenie. */
class HostProcess {
  readonly #process: Bun.Subprocess<"pipe", "pipe", "pipe">;
  readonly #stderrTail: { text: string };
  readonly exited: Promise<{ code: number | null; signal: string | null }>;

  constructor(process: Bun.Subprocess<"pipe", "pipe", "pipe">, onStderr: ((text: string) => void) | undefined) {
    this.#process = process;
    this.#stderrTail = { text: "" };
    void this.#collectStderr(onStderr);
    this.exited = process.exited.then(() => ({ code: process.exitCode, signal: process.signalCode === null ? null : String(process.signalCode) }));
  }

  async #collectStderr(onStderr: ((text: string) => void) | undefined): Promise<void> {
    const decoder = new TextDecoder();
    try {
      for await (const chunk of this.#process.stderr) {
        const text = decoder.decode(chunk, { stream: true });
        this.#stderrTail.text = (this.#stderrTail.text + text).slice(-STDERR_TAIL_LIMIT);
        onStderr?.(text);
      }
    } catch {
      // Zamknięcie strumienia błędów przerywa odczyt, co jest stanem oczekiwanym przy zakończeniu procesu.
    }
  }

  /** Metoda zwraca ostatnie fragmenty wyjścia błędów procesu. */
  stderrTail(): string {
    return this.#stderrTail.text;
  }

  /** Metoda zapisuje dane na standardowe wejście procesu i opróżnia bufor zapisu. */
  async write(data: string | Uint8Array): Promise<void> {
    try {
      this.#process.stdin.write(data);
      await this.#process.stdin.flush();
    } catch {
      // Proces zakończył się wcześniej, więc zapis jest pomijany, a przyczynę zgłasza wynik zakończenia.
    }
  }

  /** Metoda zamyka standardowe wejście procesu. */
  async endInput(): Promise<void> {
    try {
      await this.#process.stdin.end();
    } catch {
      // Standardowe wejście mogło zostać zamknięte przez zakończony proces.
    }
  }

  /** Metoda zwraca kolejne wiersze standardowego wyjścia procesu bez znaku nowej linii. */
  async *lines(): AsyncGenerator<string> {
    const decoder = new TextDecoder();
    let pending = "";
    for await (const chunk of this.#process.stdout) {
      pending += decoder.decode(chunk, { stream: true });
      let index = pending.indexOf("\n");
      while (index !== -1) {
        yield pending.slice(0, index).replace(/\r$/, "");
        pending = pending.slice(index + 1);
        index = pending.indexOf("\n");
      }
    }
    pending += decoder.decode();
    if (pending !== "") yield pending;
  }

  /** Metoda zwraca kolejne fragmenty standardowego wyjścia procesu jako tekst, bez dzielenia na wiersze. */
  async *chunks(): AsyncGenerator<string> {
    const decoder = new TextDecoder();
    for await (const chunk of this.#process.stdout) yield decoder.decode(chunk, { stream: true });
    const rest = decoder.decode();
    if (rest !== "") yield rest;
  }

  /** Metoda czyta całe standardowe wyjście procesu jako tekst. */
  async readAll(): Promise<string> {
    return new Response(this.#process.stdout).text();
  }

  /** Metoda przerywa proces sygnałem zakończenia. */
  kill(): void {
    try {
      this.#process.kill();
    } catch {
      // Proces mógł już się zakończyć.
    }
  }
}

/**
 * Sprawdza wersję programu ssh zainstalowanego na tym urządzeniu.
 *
 * @param sshProgram Nazwa programu ssh albo ścieżka do niego.
 * @param host Nazwa hosta użyta w komunikatach.
 * @returns Wersja programu ssh albo `undefined`, gdy program nie podaje wersji OpenSSH.
 * @throws SshSessionError o kodzie `ERR_SSH_CLIENT_MISSING`, gdy programu nie można uruchomić, albo `ERR_SSH_CLIENT_OLD`, gdy wersja jest starsza niż 7.6.
 */
async function checkLocalSsh(sshProgram: string, host: string): Promise<{ major: number; minor: number } | undefined> {
  let text: string;
  try {
    const process = Bun.spawn([sshProgram, "-V"], { stdin: "ignore", stdout: "pipe", stderr: "pipe" });
    const [out, err] = await Promise.all([new Response(process.stdout).text(), new Response(process.stderr).text(), process.exited]);
    text = `${err}\n${out}`;
  } catch (cause) {
    throw new SshSessionError(
      "ERR_SSH_CLIENT_MISSING",
      host,
      `Na tym urządzeniu nie ma programu ssh („${sshProgram}”). Zainstaluj klienta OpenSSH w wersji 7.6 lub nowszej albo wskaż go zmienną DANACO_REMOTE_SSH_PROGRAM.`,
      { cause },
    );
  }
  const version = parseOpensshVersion(text);
  if (version !== undefined && !opensshIsSupported(version)) {
    throw new SshSessionError(
      "ERR_SSH_CLIENT_OLD",
      host,
      `Program ssh na tym urządzeniu (OpenSSH ${version.major}.${version.minor}) jest starszy niż OpenSSH 7.6, którego wymaga Code CLI. Zaktualizuj go i ponów próbę.`,
    );
  }
  return version;
}

/** Klasa prowadzi połączenie z jednym hostem: połączenie główne, polecenia zdalne i procesy długotrwałe. */
class SshConnection {
  readonly host: HostSpec;
  readonly #options: ConnectionOptions;
  #controlRoot: string | undefined;
  #controlPath: string | undefined;
  #master: Bun.Subprocess<"ignore", "ignore", "pipe"> | undefined;

  constructor(options: ConnectionOptions) {
    this.host = options.host;
    this.#options = options;
  }

  #commonArguments(): string[] {
    const options = this.#options;
    return [
      "-T",
      "-o", "BatchMode=yes",
      "-o", `ConnectTimeout=${options.connectTimeoutS}`,
      "-o", `ServerAliveInterval=${options.aliveIntervalS}`,
      "-o", "ServerAliveCountMax=3",
      "-o", "ClearAllForwardings=yes",
      "-o", "LogLevel=ERROR",
    ];
  }

  #clientArguments(): string[] {
    const control = this.#controlPath === undefined ? [] : ["-o", "ControlMaster=no", "-o", `ControlPath=${this.#controlPath}`];
    return [this.#options.sshProgram, ...this.#commonArguments(), ...control, ...this.host.sshArguments];
  }

  /** Metoda zwraca polecenie, które użytkownik uruchamia w terminalu, aby potwierdzić klucz hosta. */
  confirmationCommand(): string {
    return `ssh ${this.host.sshArguments.join(" ")}`;
  }

  #prepareControlPath(): void {
    const base = this.#options.controlDirectory;
    if (base === undefined) return;
    mkdirSync(base, { recursive: true, mode: 0o700 });
    const root = mkdtempSync(join(base, "m-"));
    const path = join(root, "c");
    if (path.length > MAXIMUM_CONTROL_PATH) {
      rmSync(root, { recursive: true, force: true });
      return;
    }
    this.#controlRoot = root;
    this.#controlPath = path;
  }

  async #masterReady(): Promise<boolean> {
    if (this.#controlPath === undefined) return false;
    const check = Bun.spawn([this.#options.sshProgram, "-O", "check", "-o", `ControlPath=${this.#controlPath}`, ...this.host.sshArguments], {
      stdin: "ignore",
      stdout: "ignore",
      stderr: "ignore",
    });
    return (await check.exited) === 0;
  }

  async #startMaster(): Promise<void> {
    const path = this.#controlPath;
    if (path === undefined) return;
    const arguments_ = [
      this.#options.sshProgram,
      ...this.#commonArguments(),
      "-M", "-N",
      "-o", "ControlMaster=yes",
      "-o", `ControlPath=${path}`,
      ...this.host.sshArguments,
    ];
    const master = Bun.spawn(arguments_, { stdin: "ignore", stdout: "ignore", stderr: "pipe" });
    this.#master = master;
    const errors = new Response(master.stderr).text();
    const deadline = Date.now() + (this.#options.connectTimeoutS + 10) * 1000;
    while (Date.now() < deadline) {
      if (master.exitCode !== null) {
        throw classifySshFailure(await errors, this.host.label, this.confirmationCommand().replace(/^ssh /, ""));
      }
      if (await this.#masterReady()) return;
      await Bun.sleep(80);
    }
    master.kill();
    throw classifySshFailure("Connection timed out", this.host.label, this.confirmationCommand().replace(/^ssh /, ""));
  }

  /**
   * Nawiązuje połączenie i sprawdza, że uwierzytelnienie bez pytań działa.
   *
   * Gdy katalog gniazd jest dostępny, uruchamia połączenie główne, które obsługuje kolejne polecenia; w przeciwnym
   * razie sprawdza połączenie krótkim poleceniem. Nieudane uwierzytelnienie kończy się błędem o rozpoznanej przyczynie.
   *
   * @throws SshSessionError o kodzie wynikającym z wyjścia błędów programu ssh.
   */
  async open(): Promise<void> {
    await this.close();
    this.#prepareControlPath();
    try {
      await this.#startMaster();
    } catch (error) {
      await this.close();
      throw error;
    }
    if (this.#controlPath === undefined) {
      const outcome = await this.run({ script: "true" });
      if (outcome.exitCode !== 0) {
        throw classifySshFailure(outcome.stderr, this.host.label, this.confirmationCommand().replace(/^ssh /, ""));
      }
    }
  }

  /**
   * Uruchamia proces na hoście i zwraca jego uchwyt bez czekania na zakończenie.
   *
   * @param command Opis polecenia zdalnego.
   * @returns Uchwyt procesu; sekrety z opisu polecenia są zapisane na jego standardowe wejście, zanim użytkownik uchwytu zacznie pisać.
   */
  async spawn(command: RemoteCommand): Promise<HostProcess> {
    const names = command.secretNames ?? [];
    const remote = buildRemoteCommand(command);
    const process = Bun.spawn([...this.#clientArguments(), remote], { stdin: "pipe", stdout: "pipe", stderr: "pipe" });
    const handle = new HostProcess(process, this.#options.onStderr);
    for (const name of names) await handle.write(`${command.secrets?.[name] ?? ""}\n`);
    return handle;
  }

  /**
   * Uruchamia polecenie na hoście i czeka na jego zakończenie.
   *
   * @param command Opis polecenia zdalnego.
   * @param input Dane dla standardowego wejścia polecenia: tekst albo strumień fragmentów.
   * @param timeoutMs Limit czasu w milisekundach; po jego upływie proces jest przerywany.
   * @returns Kod wyjścia oraz pełne wyjścia polecenia.
   */
  async run(command: RemoteCommand, input?: string | AsyncIterable<Uint8Array>, timeoutMs = 120_000): Promise<RunOutcome> {
    const handle = await this.spawn(command);
    const timer = setTimeout(() => handle.kill(), timeoutMs);
    try {
      const stdout = handle.readAll();
      if (typeof input === "string") await handle.write(input);
      else if (input !== undefined) for await (const chunk of input) await handle.write(chunk);
      await handle.endInput();
      const [text, ended] = await Promise.all([stdout, handle.exited]);
      return { exitCode: ended.code, stdout: text, stderr: handle.stderrTail() };
    } finally {
      clearTimeout(timer);
    }
  }

  /** Metoda zamyka połączenie główne i usuwa katalog gniazda; wywołanie jest idempotentne. */
  async close(): Promise<void> {
    const master = this.#master;
    const path = this.#controlPath;
    this.#master = undefined;
    if (master !== undefined && master.exitCode === null && path !== undefined) {
      const exit = Bun.spawn([this.#options.sshProgram, "-O", "exit", "-o", `ControlPath=${path}`, ...this.host.sshArguments], {
        stdin: "ignore",
        stdout: "ignore",
        stderr: "ignore",
      });
      await exit.exited;
      master.kill();
    }
    if (this.#controlRoot !== undefined) rmSync(this.#controlRoot, { recursive: true, force: true });
    this.#controlRoot = undefined;
    this.#controlPath = undefined;
  }
}

export { SshConnection, HostProcess, buildRemoteCommand, checkLocalSsh, quoteShell };
export type { ConnectionOptions, RemoteCommand, RunOutcome };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
