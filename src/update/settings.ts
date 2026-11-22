// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł: update/settings.
// Odpowiedzialność: rozwiązuje konfigurację samoaktualizacji z grupy zmiennych DANACO_UPDATE_*,
//   wyznacza adres manifestu wydania (jawny albo wyprowadzony z bramy API), nazwę celu systemu
//   operacyjnego i architektury oraz wymusza szyfrowany transport adresów.
// Zależności: config/group, config/config, config/env, update/errors.
// Autor: Danaco Official — Danaco Agent.
// Licencja: licencja własnościowa Danaco.

import { defineGroup, readGroup } from "../config/group.ts";
import { findApiBase } from "../api/endpoint.ts";
import type { EnvSource } from "../config/env.ts";
import { UpdateError } from "./errors.ts";

/** Stała dotyczy: grupa zmiennych aktualizacji: adres, kanał, ścieżka manifestu oraz identyfikator klucza. */
const UPDATE = defineGroup("UPDATE", {
  URL: { kind: "optional" },
  CHANNEL: { kind: "string", fallback: "stable" },
  PATH: { kind: "string", fallback: "/v1/updates/{channel}/manifest.json" },
  KEY_ID: { kind: "optional" },
  TIMEOUT_MS: { kind: "number", fallback: 60000 },
  MAX_BYTES: { kind: "number", fallback: 1073741824 },
  ALLOW_INSECURE: { kind: "boolean", fallback: false },
});

/**
 * Typ dotyczy: rozwiązana konfiguracja sektora aktualizacji. Pole `manifestUrl` jest nieokreślone, gdy nie
 * skonfigurowano ani adresu jawnego, ani adresu interfejsu; decyzję o błędzie podejmuje {@link requireManifestUrl}.
 */
interface UpdateConfig {
  readonly manifestUrl: string | undefined;
  readonly channel: string;
  readonly pinnedKeyId: string | undefined;
  readonly timeoutMs: number;
  readonly maxBytes: number;
  readonly allowInsecure: boolean;
}

function positiveInteger(value: number, fallback: number): number {
  if (!Number.isFinite(value)) return fallback;
  const truncated = Math.trunc(value);
  return truncated >= 1 ? truncated : fallback;
}

function deriveFromApi(env: EnvSource, channel: string, path: string): string | undefined {
  const base = findApiBase(env)?.url;
  if (base === undefined) return undefined;
  const relative = path.replaceAll("{channel}", encodeURIComponent(channel));
  return base + (relative.startsWith("/") ? relative : `/${relative}`);
}

/**
 * Rozwiązuje konfigurację samoaktualizacji na podstawie zmiennych DANACO_UPDATE_*. Gdy zmienna
 * DANACO_UPDATE_URL nie jest ustawiona, adres manifestu jest wyprowadzany z adresu interfejsu danaco-code
 * (DANACO_CODE_API_URL), szablonem ścieżki DANACO_UPDATE_PATH i kanałem.
 *
 * @param env Źródło zmiennych środowiskowych; domyślnie środowisko procesu.
 * @returns Konfiguracja z ograniczonymi do zakresów bezpiecznych wartościami liczbowymi.
 * @throws DanacoError, gdy zmienna adresu interfejsu jest ustawiona, lecz nieprawidłowa.
 */
function resolveUpdateConfig(env: EnvSource = process.env): UpdateConfig {
  const raw = readGroup(UPDATE, env);
  const manifestUrl = raw.URL ?? deriveFromApi(env, raw.CHANNEL, raw.PATH);
  return {
    manifestUrl,
    channel: raw.CHANNEL,
    pinnedKeyId: raw.KEY_ID,
    timeoutMs: positiveInteger(raw.TIMEOUT_MS, 60000),
    maxBytes: positiveInteger(raw.MAX_BYTES, 1073741824),
    allowInsecure: raw.ALLOW_INSECURE,
  };
}

/**
 * Zwraca adres manifestu albo zgłasza jawny błąd, gdy adres nie został skonfigurowany.
 *
 * @param config Rozwiązana konfiguracja sektora aktualizacji.
 * @param override Adres przekazany bezpośrednio przez wywołującego, o pierwszeństwie nad konfiguracją.
 * @returns Adres manifestu wydania.
 * @throws {@link UpdateError} Gdy brak adresu jawnego, adresu interfejsu i adresu przekazanego.
 */
function requireManifestUrl(config: UpdateConfig, override?: string): string {
  const url = override ?? config.manifestUrl;
  if (url === undefined) {
    throw new UpdateError(
      "ERR_UPDATE_NO_SOURCE",
      "brak adresu manifestu aktualizacji: brak adresu interfejsu danaco-code (do dokończenia) albo ustaw DANACO_UPDATE_URL",
    );
  }
  return url;
}

/**
 * Sprawdza, że adres używa szyfrowanego transportu, o ile nie dopuszczono jawnie połączenia
 * nieszyfrowanego zmienną DANACO_UPDATE_ALLOW_INSECURE.
 *
 * @param url Adres manifestu lub artefaktu.
 * @param allowInsecure Flaga dopuszczenia transportu bez szyfrowania.
 * @returns Rozłożony adres.
 * @throws {@link UpdateError} Gdy adres jest nieprawidłowy albo transport nie jest szyfrowany.
 */
function assertSecureUrl(url: string, allowInsecure: boolean): URL {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch (cause) {
    throw new UpdateError("ERR_UPDATE_INVALID_URL", `adres aktualizacji jest nieprawidłowy: ${url}`, { cause });
  }
  if (parsed.protocol === "https:") return parsed;
  if (allowInsecure && parsed.protocol === "http:") return parsed;
  throw new UpdateError("ERR_UPDATE_INSECURE_SOURCE", `adres aktualizacji nie używa szyfrowanego transportu: ${url}`);
}

/**
 * Wyznacza nazwę celu artefaktu w postaci `system-architektura`, na przykład `linux-x64`,
 * `darwin-arm64` albo `windows-x64`.
 *
 * @param platform Identyfikator platformy; domyślnie platforma bieżącego procesu.
 * @param arch Identyfikator architektury; domyślnie architektura bieżącego procesu.
 * @returns Nazwa celu zgodna z kluczami sekcji `artifacts` manifestu wydania.
 */
function targetName(platform: string = process.platform, arch: string = process.arch): string {
  const os = platform === "win32" ? "windows" : platform;
  return `${os}-${arch}`;
}

export { UPDATE, resolveUpdateConfig, requireManifestUrl, assertSecureUrl, targetName };
export type { UpdateConfig };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Licencja własnościowa Danaco; użycie wyłącznie na warunkach licencji produktu Danaco Code.
// Wsparcie: support@danaco-group.pl
// Koniec pliku.
