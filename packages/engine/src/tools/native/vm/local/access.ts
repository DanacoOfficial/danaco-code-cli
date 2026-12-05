// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/tools/native/vm/local/access.ts
// Responsibility:   Moduł access.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

/**
 * Moduł: native/vm/local/access — dostęp do maszyn puli lokalnej przez transport SSH Code CLI.
 *
 * Odpowiedzialność: moduł zarządza kluczem SSH hosta, cytuje wartości na potrzeby powłok, uruchamia polecenia w
 * maszynie, sprawdza gotowość maszyny oraz kopiuje pliki między hostem a maszyną. Polecenia w maszynie przechodzą
 * przez transport SSH sektora warstwy wykonania; moduł nie składa własnych argumentów połączenia SSH. Argumenty
 * kopiowania plików są wyprowadzane z tego samego transportu, aby opcje połączenia pozostawały jednolite.
 *
 * Zależności: moduł korzysta z transportu SSH i typów warstwy wykonania, z deskryptora celu SSH, z operacji systemu
 * plików, informacji o systemie i ścieżkach, z typu wyniku procesu, z wyszukiwania programów i obsługi błędów oraz
 * z funkcji konfiguracji lokalnej i typu kontekstu puli.
 *
 * Autor: Danaco Official — Danaco Agent.
 * Wersja: 1.2.0.
 * Licencja: oprogramowanie własnościowe Danaco; wszelkie prawa zastrzeżone.
 */

import { chmodSync, existsSync, mkdirSync, readFileSync, statSync } from "node:fs";
import { hostname } from "node:os";
import { dirname, join } from "node:path";
import type { SshTargetDescriptor } from "@danaco-code-cli/config/targets.ts";
import { quotePosix, SshTransport } from "../../../../transport/ssh.ts";
import { localFs, LOCAL_DESCRIPTOR } from "../../../../transport/local.ts";
import type { ExecutionTransport, SpawnOutcome as TransportOutcome, SpawnRequest as TransportRequest } from "../../../../transport/transport.ts";
import type { SpawnOutcome } from "../../core/index.ts";
import { findProgram, outcomeText, StackError } from "./runtime.ts";
import { filled, settingsOf, signalOf, storageRoot } from "./settings.ts";
import type { LocalContext } from "./stack.ts";

const KEY_MODE = 0o600;
const KEY_DIRECTORY_MODE = 0o700;

/**
 * Adres maszyny osiąganej przez SSH. Pola wskazują host i port przekierowania, konto w maszynie oraz plik
 * znanych kluczy hosta sesji. Pole `shell` określa postać polecenia: `posix` (domyślnie) przekazuje polecenie
 * powłoce zgodnej z POSIX, a `raw` przekazuje tekst polecenia bez zmian powłoce maszyny, na przykład PowerShell.
 */
