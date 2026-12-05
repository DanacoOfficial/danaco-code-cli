// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/tools/native/vm/local/stack.ts
// Responsibility:   Moduł stack.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0
// License:          see the LICENSE file or https://www.danaco-group.pl

/**
 * Moduł: native/vm/local/stack — kontrakty stosu uruchomieniowego puli lokalnej.
 *
 * Odpowiedzialność: moduł definiuje typy opisujące wymagania stosu wobec hosta, zasoby hosta, opcje
 * uruchomienia procesów, środowisko uruchomieniowe kontenerów, kontekst wykonania puli lokalnej oraz
 * interfejs stosu lokalnego, które stanowią wspólny kontrakt implementacji pul lokalnych.
 *
 * Zależności: moduł korzysta z typów źródła środowiska i wyniku procesu z rdzenia, z typów wywołania
 * backendu i wyniku maszyny oraz z typu identyfikatora puli i konfiguracji lokalnej.
 *
 * Autor: Danaco Official — Danaco Agent.
 * Wersja: 1.1.0.
 * Licencja: oprogramowanie własnościowe Danaco; wszelkie prawa zastrzeżone.
 */

import type { EnvSource, SpawnOutcome } from "../../core/index.ts";
import type { BackendCall, VmResult } from "../backend.ts";
import type { Pool } from "../names.ts";
import type { Acceleration } from "./acceleration.ts";
import type { LocalSettings } from "./settings.ts";

/**
 * To wymagania stosu uruchomieniowego wobec hosta. Pola określają, czy stos korzysta z akceleracji sprzętowej
 * właściwej dla systemu hosta (przy jej braku stos działa na emulacji programowej z ostrzeżeniem), liczbę
 * rdzeni, rozmiar pamięci w megabajtach, rozmiar dysku w gigabajtach oraz listę wymaganych programów.
 */
interface StackRequirements {
  accelerated: boolean;
  cpus: number;
  memoryMb: number;
  diskGb: number;
  programs: readonly string[];
}

/**
 * To zasoby hosta dostępne dla stosu. Pola opisują liczbę rdzeni, rozmiar pamięci w megabajtach, wolną
 * przestrzeń dysku w gigabajtach, wybraną akcelerację oraz odwzorowanie nazw wymaganych programów na ich
 * ścieżki.
 */
interface HostResources {
  cpus: number;
  memoryMb: number;
  diskFreeGb: number;
  acceleration: Acceleration;
  programs: Readonly<Record<string, string>>;
}

/**
 * To opcje uruchomienia procesu w środowisku kontenerów. Pola pozwalają przekazać dane wejściowe, limit
 * czasu, sygnał przerwania oraz funkcję odbierającą kolejne wiersze strumieni wyniku i błędu.
 */
interface RuntimeOptions {
  stdin?: string;
  timeoutMs?: number;
  signal?: AbortSignal;
  onLine?: (stream: "stdout" | "stderr", line: string) => void;
}

/**
 * To środowisko uruchomieniowe kontenerów. Procesy środowiska uruchamia wyłącznie mechanizm `context.spawn`;
 * pola `kind` i `program` identyfikują rodzaj środowiska oraz program sterujący, a metoda `run` uruchamia
 * polecenie z zadanymi argumentami i opcjami.
 */
interface ContainerRuntime {
  readonly kind: string;
  readonly program: string;
  run(args: readonly string[], options?: RuntimeOptions): Promise<SpawnOutcome>;
}

/**
 * To kontekst wykonania operacji w puli lokalnej. Pola dostarczają wywołanie backendu, środowisko
 * uruchomieniowe kontenerów, zasoby hosta oraz katalog stanu; brakujący sygnał przerwania i konfigurację
 * uzupełniają funkcje `signalOf` oraz `settingsOf`.
 */
interface LocalContext {
  call: BackendCall;
  runtime: ContainerRuntime;
  host: HostResources;
  stateDir: string;
  signal?: AbortSignal;
  settings?: LocalSettings;
}

/**
 * To interfejs stosu uruchomieniowego puli lokalnej. Pole `environment` wskazuje obsługiwaną pulę, metoda
 * `requirements` zwraca wymagania stosu wobec hosta, a metoda `execute` wykonuje operację w kontekście lokalnym.
 */
interface LocalStack {
  readonly environment: Pool;
  requirements(env: EnvSource): StackRequirements;
  execute(local: LocalContext): Promise<VmResult>;
}

export type { StackRequirements, HostResources, RuntimeOptions, ContainerRuntime, LocalContext, LocalStack };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
