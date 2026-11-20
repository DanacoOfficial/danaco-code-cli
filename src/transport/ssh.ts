// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// -----------------------------------------------------------------------------
// Moduł: transport/ssh (sektor warstwy wykonania Danaco Code).
// Odpowiedzialność: moduł realizuje jednolitą abstrakcję wykonania pracy na hoście osiąganym przez
//   protokół SSH. Procesy uruchamia jako polecenia powłoki zdalnej przekazywane przez klienta SSH, a
//   operacje plikowe wykonuje standardowymi programami powłoki na hoście docelowym. Moduł udostępnia
//   także budowę operacji plikowych z dowolnego wykonawcy poleceń powłoki zgodnej z POSIX, z której
//   korzysta również transport środowiska chmurowego. Transport jest niezależny od warstwy maszyn
//   wirtualnych i korzysta z klienta SSH jako procesu systemowego.
// Zależności: transport hosta lokalnego uruchamiający klienta SSH (transport/local), definicje typów
//   i błędów warstwy wykonania (transport/transport) oraz deskryptor celu SSH (config/targets).
//   Poświadczenia oraz polityka klucza hosta pochodzą z konfiguracji DANACO_REMOTE_* przekazanej w
//   deskryptorze celu.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { LocalTransport } from "./local.ts";
import { TransportError } from "./transport.ts";
import type {
  ExecutionTransport,
  FileStat,
  MkdirOptions,
  RemoveOptions,
  SpawnOutcome,
  SpawnRequest,
  TransportFs,
} from "./transport.ts";
import type { SshTargetDescriptor } from "../config/targets.ts";
import type { EnvSource } from "../config/env.ts";
import { inheritAccessKey, isSecretEnvName } from "../auth/access-key-inherit.ts";

/**
 * Cytuje wartość do bezpiecznego użycia w powłoce zgodnej z POSIX, otaczając ją apostrofami i
 * neutralizując apostrofy wewnętrzne.
 *
 * @param value Wartość do zacytowania.
 * @returns Wartość w postaci pojedynczego tokenu powłoki.
 */
function quotePosix(value: string): string {
  return "'" + value.replaceAll("'", "'\\''") + "'";
}

/**
 * Opcje budowy transportu SSH.
 *
 * Pole `target` zawiera deskryptor celu SSH. Pole `host` wskazuje transport uruchamiający klienta SSH;
 * pominięcie powoduje użycie transportu hosta lokalnego. Pole `sshProgram` zawiera nazwę programu
 * klienta SSH; pominięcie powoduje użycie nazwy `ssh`.
 */
interface SshTransportOptions {
  target: SshTargetDescriptor;
  host?: ExecutionTransport;
  sshProgram?: string;
  /** Źródło zmiennych środowiskowych, z którego wynika klucz dostępu przekazywany instancji zdalnej; domyślnie `process.env`. */
  env?: EnvSource;
}

/**
 * Opcje uruchomienia pojedynczego polecenia powłoki przez wykonawcę poleceń: tekst standardowego
 * wejścia, limit czasu w milisekundach, sygnał przerwania oraz nasłuch wierszy wyjścia.
 */
interface RunOptions {
  stdin?: string;
  timeoutMs?: number;
  signal?: AbortSignal;
  onLine?: SpawnRequest["onLine"];
}

/**
 * Wykonawca poleceń powłoki zgodnej z POSIX na celu wykonania. Przyjmuje tekst polecenia oraz opcje
 * uruchomienia i zwraca wynik wykonania procesu.
 */
type ShellRunner = (command: string, options?: RunOptions) => Promise<SpawnOutcome>;

/**
 * Buduje operacje plikowe celu wykonania z wykonawcy poleceń powłoki zgodnej z POSIX. Operacje
 * korzystają ze standardowych programów `cat`, `stat`, `ls`, `rm`, `mkdir`, `test` oraz `readlink`
 * obecnych na celu.
 *
 * @param run Wykonawca poleceń powłoki na celu wykonania.
 * @returns Operacje plikowe celu wykonania.
 */
