// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/tools/native/vm/local/runtime.ts
// Responsibility:   Moduł runtime.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

/**
 * Moduł: native/vm/local/runtime — wybór i obsługa środowiska uruchomieniowego kontenerów puli lokalnej.
 *
 * Odpowiedzialność: moduł rozpoznaje dostępne środowisko uruchomieniowe kontenerów, buforuje wyniki jego prób,
 * uruchamia polecenia z kontrolą powodzenia, wyprowadza opis wyjścia procesu oraz składa identyfikatory konta
 * i argumenty dostępu do urządzenia akceleracji sprzętowej.
 *
 * Zależności: moduł korzysta z operacji systemu plików i informacji o koncie, z typów źródła środowiska, wyniku
 * procesu i kontekstu narzędzia oraz z funkcji konfiguracji lokalnej i typów środowiska kontenerów.
 *
 * Autor: Danaco Official — Danaco Agent.
 * Wersja: 1.1.0.
 * Licencja: oprogramowanie własnościowe Danaco; wszelkie prawa zastrzeżone.
 */

import { statSync } from "node:fs";
import { userInfo } from "node:os";
import type { EnvSource, SpawnOutcome, ToolContext } from "../../core/index.ts";
import { argumentsOf, filled } from "./settings.ts";
import type { LocalSettings } from "./settings.ts";
import type { ContainerRuntime, RuntimeOptions } from "./stack.ts";

const KINDS = ["docker", "podman"] as const;
type RuntimeKind = (typeof KINDS)[number];

/**
 * Błąd operacji stosu puli lokalnej opisany na potrzeby wywołującego; backend zamienia go na wynik z kodem błędu.
 */
class StackError extends Error {}

/**
 * Wynik wyboru środowiska kontenerów. Pola wskazują dostępność, rozpoznany rodzaj, program sterujący oraz listę
 * przyczyn odrzucenia poszczególnych środowisk.
 */
interface RuntimeChoice {
  available: boolean;
  kind: RuntimeKind | "";
  program: string;
  reasons: string[];
}

/** Wynik próby programu środowiska kontenerów: znacznik powodzenia oraz opis przyczyny niepowodzenia. */
interface ProgramProbe {
  ok: boolean;
  reason: string;
}

/** Pozycja pamięci podręcznej prób programu: znacznik czasu, znacznik zakończenia oraz obietnica wyniku próby. */
interface ProbeEntry {
  at: number;
  settled: boolean;
  result: Promise<ProgramProbe>;
}

/**
 * Pamięć podręczna wyników prób środowiska kontenerów według ścieżki programu. Wyniki udane obowiązują przez czas
 * życia określony konfiguracją, a próby trwające są współdzielone między równoległe wywołania.
 */
const probes = new Map<string, ProbeEntry>();

/**
 * Sprawdza, czy wartość nazywa obsługiwany rodzaj środowiska kontenerów.
 *
 * @param value Nazwa rodzaju środowiska kontenerów.
 * @returns Wartość prawda, gdy nazwa oznacza obsługiwany rodzaj.
 */
function isKind(value: string): value is RuntimeKind {
  return (KINDS as readonly string[]).includes(value);
}

/**
 * Wyznacza kolejność prób środowisk kontenerów: wskazany rodzaj albo kolejność z konfiguracji; wartość inna niż
 * rozpoznany rodzaj działa jak wybór automatyczny.
 *
 * @param settings Ustawienia rdzenia puli lokalnej wskazujące wybór i kolejność środowisk.
 * @returns Kolejność rodzajów środowisk kontenerów do wypróbowania.
 */
function runtimeOrder(settings: LocalSettings): RuntimeKind[] {
  const chosen = settings.RUNTIME.trim().toLowerCase();
  if (isKind(chosen)) return [chosen];
  const order = argumentsOf(settings.RUNTIME_ORDER.toLowerCase()).filter(isKind);
  return order.length > 0 ? order : [...KINDS];
}

/**
 * Zwraca końcową część tekstu o zadanej długości, poprzedzoną znakiem wielokropka przy skróceniu.
 *
 * @param text Tekst źródłowy.
 * @param chars Maksymalna długość zwracanego fragmentu.
 * @returns Końcowy fragment tekstu, w razie potrzeby skrócony.
 */
function tail(text: string, chars: number): string {
  const trimmed = text.trim();
  return trimmed.length <= chars ? trimmed : "…" + trimmed.slice(-chars);
}

/**
 * Wyprowadza końcowy fragment wyjścia procesu na potrzeby komunikatu błędu, preferując strumień błędu przed
 * strumieniem wyniku.
 *
 * @param outcome Wynik procesu.
 * @param settings Ustawienia rdzenia puli lokalnej wskazujące długość fragmentu wyjścia.
 * @returns Opis wyniku procesu na potrzeby komunikatu błędu.
 */
