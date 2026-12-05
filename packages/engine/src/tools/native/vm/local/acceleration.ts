// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/tools/native/vm/local/acceleration.ts
// Responsibility:   Moduł acceleration.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0
// License:          see the LICENSE file or https://www.danaco-group.pl

/**
 * Moduł: native/vm/local/acceleration — wybór akceleracji sprzętowej maszyn puli lokalnej zależnie od systemu hosta.
 *
 * Odpowiedzialność: moduł wybiera mechanizm akceleracji maszyny: kvm w systemie Linux, hvf w systemie macOS,
 * whpx w systemie Windows oraz emulację programową tcg jako rozwiązanie zapasowe. Brak akceleracji sprzętowej nie
 * blokuje budowy maszyny, lecz skutkuje ostrzeżeniem i wyborem tcg. Moduł wyprowadza również argumenty
 * akceleracji dla programu qemu, dla środowiska kontenerów oraz dla emulatora Androida.
 *
 * Zależności: moduł korzysta z odczytu gałęzi konfiguracji formy lokalnej, z typu źródła środowiska oraz z funkcji
 * składających argumenty dostępu do urządzenia akceleracji w środowisku kontenerów.
 *
 * Autor: Danaco Official — Danaco Agent.
 * Wersja: 1.1.0.
 * Licencja: oprogramowanie własnościowe Danaco; wszelkie prawa zastrzeżone.
 */

import type { EnvSource } from "../../core/index.ts";
import { LOCAL_PREFIX, readBranch } from "../branches.ts";
import type { Branch } from "../branches.ts";
import { kvmArguments } from "./runtime.ts";
import type { LocalSettings } from "./settings.ts";
import type { ContainerRuntime } from "./stack.ts";

/** To obsługiwane mechanizmy akceleracji maszyny. */
const ACCELERATIONS = ["kvm", "hvf", "whpx", "tcg"] as const;
/** To mechanizm akceleracji maszyny. */
type AccelerationKind = (typeof ACCELERATIONS)[number];

/**
 * To ustawienia akceleracji odczytywane z gałęzi `DANACO_VM_LOCAL_<NAZWA>`. Pole `ACCEL` przyjmuje wartość `auto`
 * (wybór według systemu hosta) albo nazwę mechanizmu wymuszonego przez Operatora.
 */
const ACCELERATION = {
  ACCEL: "auto",
} as const;

/** To komplet ustawień akceleracji po odczytaniu wartości z gałęzi konfiguracji. */
type AccelerationSettings = Branch<typeof ACCELERATION>;

/**
 * To wybrana akceleracja maszyny. Pole `kind` wskazuje mechanizm, pole `hardware` informuje o akceleracji sprzętowej,
 * a pole `warning` zawiera ostrzeżenie dla Operatora albo ciąg pusty, gdy ostrzeżenie nie jest potrzebne.
 */
interface Acceleration {
  kind: AccelerationKind;
  hardware: boolean;
  warning: string;
}

/**
 * To dane wyboru akceleracji. Pole `platform` wskazuje system hosta, pole `mode` wybór z konfiguracji, pole
 * `deviceProblem` przyczynę niedostępności urządzenia akceleracji systemu Linux albo ciąg pusty, a pole
 * `containerized` informuje, że maszyna działa wewnątrz kontenera.
 */
interface AccelerationInput {
  platform: string;
  mode: string;
  deviceProblem: string;
  containerized: boolean;
}

/**
 * Odczytuje ustawienia akceleracji ze wskazanego źródła środowiska.
 *
 * @param env Źródło zmiennych środowiskowych.
 * @returns Komplet ustawień akceleracji.
 */
function readAccelerationSettings(env: EnvSource): AccelerationSettings {
  return readBranch(env, LOCAL_PREFIX, ACCELERATION);
}

/**
 * Sprawdza, czy wartość nazywa obsługiwany mechanizm akceleracji.
 *
 * @param value Nazwa mechanizmu.
 * @returns Wartość prawda, gdy nazwa oznacza obsługiwany mechanizm.
 */
function isAcceleration(value: string): value is AccelerationKind {
  return (ACCELERATIONS as readonly string[]).includes(value);
}

/**
 * Wyznacza mechanizm sprzętowy właściwy dla systemu hosta.
 *
 * @param platform Nazwa systemu hosta.
 * @returns Mechanizm sprzętowy systemu albo `tcg`, gdy system nie oferuje akceleracji.
 */
function nativeKind(platform: string): AccelerationKind {
  if (platform === "linux") return "kvm";
  if (platform === "darwin") return "hvf";
  if (platform === "win32") return "whpx";
  return "tcg";
}

