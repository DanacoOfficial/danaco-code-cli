// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0

import { chmodSync, existsSync, mkdirSync, readFileSync, statSync } from "node:fs";
import { hostname } from "node:os";
import { dirname, join } from "node:path";
import type { SpawnOutcome } from "../../core/index.ts";
import { findProgram, outcomeText, StackError } from "./runtime.ts";
import { filled, settingsOf, signalOf, storageRoot } from "./settings.ts";
import type { LocalContext } from "./stack.ts";

const KEY_MODE = 0o600;
const KEY_DIRECTORY_MODE = 0o700;

/** Maszyna osiągana przez SSH: port hosta, konto w maszynie i plik znanych kluczy sesji. */
interface SshTarget {
  host: string;
  port: number;
  user: string;
  knownHosts: string;
}

interface SshOptions {
  timeoutMs?: number;
  stdin?: string;
  onLine?: (stream: "stdout" | "stderr", line: string) => void;
  signal?: AbortSignal;
}

/** Klucz ed25519 hosta Code CLI, którym host loguje się do maszyn formy lokalnej. */
function keyFile(local: LocalContext): string {
  return join(storageRoot(local.call.context.env, settingsOf(local)), settingsOf(local).SSH_KEY_FILE);
}

function unixQuote(value: string): string {
  return "'" + value.replaceAll("'", "'\\''") + "'";
}

function powershellQuote(value: string): string {
  return "'" + value.replaceAll("'", "''") + "'";
}

function programPath(local: LocalContext, name: string): string {
  return local.host.programs[name] ?? findProgram(local.call.context.env, name) ?? name;
}

/** Tworzy klucz przy pierwszym użyciu; plik klucza prywatnego ma zawsze prawa 0600, bo inaczej SSH go odrzuca. */
async function ensureSshKey(local: LocalContext): Promise<string> {
  const file = keyFile(local);
  if (!existsSync(file)) {
    mkdirSync(dirname(file), { recursive: true, mode: KEY_DIRECTORY_MODE });
    const comment = filled(settingsOf(local).SSH_KEY_COMMENT, { host: hostname() });
    const outcome = await local.call.context.spawn({
      argv: [programPath(local, settingsOf(local).SSH_KEYGEN_PROGRAM), "-q", "-t", "ed25519", "-N", "", "-C", comment, "-f", file],
      timeoutMs: settingsOf(local).COMMAND_TIMEOUT_S * 1000,
      signal: signalOf(local),
    });
    if (!existsSync(file) || !existsSync(file + ".pub")) throw new StackError("utworzenie klucza SSH hosta: " + outcomeText(outcome, settingsOf(local)));
  }
  if ((statSync(file).mode & 0o777) !== KEY_MODE) chmodSync(file, KEY_MODE);
  return readFileSync(file + ".pub", "utf8").trim();
}

/** Opcje wspólne ssh i scp: klucz hosta, tryb wsadowy, znane klucze sesji i limity połączenia. */
function connectionOptions(local: LocalContext, target: SshTarget): string[] {
  const settings = settingsOf(local);
  return [
    "-i", keyFile(local), "-o", "BatchMode=yes", "-o", "IdentitiesOnly=yes", "-o", "StrictHostKeyChecking=accept-new", "-o", "UserKnownHostsFile=" + target.knownHosts,
    "-o", "ConnectTimeout=" + settings.SSH_CONNECT_TIMEOUT_S, "-o", "ServerAliveInterval=" + settings.SSH_ALIVE_INTERVAL_S, "-o", "LogLevel=ERROR",
  ];
}

function sshArguments(local: LocalContext, target: SshTarget, remote: string): string[] {
  return [programPath(local, settingsOf(local).SSH_PROGRAM), "-T", "-p", String(target.port), ...connectionOptions(local, target), target.user + "@" + target.host, remote];
}

/** Plik maszyny w zapisie scp; adres IPv6 trafia w nawiasy kwadratowe. */
function remoteFile(target: SshTarget, path: string): string {
  return target.user + "@" + (target.host.includes(":") ? "[" + target.host + "]" : target.host) + ":" + path;
}

/** Polecenie w maszynie z limitem czasu; wyjście trafia też wierszami do `onLine`. */
function sshRun(local: LocalContext, target: SshTarget, remote: string, options: SshOptions = {}): Promise<SpawnOutcome> {
  return local.call.context.spawn({
    argv: sshArguments(local, target, remote),
    timeoutMs: options.timeoutMs ?? settingsOf(local).COMMAND_TIMEOUT_S * 1000,
    signal: options.signal ?? signalOf(local),
    captureChars: local.call.settings.numbers.CAPTURE_CHARS,
    ...(options.stdin === undefined ? {} : { stdin: options.stdin }),
    ...(options.onLine === undefined ? {} : { onLine: options.onLine }),
  });
}

/** Próba gotowości: polecenie odpowiada oczekiwanym tekstem w czasie `SSH_PROBE_TIMEOUT_S`. */
async function sshAnswers(local: LocalContext, target: SshTarget, remote: string, expected: string): Promise<boolean> {
  const outcome = await sshRun(local, target, remote, { timeoutMs: settingsOf(local).SSH_PROBE_TIMEOUT_S * 1000 });
  return outcome.exitCode === 0 && outcome.stdout.includes(expected);
}

/**
 * Kopia pliku między hostem a maszyną programem `SCP_PROGRAM` z tymi samymi opcjami połączenia co SSH. Bajty pliku
 * idą bezpośrednio między procesem scp a plikiem, więc pamięć Code CLI nie zależy od rozmiaru przesyłu.
 */
async function copyFile(local: LocalContext, target: SshTarget, direction: "to" | "from", hostPath: string, machinePath: string, timeoutMs: number): Promise<void> {
  const [from, to] = direction === "to" ? [hostPath, remoteFile(target, machinePath)] : [remoteFile(target, machinePath), hostPath];
  const outcome = await local.call.context.spawn({
    argv: [programPath(local, settingsOf(local).SCP_PROGRAM), "-q", "-P", String(target.port), ...connectionOptions(local, target), from, to],
    timeoutMs,
    signal: signalOf(local),
  });
  if (outcome.exitCode !== 0 || outcome.timedOut) throw new StackError("kopia pliku " + (direction === "to" ? "do maszyny" : "z maszyny") + ": " + outcomeText(outcome, settingsOf(local)));
}

export { KEY_MODE, keyFile, unixQuote, powershellQuote, programPath, ensureSshKey, sshArguments, sshRun, sshAnswers, copyFile };
export type { SshTarget, SshOptions };
