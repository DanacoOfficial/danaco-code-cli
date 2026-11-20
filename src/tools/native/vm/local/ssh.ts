// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
/**
 * Moduł: native/vm/local/ssh — połączenie SSH oraz kopiowanie plików z maszynami puli lokalnej.
 *
 * Odpowiedzialność: moduł zarządza kluczem SSH hosta, cytuje wartości na potrzeby powłok, składa argumenty
 * połączenia, uruchamia polecenia w maszynie, sprawdza gotowość maszyny oraz kopiuje pliki między hostem a
 * maszyną.
 *
 * Zależności: moduł korzysta z operacji systemu plików, informacji o systemie i ścieżkach, z typu wyniku
 * procesu, z wyszukiwania programów i obsługi błędów oraz z funkcji konfiguracji lokalnej i typu kontekstu puli.
 *
 * Autor: Danaco Official — Danaco Agent.
 * Wersja: 1.1.0.
 * Licencja: oprogramowanie własnościowe Danaco; wszelkie prawa zastrzeżone.
 */

import { chmodSync, existsSync, mkdirSync, readFileSync, statSync } from "node:fs";
import { hostname } from "node:os";
import { dirname, join } from "node:path";
import type { SpawnOutcome } from "../../core/index.ts";
import { findProgram, outcomeText, StackError } from "./runtime.ts";
import { filled, settingsOf, signalOf, storageRoot } from "./settings.ts";
import type { LocalContext } from "./stack.ts";

const KEY_MODE = 0o600;
const KEY_DIRECTORY_MODE = 0o700;

/**
 * Adres maszyny osiąganej przez SSH. Pola wskazują host i port przekierowania, konto w maszynie oraz plik
 * znanych kluczy hosta sesji.
 */
interface SshTarget {
  host: string;
  port: number;
  user: string;
  knownHosts: string;
}

/**
 * Opcje polecenia SSH. Pola pozwalają przekazać limit czasu, dane wejściowe, funkcję odbierającą kolejne wiersze
 * wyjścia oraz sygnał przerwania.
 */
interface SshOptions {
  timeoutMs?: number;
  stdin?: string;
  onLine?: (stream: "stdout" | "stderr", line: string) => void;
  signal?: AbortSignal;
}

/**
 * Wyznacza ścieżkę pliku klucza SSH hosta, którym host loguje się do maszyn puli lokalnej.
 *
 * @param local Kontekst puli lokalnej.
 * @returns Ścieżka pliku klucza prywatnego hosta.
 */
function keyFile(local: LocalContext): string {
  return join(storageRoot(local.call.context.env, settingsOf(local)), settingsOf(local).SSH_KEY_FILE);
}

/**
 * Ujmuje wartość w cudzysłów powłoki uniksowej, zabezpieczając znaki apostrofu.
 *
 * @param value Wartość do ujęcia w cudzysłów.
 * @returns Wartość ujęta w cudzysłów powłoki uniksowej.
 */
function unixQuote(value: string): string {
  return "'" + value.replaceAll("'", "'\\''") + "'";
}

/**
 * Ujmuje wartość w cudzysłów powłoki systemu Windows, zabezpieczając znaki apostrofu.
 *
 * @param value Wartość do ujęcia w cudzysłów.
 * @returns Wartość ujęta w cudzysłów powłoki systemu Windows.
 */
function powershellQuote(value: string): string {
  return "'" + value.replaceAll("'", "''") + "'";
}

/**
 * Rozwiązuje ścieżkę programu na podstawie zmierzonych programów hosta, a przy ich braku wyszukuje go na ścieżce
 * wyszukiwania; nierozpoznana nazwa zwracana jest bez zmian.
 *
 * @param local Kontekst puli lokalnej dostarczający zmierzone programy hosta oraz środowisko.
 * @param name Nazwa programu.
 * @returns Ścieżka programu albo sama nazwa, gdy nie został odnaleziony.
 */
function programPath(local: LocalContext, name: string): string {
  return local.host.programs[name] ?? findProgram(local.call.context.env, name) ?? name;
}

/**
 * Udostępnia klucz SSH hosta, tworząc go przy pierwszym użyciu i utrzymując prawa pliku klucza prywatnego
 * ograniczone do konta, ponieważ szersze prawa powodują odrzucenie klucza przez SSH.
 *
 * @param local Kontekst puli lokalnej.
 * @returns Publiczny klucz SSH hosta.
 * @throws StackError, gdy utworzenie klucza nie powiedzie się.
 */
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