/**
 * Składa wynik akceleracji programowej wraz z ostrzeżeniem.
 *
 * @param warning Treść ostrzeżenia.
 * @returns Akceleracja programowa tcg z ostrzeżeniem.
 */
function software(warning: string): Acceleration {
  return { kind: "tcg", hardware: false, warning };
}

/**
 * Wybiera akcelerację maszyny. Brak akceleracji sprzętowej daje ostrzeżenie i mechanizm tcg zamiast blokady.
 * Maszyna działająca w kontenerze korzysta wyłącznie z mechanizmu kvm, ponieważ środowiska kontenerów systemów
 * macOS i Windows działają w maszynie pośredniej bez dostępu do akceleracji sprzętowej hosta.
 *
 * @param input Dane wyboru: system hosta, wybór z konfiguracji, przyczyna niedostępności urządzenia oraz tryb kontenera.
 * @returns Wybrana akceleracja.
 */
function selectAcceleration(input: AccelerationInput): Acceleration {
  const wanted = input.mode.trim().toLowerCase();
  if (wanted === "tcg") return { kind: "tcg", hardware: false, warning: "" };
  const kind = isAcceleration(wanted) ? wanted : nativeKind(input.platform);
  if (kind === "tcg") return software("system " + input.platform + " nie oferuje akceleracji sprzętowej; maszyna użyje emulacji programowej tcg i będzie wolniejsza");
  if (input.containerized && kind !== "kvm") return software("akceleracja " + kind + " nie jest dostępna wewnątrz kontenera; maszyna użyje emulacji programowej tcg i będzie wolniejsza");
  if (kind !== nativeKind(input.platform)) return software("akceleracja " + kind + " nie jest dostępna w systemie " + input.platform + "; maszyna użyje emulacji programowej tcg i będzie wolniejsza");
  if (kind === "kvm" && input.deviceProblem !== "") return software("akceleracja kvm niedostępna (" + input.deviceProblem + "); maszyna użyje emulacji programowej tcg i będzie wolniejsza");
  return { kind, hardware: true, warning: "" };
}

/**
 * Wyprowadza wartości pól wzorca argumentów programu qemu: mechanizm akceleracji oraz model procesora. Model
 * procesora hosta wymaga akceleracji sprzętowej, a przy emulacji programowej stosowany jest model uniwersalny.
 *
 * @param acceleration Wybrana akceleracja.
 * @returns Odwzorowanie nazw pól na wartości.
 */
function qemuValues(acceleration: Acceleration): Record<string, string> {
  return { accel: acceleration.kind, cpu: acceleration.hardware ? "host" : "max" };
}

/**
 * Składa argumenty dostępu kontenera do urządzenia akceleracji; emulacja programowa nie wymaga żadnego urządzenia.
 *
 * @param runtime Środowisko kontenerów.
 * @param settings Ustawienia rdzenia puli lokalnej.
 * @param acceleration Wybrana akceleracja.
 * @returns Lista argumentów dostępu do urządzenia albo lista pusta.
 */
function containerArguments(runtime: ContainerRuntime, settings: LocalSettings, acceleration: Acceleration): string[] {
  return acceleration.kind === "kvm" ? kvmArguments(runtime, settings) : [];
}

/**
 * Składa argumenty uruchomienia kontenera obrazu systemu Windows odpowiadające wybranej akceleracji: urządzenie
 * akceleracji przy kvm albo jawne wyłączenie akceleracji sprzętowej zmienną obrazu przy emulacji programowej.
 *
 * @param settings Ustawienia rdzenia puli lokalnej wskazujące urządzenie akceleracji.
 * @param acceleration Wybrana akceleracja.
 * @returns Lista argumentów uruchomienia kontenera.
 */
function windowsArguments(settings: LocalSettings, acceleration: Acceleration): string[] {
  return acceleration.kind === "kvm" ? ["--device", settings.KVM_DEVICE] : ["-e", "KVM=N"];
}

/**
 * Składa argumenty akceleracji emulatora Androida; emulacja programowa wymusza wyłączenie akceleracji.
 *
 * @param acceleration Wybrana akceleracja.
 * @returns Lista argumentów emulatora albo lista pusta.
 */
function emulatorArguments(acceleration: Acceleration): string[] {
  return acceleration.kind === "kvm" ? [] : ["-accel", "off"];
}

export { ACCELERATIONS, ACCELERATION, readAccelerationSettings, isAcceleration, nativeKind, selectAcceleration, qemuValues, containerArguments, windowsArguments, emulatorArguments };
export type { AccelerationKind, AccelerationSettings, Acceleration, AccelerationInput };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
