// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
/**
 * Moduł: trigger/keys
 *
 * Odpowiedzialność: moduł deklaruje grupę zmiennych konfiguracyjnych DANACO_TRIGGER_* podsystemu
 * wyzwalaczy zdalnych oraz udostępnia funkcję rozwiązującą tę konfigurację do postaci niezmiennej.
 *
 * Zależności: config (defineGroup, readGroup, EnvSource).
 *
 * Autor: Danaco Official — Danaco Agent
 * Wersja: 1.1.0
 * Licencja: Licencja własnościowa Danaco Official; szczegóły w pliku LICENSE produktu.
 */

import { defineGroup, readGroup } from "../../config/index.ts";
import type { EnvSource } from "../../config/index.ts";

/**
 * Grupa zmiennych konfiguracyjnych podsystemu wyzwalaczy zdalnych.
 *
 * Zmienne mają postać DANACO_TRIGGER_<NAZWA>. Adres, port i ścieżka bazowa określają punkt
 * nasłuchu webhooków, a pozostałe zmienne wyznaczają limity magazynu wyzwalaczy.
 */
const TRIGGER = defineGroup("TRIGGER", {
  LISTEN_ADDRESS: { kind: "string", fallback: "127.0.0.1" },
  LISTEN_PORT: { kind: "number", fallback: 18490 },
  LISTEN_PATH: { kind: "string", fallback: "/hooks" },
  PUBLIC_URL: { kind: "optional" },
  MAX_TRIGGERS: { kind: "number", fallback: 64 },
  LOG_LIMIT: { kind: "number", fallback: 200 },
  PAYLOAD_MAX: { kind: "number", fallback: 65536 },
  PROMPT_MAX: { kind: "number", fallback: 4000 },
});

/**
 * Rozwiązana, niezmienna konfiguracja podsystemu wyzwalaczy zdalnych.
 */
interface TriggerConfig {
  /** Adres interfejsu, na którym nasłuchuje odbiornik webhooków. */
  readonly listenAddress: string;
  /** Port TCP odbiornika; wartość 0 oznacza port przydzielony przez system operacyjny. */
  readonly listenPort: number;
  /** Ścieżka bazowa adresów webhooków, rozpoczynająca się znakiem ukośnika i bez ukośnika końcowego. */
  readonly listenPath: string;
  /** Zewnętrzny adres bazowy ogłaszany nadawcom webhooków albo `undefined`, gdy należy go wyprowadzić z adresu nasłuchu. */
  readonly publicUrl: string | undefined;
  /** Największa liczba jednocześnie istniejących wyzwalaczy. */
  readonly maxTriggers: number;
  /** Największa liczba wpisów dziennika uruchomień przechowywanych dla jednego wyzwalacza. */
  readonly logLimit: number;
  /** Największy dopuszczalny rozmiar ładunku pojedynczego zgłoszenia w bajtach. */
  readonly payloadMax: number;
  /** Największa dopuszczalna długość polecenia przypisanego do wyzwalacza w znakach. */
  readonly promptMax: number;
}

/**
 * Normalizuje ścieżkę bazową: dodaje wiodący ukośnik i usuwa ukośniki końcowe.
 *
 * @param path Ścieżka odczytana z konfiguracji.
 * @returns Ścieżka rozpoczynająca się znakiem ukośnika; pusta ścieżka daje wartość „/hooks”.
 */
function normalizePath(path: string): string {
  const trimmed = path.trim().replace(/\/+$/, "");
  if (trimmed === "") return "/hooks";
  return trimmed.startsWith("/") ? trimmed : "/" + trimmed;
}

/**
 * Rozwiązuje konfigurację podsystemu wyzwalaczy zdalnych na podstawie zmiennych środowiskowych.
 *
 * Wartości liczbowe są zaokrąglane w dół i ograniczane od dołu do wartości dopuszczalnych,
 * a port jest ograniczany do przedziału od 0 do 65535.
 *
 * @param env Mapa zmiennych środowiskowych, z której odczytywane są zmienne DANACO_TRIGGER_*.
 * @returns Niezmienna konfiguracja podsystemu.
 */
function resolveTriggerConfig(env: EnvSource): TriggerConfig {
  const values = readGroup(TRIGGER, env);
  const publicUrl = values.PUBLIC_URL?.trim();
  return {
    listenAddress: values.LISTEN_ADDRESS,
    listenPort: Math.min(65535, Math.max(0, Math.floor(values.LISTEN_PORT))),
    listenPath: normalizePath(values.LISTEN_PATH),
    publicUrl: publicUrl === undefined || publicUrl === "" ? undefined : publicUrl.replace(/\/+$/, ""),
    maxTriggers: Math.max(1, Math.floor(values.MAX_TRIGGERS)),
    logLimit: Math.max(1, Math.floor(values.LOG_LIMIT)),
    payloadMax: Math.max(1, Math.floor(values.PAYLOAD_MAX)),
    promptMax: Math.max(1, Math.floor(values.PROMPT_MAX)),
  };
}

export { TRIGGER, normalizePath, resolveTriggerConfig };
export type { TriggerConfig };

/*
 * Copyright (c) 2026 Danaco Official (Danaco Holding Group Sp. z o.o.). Wszelkie prawa zastrzeżone.
 * Oprogramowanie objęte licencją własnościową; kopiowanie, modyfikowanie i rozpowszechnianie
 * bez pisemnej zgody Danaco Official jest zabronione.
 * Wsparcie: support@danaco-group.pl
 * Koniec pliku: trigger/keys
 */

// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe produktu Danaco Code udostępniane na warunkach licencji własnościowej;
// redystrybucja oraz modyfikacja bez pisemnej zgody podmiotu uprawnionego są zabronione.
// Wsparcie: support@danaco-group.pl.
// Koniec pliku.