function createPosixFs(run: ShellRunner): TransportFs {
  return {
    async readFile(path: string): Promise<string> {
      const outcome = await run("cat -- " + quotePosix(path));
      if (outcome.exitCode !== 0)
        throw new TransportError("ERR_TRANSPORT_FS_READ", "odczyt pliku zdalnego nie powiódł się: " + path + " " + outcome.stderr.trim());
      return outcome.stdout;
    },
    async writeFile(path: string, content: string): Promise<void> {
      const outcome = await run("cat > " + quotePosix(path), { stdin: content });
      if (outcome.exitCode !== 0)
        throw new TransportError("ERR_TRANSPORT_FS_WRITE", "zapis pliku zdalnego nie powiódł się: " + path + " " + outcome.stderr.trim());
    },
    async stat(path: string): Promise<FileStat> {
      const outcome = await run("stat -c '%s|%Y|%f|%F' -- " + quotePosix(path));
      if (outcome.exitCode !== 0)
        throw new TransportError("ERR_TRANSPORT_FS_STAT", "odczyt metadanych zdalnych nie powiódł się: " + path + " " + outcome.stderr.trim());
      const parts = outcome.stdout.trim().split("|");
      const size = Number(parts[0] ?? "0");
      const mtime = Number(parts[1] ?? "0");
      const modeHex = parts[2] ?? "0";
      const type = parts[3] ?? "";
      return {
        path,
        size: Number.isFinite(size) ? size : 0,
        isDirectory: type === "directory",
        isFile: type.includes("regular"),
        mode: parseInt(modeHex, 16) & 0o7777,
        modifiedMs: (Number.isFinite(mtime) ? mtime : 0) * 1000,
      };
    },
    async list(path: string): Promise<string[]> {
      const outcome = await run("ls -1A -- " + quotePosix(path));
      if (outcome.exitCode !== 0)
        throw new TransportError("ERR_TRANSPORT_FS_LIST", "odczyt katalogu zdalnego nie powiódł się: " + path + " " + outcome.stderr.trim());
      return outcome.stdout.split("\n").map((line) => line.trim()).filter((line) => line.length > 0);
    },
    async remove(path: string, options?: RemoveOptions): Promise<void> {
      const command = (options?.recursive === true ? "rm -rf -- " : "rm -f -- ") + quotePosix(path);
      const outcome = await run(command);
      if (outcome.exitCode !== 0)
        throw new TransportError("ERR_TRANSPORT_FS_REMOVE", "usunięcie wpisu zdalnego nie powiodło się: " + path + " " + outcome.stderr.trim());
    },
    async mkdir(path: string, options?: MkdirOptions): Promise<void> {
      const command = (options?.recursive === true ? "mkdir -p -- " : "mkdir -- ") + quotePosix(path);
      const outcome = await run(command);
      if (outcome.exitCode !== 0)
        throw new TransportError("ERR_TRANSPORT_FS_MKDIR", "utworzenie katalogu zdalnego nie powiodło się: " + path + " " + outcome.stderr.trim());
    },
    async exists(path: string): Promise<boolean> {
      const outcome = await run("test -e " + quotePosix(path));
      return outcome.exitCode === 0;
    },
    async realpath(path: string): Promise<string> {
      const outcome = await run("readlink -f -- " + quotePosix(path));
      if (outcome.exitCode !== 0)
        throw new TransportError("ERR_TRANSPORT_FS_REALPATH", "rozwiązanie ścieżki zdalnej nie powiodło się: " + path + " " + outcome.stderr.trim());
      return outcome.stdout.trim();
    },
  };
}

/**
 * Transport wykonania pracy na hoście osiąganym przez protokół SSH. Każde uruchomienie procesu oraz
 * operacja plikowa jest realizowane poleceniem powłoki zdalnej przekazanym przez klienta SSH.
 */
class SshTransport implements ExecutionTransport {
  readonly kind = "ssh" as const;
  readonly descriptor: SshTargetDescriptor;
  readonly fs: TransportFs;
  readonly #host: ExecutionTransport;
  readonly #sshProgram: string;
  readonly #env: EnvSource;

  /**
   * Tworzy transport SSH dla zadanego celu.
   *
   * @param options Opcje budowy transportu obejmujące deskryptor celu, transport klienta oraz nazwę
   *   programu klienta SSH.
   */
  constructor(options: SshTransportOptions) {
    this.descriptor = options.target;
    this.#host = options.host ?? new LocalTransport();
    this.#sshProgram = options.sshProgram ?? "ssh";
    this.#env = options.env ?? process.env;
    this.fs = createPosixFs((command, runOptions) => this.#runShell(command, runOptions));
  }

  #connectionArgs(): string[] {
    const target = this.descriptor;
    const args: string[] = [
      "-o",
      "BatchMode=yes",
      "-o",
      "StrictHostKeyChecking=" + target.hostKeyCheck,
      "-o",
      "ConnectTimeout=" + String(target.connectTimeoutS),
      "-o",
      "ServerAliveInterval=" + String(target.aliveIntervalS),
      "-o",
      "LogLevel=ERROR",
    ];
    if (target.knownHosts !== undefined) args.push("-o", "UserKnownHostsFile=" + target.knownHosts);
    if (target.authMethod === "key") {
      args.push("-o", "IdentitiesOnly=yes");
      if (target.keyFile !== undefined) args.push("-i", target.keyFile);
    }
    return args;
  }