/**
 * Składa opcje połączenia wspólne dla poleceń SSH oraz kopiowania plików: klucz hosta, tryb wsadowy, plik znanych
 * kluczy sesji oraz limity połączenia.
 *
 * @param local Kontekst puli lokalnej.
 * @param target Adres maszyny osiąganej przez SSH.
 * @returns Lista argumentów opcji połączenia.
 */
function connectionOptions(local: LocalContext, target: SshTarget): string[] {
  const settings = settingsOf(local);
  return [
    "-i", keyFile(local), "-o", "BatchMode=yes", "-o", "IdentitiesOnly=yes", "-o", "StrictHostKeyChecking=accept-new", "-o", "UserKnownHostsFile=" + target.knownHosts,
    "-o", "ConnectTimeout=" + settings.SSH_CONNECT_TIMEOUT_S, "-o", "ServerAliveInterval=" + settings.SSH_ALIVE_INTERVAL_S, "-o", "LogLevel=ERROR",
  ];
}

/**
 * Składa pełną listę argumentów polecenia SSH uruchamiającego polecenie w maszynie.
 *
 * @param local Kontekst puli lokalnej.
 * @param target Adres maszyny osiąganej przez SSH.
 * @param remote Polecenie wykonywane w maszynie.
 * @returns Lista argumentów polecenia SSH.
 */
function sshArguments(local: LocalContext, target: SshTarget, remote: string): string[] {
  return [programPath(local, settingsOf(local).SSH_PROGRAM), "-T", "-p", String(target.port), ...connectionOptions(local, target), target.user + "@" + target.host, remote];
}

/**
 * Składa zapis pliku maszyny na potrzeby kopiowania; adres w wersji IPv6 jest ujmowany w nawiasy kwadratowe.
 *
 * @param target Adres maszyny osiąganej przez SSH.
 * @param path Ścieżka pliku w maszynie.
 * @returns Zapis pliku maszyny w postaci oczekiwanej przez program kopiowania.
 */
function remoteFile(target: SshTarget, path: string): string {
  return target.user + "@" + (target.host.includes(":") ? "[" + target.host + "]" : target.host) + ":" + path;
}

/**
 * Uruchamia polecenie w maszynie przez SSH z limitem czasu; wyjście jest przekazywane również wierszami do
 * funkcji odbiorczej.
 *
 * @param local Kontekst puli lokalnej.
 * @param target Adres maszyny osiąganej przez SSH.
 * @param remote Polecenie wykonywane w maszynie.
 * @param options Opcje polecenia: limit czasu, dane wejściowe, funkcja odbiorcza i sygnał przerwania; domyślnie brak.
 * @returns Wynik wykonania polecenia w maszynie.
 */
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

/**
 * Sprawdza gotowość maszyny, wykonując polecenie i oczekując w jego wyjściu zadanego tekstu w granicy czasu próby.
 *
 * @param local Kontekst puli lokalnej.
 * @param target Adres maszyny osiąganej przez SSH.
 * @param remote Polecenie próby wykonywane w maszynie.
 * @param expected Tekst oczekiwany w wyjściu polecenia.
 * @returns Wartość prawda, gdy polecenie zakończyło się powodzeniem i zawierało oczekiwany tekst.
 */
async function sshAnswers(local: LocalContext, target: SshTarget, remote: string, expected: string): Promise<boolean> {
  const outcome = await sshRun(local, target, remote, { timeoutMs: settingsOf(local).SSH_PROBE_TIMEOUT_S * 1000 });
  return outcome.exitCode === 0 && outcome.stdout.includes(expected);
}

/**
 * Kopiuje plik między hostem a maszyną programem kopiowania z opcjami połączenia zgodnymi z poleceniami SSH.
 * Bajty pliku przechodzą bezpośrednio między procesem kopiowania a plikiem, dlatego zużycie pamięci nie zależy
 * od rozmiaru przesyłu.
 *
 * @param local Kontekst puli lokalnej.
 * @param target Adres maszyny osiąganej przez SSH.
 * @param direction Kierunek kopiowania: do maszyny albo z maszyny.
 * @param hostPath Ścieżka pliku po stronie hosta.
 * @param machinePath Ścieżka pliku po stronie maszyny.
 * @param timeoutMs Limit czasu kopiowania wyrażony w milisekundach.
 * @throws StackError, gdy kopiowanie nie powiedzie się albo przekroczy limit czasu.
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

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