interface SshTarget {
  host: string;
  port: number;
  user: string;
  knownHosts: string;
  shell?: "posix" | "raw";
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
  return quotePosix(value);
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
 * Składa deskryptor celu SSH sektora warstwy wykonania dla maszyny puli lokalnej: uwierzytelnienie kluczem hosta,
 * przyjmowanie nowych kluczy maszyn do pliku znanych kluczy sesji oraz limity połączenia z konfiguracji puli.
 *
 * @param local Kontekst puli lokalnej.
 * @param target Adres maszyny osiąganej przez SSH.
 * @returns Deskryptor celu SSH.
 */
function descriptorOf(local: LocalContext, target: SshTarget): SshTargetDescriptor {
  const settings = settingsOf(local);
  return {
    kind: "ssh",
    host: target.host,
    port: target.port,
    user: target.user,
    keyFile: keyFile(local),
    knownHosts: target.knownHosts,
    authMethod: "key",
    hostKeyCheck: "accept-new",
    remoteCwd: undefined,
    connectTimeoutS: settings.SSH_CONNECT_TIMEOUT_S,
    aliveIntervalS: settings.SSH_ALIVE_INTERVAL_S,
  };
}

/**
 * Wynik przechwycony przez transport klienta: ostatni wynik procesu zwrócony przez mechanizm uruchamiania procesów
 * kontekstu narzędzia oraz argumenty ostatniego uruchomienia.
 */
interface Captured {
  outcome?: SpawnOutcome;
  argv?: string[];
}

/**
 * Tworzy transport klienta SSH, który uruchamia procesy mechanizmem kontekstu narzędzia, dzięki czemu zachowane są
 * limity przechwytywania wyjścia, rejestr zadań oraz podmiany w testach. Przy poleceniu w postaci `raw` ostatni
 * argument klienta, czyli polecenie powłoki zdalnej, jest zastępowany tekstem polecenia bez zmian.
 *
 * @param local Kontekst puli lokalnej.
 * @param captured Miejsce przechwycenia wyniku oraz argumentów uruchomienia.
 * @param raw Tekst polecenia przekazywanego powłoce maszyny bez zmian albo wartość pusta.
 * @param dryRun Wartość prawda pomija uruchomienie procesu i zwraca wynik pusty; służy do wyprowadzania argumentów.
 * @returns Transport klienta SSH.
 */
function clientTransport(local: LocalContext, captured: Captured, raw: string | undefined, dryRun: boolean): ExecutionTransport {
  return {
    kind: "local",
    descriptor: LOCAL_DESCRIPTOR,
    fs: localFs,
    async spawn(request: TransportRequest): Promise<TransportOutcome> {
      const argv = raw === undefined ? request.argv : [...request.argv.slice(0, -1), raw];
      captured.argv = argv;
      if (dryRun) return { exitCode: 0, signal: null, timedOut: false, stdout: "", stderr: "", durationMs: 0 };
      const outcome = await local.call.context.spawn({
        argv,
        timeoutMs: request.timeoutMs ?? settingsOf(local).COMMAND_TIMEOUT_S * 1000,
        signal: request.signal ?? signalOf(local),
        captureChars: local.call.settings.numbers.CAPTURE_CHARS,
        ...(request.stdin === undefined ? {} : { stdin: request.stdin }),
        ...(request.onLine === undefined ? {} : { onLine: request.onLine }),
      });
      captured.outcome = outcome;
      return outcome;
    },
    close: () => Promise.resolve(),
  };
}

/**
 * Uruchamia polecenie w maszynie przez transport SSH z limitem czasu; wyjście jest przekazywane również wierszami
 * do funkcji odbiorczej.
 *
 * @param local Kontekst puli lokalnej.
 * @param target Adres maszyny osiąganej przez SSH.
 * @param remote Polecenie wykonywane w maszynie.
 * @param options Opcje polecenia: limit czasu, dane wejściowe, funkcja odbiorcza i sygnał przerwania; domyślnie brak.
 * @returns Wynik wykonania polecenia w maszynie.
 */
async function sshRun(local: LocalContext, target: SshTarget, remote: string, options: SshOptions = {}): Promise<SpawnOutcome> {
  const captured: Captured = {};
  const raw = target.shell === "raw" ? remote : undefined;
  const transport = new SshTransport({ target: descriptorOf(local, target), host: clientTransport(local, captured, raw, false), sshProgram: programPath(local, settingsOf(local).SSH_PROGRAM) });
  await transport.spawn({
    argv: raw === undefined ? ["sh", "-c", remote] : [remote],
    timeoutMs: options.timeoutMs ?? settingsOf(local).COMMAND_TIMEOUT_S * 1000,
    signal: options.signal ?? signalOf(local),
    ...(options.stdin === undefined ? {} : { stdin: options.stdin }),
    ...(options.onLine === undefined ? {} : { onLine: options.onLine }),
  });
  if (captured.outcome === undefined) throw new StackError("transport SSH nie uruchomił procesu klienta");
  return captured.outcome;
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
 * Wyprowadza opcje połączenia programu kopiowania z transportu SSH, aby kopiowanie plików używało dokładnie tych
 * samych opcji co polecenia w maszynie. Transport składa argumenty klienta w postaci: program, `-T`, `-p`, port,
 * opcje połączenia, adres oraz polecenie; opcje połączenia leżą między portem a adresem.
 *
 * @param local Kontekst puli lokalnej.
 * @param target Adres maszyny osiąganej przez SSH.
 * @returns Lista opcji połączenia.
 */
async function connectionOptions(local: LocalContext, target: SshTarget): Promise<string[]> {
  const captured: Captured = {};
  const transport = new SshTransport({ target: descriptorOf(local, target), host: clientTransport(local, captured, undefined, true), sshProgram: "ssh" });
  await transport.spawn({ argv: ["true"] });
  const argv = captured.argv ?? [];
  const portIndex = argv.indexOf("-p");
  if (portIndex < 0) throw new StackError("transport SSH nie złożył opcji połączenia");
  return argv.slice(portIndex + 2, argv.length - 2);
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
 * Składa pełną listę argumentów programu kopiowania plików między hostem a maszyną.
 *
 * @param local Kontekst puli lokalnej.
 * @param target Adres maszyny osiąganej przez SSH.
 * @param direction Kierunek kopiowania: do maszyny albo z maszyny.
 * @param hostPath Ścieżka pliku po stronie hosta.
 * @param machinePath Ścieżka pliku po stronie maszyny.
 * @returns Lista argumentów programu kopiowania.
 */
async function copyArguments(local: LocalContext, target: SshTarget, direction: "to" | "from", hostPath: string, machinePath: string): Promise<string[]> {
  const [from, to] = direction === "to" ? [hostPath, remoteFile(target, machinePath)] : [remoteFile(target, machinePath), hostPath];
  return [programPath(local, settingsOf(local).SCP_PROGRAM), "-q", "-P", String(target.port), ...(await connectionOptions(local, target)), from, to];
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
  const outcome = await local.call.context.spawn({ argv: await copyArguments(local, target, direction, hostPath, machinePath), timeoutMs, signal: signalOf(local) });
  if (outcome.exitCode !== 0 || outcome.timedOut) throw new StackError("kopia pliku " + (direction === "to" ? "do maszyny" : "z maszyny") + ": " + outcomeText(outcome, settingsOf(local)));
}

export { KEY_MODE, keyFile, unixQuote, powershellQuote, programPath, ensureSshKey, descriptorOf, sshRun, sshAnswers, copyArguments, copyFile };
export type { SshTarget, SshOptions };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