  #address(): string {
    const target = this.descriptor;
    return target.user !== undefined ? target.user + "@" + target.host : target.host;
  }

  #sshArgv(remoteCommand: string): string[] {
    return [
      this.#sshProgram,
      "-T",
      "-p",
      String(this.descriptor.port),
      ...this.#connectionArgs(),
      this.#address(),
      remoteCommand,
    ];
  }

  #envPrefix(env: SpawnRequest["env"]): string {
    if (env === undefined) return "";
    let prefix = "";
    for (const [key, value] of Object.entries(env)) if (value !== undefined) prefix += "export " + key + "=" + quotePosix(value) + "; ";
    return prefix;
  }

  #buildCommand(argv: string[], cwd: string | undefined, env: SpawnRequest["env"]): string {
    const command = argv.map(quotePosix).join(" ");
    const body = cwd !== undefined ? "cd " + quotePosix(cwd) + " && exec " + command : "exec " + command;
    return this.#envPrefix(env) + body;
  }

  #runShell(command: string, options: RunOptions = {}): Promise<SpawnOutcome> {
    return this.#host.spawn({
      argv: this.#sshArgv(command),
      ...(options.stdin !== undefined ? { stdin: options.stdin } : {}),
      ...(options.timeoutMs !== undefined ? { timeoutMs: options.timeoutMs } : {}),
      ...(options.signal !== undefined ? { signal: options.signal } : {}),
      ...(options.onLine !== undefined ? { onLine: options.onLine } : {}),
    });
  }

  /**
   * Uruchamia proces na hoście zdalnym jako polecenie powłoki zdalnej przekazane przez klienta SSH.
   *
   * @param request Żądanie uruchomienia procesu; katalog roboczy i zmienne środowiskowe odnoszą się
   *   do hosta zdalnego.
   * @returns Wynik wykonania procesu zdalnego z kodem wyjścia zwróconym przez powłokę zdalną.
   * @throws TransportError, gdy lista argumentów jest pusta.
   */
  spawn(request: SpawnRequest): Promise<SpawnOutcome> {
    if (request.argv[0] === undefined)
      throw new TransportError("ERR_TRANSPORT_EMPTY_ARGV", "żądanie uruchomienia procesu nie zawiera programu");
    return this.#spawnWithSecrets(request);
  }

  /**
   * Uruchamia proces zdalny, przekazując klucz dostępu konta Danaco i inne sekrety środowiska przez
   * standardowe wejście powłoki zdalnej, a nie w wierszu poleceń klienta SSH: wiersz polecenia jest
   * widoczny na liście procesów obu hostów i w dziennikach serwera SSH. Powłoka zdalna odczytuje
   * sekrety z początku standardowego wejścia, eksportuje je i dopiero wtedy uruchamia program, który
   * dostaje resztę wejścia.
   */
  async #spawnWithSecrets(request: SpawnRequest): Promise<SpawnOutcome> {
    const inherited = await inheritAccessKey(request.env, this.#env);
    const plain: Record<string, string | undefined> = {};
    const secrets: Array<[string, string]> = [];
    for (const [name, value] of Object.entries(inherited ?? {})) {
      if (value === undefined) continue;
      if (isSecretEnvName(name)) secrets.push([name, value]);
      else plain[name] = value;
    }
    const prefix = secrets.map(([name]) => "IFS= read -r " + name + " && export " + name + "; ").join("");
    const remote = prefix + this.#buildCommand(request.argv, request.cwd, inherited === undefined ? undefined : plain);
    const stdin = secrets.length === 0 ? request.stdin : secrets.map(([, value]) => value + "\n").join("") + (request.stdin ?? "");
    return this.#runShell(remote, {
      ...(stdin !== undefined ? { stdin } : {}),
      ...(request.timeoutMs !== undefined ? { timeoutMs: request.timeoutMs } : {}),
      ...(request.signal !== undefined ? { signal: request.signal } : {}),
      ...(request.onLine !== undefined ? { onLine: request.onLine } : {}),
    });
  }

  /**
   * Zwalnia zasoby transportu klienta. Transport SSH nie utrzymuje połączenia trwałego, dlatego
   * metoda deleguje zamknięcie do transportu klienta.
   */
  close(): Promise<void> {
    return this.#host.close();
  }
}

export { SshTransport, quotePosix, createPosixFs };
export type { SshTransportOptions, RunOptions, ShellRunner };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