function outcomeText(outcome: SpawnOutcome, settings: LocalSettings): string {
  if (outcome.timedOut) return "przekroczony czas (" + Math.round(outcome.durationMs / 1000) + " s)";
  const text = tail(outcome.stderr, settings.ERROR_TAIL_CHARS) || tail(outcome.stdout, settings.ERROR_TAIL_CHARS);
  return text === "" ? "kod " + String(outcome.exitCode ?? outcome.signal) : text;
}

/**
 * Sprawdza, czy proces zakończył się powodzeniem, czyli kodem zero bez przekroczenia czasu i bez przerwania.
 *
 * @param outcome Wynik procesu.
 * @returns Wartość prawda, gdy proces zakończył się powodzeniem.
 */
function succeeded(outcome: SpawnOutcome): boolean {
  return outcome.exitCode === 0 && !outcome.timedOut && !outcome.stopped;
}

/**
 * Wyszukuje ścieżkę programu na ścieżce wyszukiwania ze źródła środowiska.
 *
 * @param env źródło zmiennych środowiskowych.
 * @param name Nazwa programu.
 * @returns Ścieżka programu albo wartość pusta, gdy nie został odnaleziony.
 */
function findProgram(env: EnvSource, name: string): string | null {
  return Bun.which(name, { PATH: env["PATH"] ?? "" });
}

/**
 * Wykonuje próbę programu środowiska kontenerów, uruchamiając polecenie informacyjne i oceniając jego wynik.
 *
 * @param context Kontekst narzędzia dostarczający uruchamianie procesów.
 * @param program Ścieżka programu środowiska kontenerów.
 * @param settings Ustawienia rdzenia puli lokalnej wskazujące limity próby.
 * @returns Wynik próby programu.
 */
async function runProbe(context: ToolContext, program: string, settings: LocalSettings): Promise<ProgramProbe> {
  try {
    const outcome = await context.spawn({ argv: [program, "info"], timeoutMs: settings.RUNTIME_PROBE_TIMEOUT_S * 1000, captureChars: settings.ERROR_TAIL_CHARS * 4 });
    return succeeded(outcome) ? { ok: true, reason: "" } : { ok: false, reason: outcomeText(outcome, settings) };
  } catch (error) {
    return { ok: false, reason: error instanceof Error ? error.message : String(error) };
  }
}

/**
 * Zwraca wynik próby programu środowiska kontenerów z pamięci podręcznej albo wykonuje nową próbę, współdzieląc
 * próbę trwającą i utrzymując udane wyniki przez czas życia określony konfiguracją.
 *
 * @param context Kontekst narzędzia dostarczający zegar oraz uruchamianie procesów.
 * @param program Ścieżka programu środowiska kontenerów.
 * @param settings Ustawienia rdzenia puli lokalnej wskazujące czas życia i limity próby.
 * @returns Wynik próby programu.
 */
function probeProgram(context: ToolContext, program: string, settings: LocalSettings): Promise<ProgramProbe> {
  const known = probes.get(program);
  if (known !== undefined && (!known.settled || context.clock.now() - known.at < settings.RUNTIME_PROBE_TTL_S * 1000)) return known.result;
  const entry: ProbeEntry = { at: context.clock.now(), settled: false, result: Promise.resolve({ ok: false, reason: "" }) };
  entry.result = runProbe(context, program, settings).then((result) => {
    entry.settled = true;
    if (!result.ok && probes.get(program) === entry) probes.delete(program);
    return result;
  });
  probes.set(program, entry);
  return entry.result;
}

/**
 * Wybiera pierwsze działające środowisko kontenerów zgodnie z kolejnością prób; każde odrzucone środowisko
 * dostarcza własną przyczynę.
 *
 * @param context Kontekst narzędzia dostarczający środowisko oraz uruchamianie procesów.
 * @param settings Ustawienia rdzenia puli lokalnej wskazujące wybór i kolejność środowisk.
 * @returns Wynik wyboru środowiska kontenerów wraz z przyczynami odrzucenia.
 */
async function chooseRuntime(context: ToolContext, settings: LocalSettings): Promise<RuntimeChoice> {
  const reasons: string[] = [];
  for (const kind of runtimeOrder(settings)) {
    const program = findProgram(context.env, kind);
    if (program === null) {
      reasons.push("środowisko kontenerów " + kind + ": brak programu na PATH");
      continue;
    }
    const probe = await probeProgram(context, program, settings);
    if (probe.ok) return { available: true, kind, program, reasons: [] };
    reasons.push("środowisko kontenerów " + kind + " (" + program + " info): " + probe.reason);
  }
  return { available: false, kind: "", program: "", reasons };
}

/**
 * Tworzy środowisko kontenerów pojedynczego wywołania, uruchamiające procesy przez kontekst narzędzia z domyślnym
 * limitem czasu polecenia.
 *
 * @param context Kontekst narzędzia dostarczający uruchamianie procesów.
 * @param choice Wynik wyboru środowiska kontenerów.
 * @param settings Ustawienia rdzenia puli lokalnej wskazujące domyślny limit czasu polecenia.
 * @param signal Sygnał przerwania stosowany przy braku sygnału w opcjach polecenia.
 * @returns Środowisko kontenerów gotowe do uruchamiania poleceń.
 */
function createRuntime(context: ToolContext, choice: RuntimeChoice, settings: LocalSettings, signal: AbortSignal): ContainerRuntime {
  return {
    kind: choice.kind,
    program: choice.program,
    run(args: readonly string[], options: RuntimeOptions = {}): Promise<SpawnOutcome> {
      return context.spawn({
        argv: [choice.program, ...args],
        timeoutMs: options.timeoutMs ?? settings.COMMAND_TIMEOUT_S * 1000,
        signal: options.signal ?? signal,
        ...(options.stdin === undefined ? {} : { stdin: options.stdin }),
        ...(options.onLine === undefined ? {} : { onLine: options.onLine }),
      });
    },
  };
}

/**
 * Uruchamia polecenie środowiska kontenerów z kontrolą powodzenia; niepowodzenie zgłaszane jest jako błąd stosu
 * z podanym opisem.
 *
 * @param runtime Środowisko kontenerów.
 * @param settings Ustawienia rdzenia puli lokalnej.
 * @param what Opis polecenia używany w komunikacie błędu.
 * @param args Argumenty polecenia.
 * @param options Opcje polecenia; domyślnie brak.
 * @returns Wynik polecenia przy powodzeniu.
 * @throws StackError, gdy polecenie nie zakończy się powodzeniem.
 */
async function runChecked(runtime: ContainerRuntime, settings: LocalSettings, what: string, args: readonly string[], options: RuntimeOptions = {}): Promise<SpawnOutcome> {
  const outcome = await runtime.run(args, options);
  if (!succeeded(outcome)) throw new StackError(what + ": " + outcomeText(outcome, settings));
  return outcome;
}

/**
 * Wyprowadza wartości pól identyfikatora konta, grupy konta oraz grupy urządzenia akceleracji sprzętowej na
 * potrzeby wypełniania wzorców ustawień.
 *
 * @param settings Ustawienia rdzenia puli lokalnej wskazujące urządzenie akceleracji sprzętowej.
 * @returns Odwzorowanie nazw pól na identyfikatory konta, grupy konta oraz grupy urządzenia akceleracji.
 */
function hostIds(settings: LocalSettings): Record<string, string | number> {
  const account = userInfo();
  const kvm = statSync(settings.KVM_DEVICE, { throwIfNoEntry: false });
  return { uid: account.uid, gid: account.gid, kvm_gid: kvm === undefined ? "" : kvm.gid };
}

/**
 * Wyznacza konto procesów kontenera, pod którym pliki tworzone w katalogach hosta należą do konta bieżącego.
 *
 * @param runtime Środowisko kontenerów.
 * @param settings Ustawienia rdzenia puli lokalnej wskazujące wzorce identyfikatorów konta.
 * @returns Zapis konta procesów kontenera.
 */
function hostIdentity(runtime: ContainerRuntime, settings: LocalSettings): string {
  return filled(runtime.kind === "podman" ? settings.PODMAN_HOST_ID : settings.DOCKER_HOST_ID, hostIds(settings));
}

/**
 * Składa argumenty dostępu do urządzenia akceleracji sprzętowej: samo urządzenie oraz jego grupę, zależnie od
 * rodzaju środowiska kontenerów.
 *
 * @param runtime Środowisko kontenerów.
 * @param settings Ustawienia rdzenia puli lokalnej wskazujące urządzenie akceleracji oraz wzorce argumentów grupy.
 * @returns Lista argumentów dostępu do urządzenia akceleracji sprzętowej.
 */
function kvmArguments(runtime: ContainerRuntime, settings: LocalSettings): string[] {
  const ids = hostIds(settings);
  const group = ids["kvm_gid"] === "" ? [] : argumentsOf(runtime.kind === "podman" ? settings.PODMAN_KVM_ARGS : settings.DOCKER_KVM_ARGS, ids);
  return ["--device", settings.KVM_DEVICE, ...group];
}

export { KINDS, StackError, isKind, runtimeOrder, tail, outcomeText, succeeded, findProgram, probeProgram, chooseRuntime, createRuntime, runChecked, hostIds, hostIdentity, kvmArguments };
export type { RuntimeKind, RuntimeChoice, ProgramProbe };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
