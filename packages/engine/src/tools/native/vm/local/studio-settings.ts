// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/tools/native/vm/local/studio-settings.ts
// Responsibility:   Moduł studio-settings.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

/**
 * Moduł: native/vm/local/studio-settings — konfiguracja sandboxa projektowego puli lokalnej.
 *
 * Odpowiedzialność: moduł definiuje grupę ustawień sandboxa projektowego, odczytuje jej wartości, wyznacza
 * rodzaje sandboxa z przypisanymi profilami publicznymi oraz udostępnia funkcje odczytu list, par klucz-wartość
 * i wymiarów z ustawień.
 *
 * Zależności: moduł korzysta z typu źródła środowiska, z gałęzi konfiguracji oraz z wykazu profili publicznych.
 *
 * Autor: Danaco Official — Danaco Agent.
 * Wersja: 1.1.0.
 * Licencja: oprogramowanie własnościowe Danaco; wszelkie prawa zastrzeżone.
 */

import type { EnvSource } from "../../core/index.ts";
import { LOCAL_PREFIX, readBranch } from "../branches.ts";
import type { Branch } from "../branches.ts";
import { STUDIO_PROFILES } from "../names.ts";

const STUDIO_PREFIX = LOCAL_PREFIX + "STUDIO_";

/**
 * Ustawienia sandboxa projektowego puli lokalnej odczytywane z gałęzi `DANACO_CODE_CLI_VM_LOCAL_STUDIO_<NAZWA>`. Każde pole
 * deklaruje wartość domyślną stosowaną przy braku odpowiedniej zmiennej środowiskowej.
 */
const STUDIO = {
  MIN_CPUS: 2,
  MIN_MEMORY_MB: 4096,
  MIN_DISK_GB: 20,
  HOST_PROGRAMS: "",
  BASE_IMAGE: "debian:13",
  PACKAGES:
    "xvfb openbox x11vnc novnc websockify dbus python3 python3-pil xdotool x11-utils imagemagick librsvg2-bin poppler-utils ffmpeg " +
    "inkscape chromium blender kdenlive melt nodejs npm fonts-dejavu-core fonts-noto-core ca-certificates procps util-linux coreutils tar gzip",
  NPM_PACKAGES: "hyperframes",
  PACKAGE_INSTALL: "apt-get update && apt-get install -y --no-install-recommends {packages} && apt-get clean && rm -rf /var/lib/apt/lists/*",
  NPM_INSTALL: "npm install -g {packages}",
  USER_SETUP: "(getent group {gid} || groupadd -g {gid} studio) && (getent passwd {uid} || useradd -M -N -u {uid} -g {gid} -d {home} studio)",
  IMAGE: "danaco-vm-studio",
  BUILD_TIMEOUT_S: 7200,
  RUNTIME_TIMEOUT_S: 120,
  NAME_PREFIX: "danaco-studio",
  LABEL: "danaco.vm.studio",
  USER: "",
  PODMAN_USERNS: "keep-id",
  INIT: true,
  READ_ONLY: true,
  NETWORK: "",
  CPUS: 0,
  MEMORY_MB: 0,
  SHM_MB: 2048,
  TMPFS_MB: 8192,
  SLOTS: 2,
  KINDS: "graphics=graphics,web;3d=3d,animation;video=video",
  TOOL_GRAPHICS: "inkscape",
  TOOL_WEB: "chromium --no-sandbox --no-first-run --no-default-browser-check --user-data-dir=/users/studio/.chromium about:blank",
  TOOL_3D: "blender",
  TOOL_ANIMATION: "hyperframes-studio --no-sandbox --no-first-run --no-default-browser-check --user-data-dir=/users/studio/.chromium",
  TOOL_VIDEO: "kdenlive",
  WORK_EXTENSIONS: "blender=.blend;kdenlive=.kdenlive",
  COMPOSITION_TOOL: "hyperframes-studio",
  COMPOSITION_PORT: 3002,
  COMPOSITION_COPY_MAX_MB: 1024,
  BROWSER: "chromium",
  RESOLUTION: "1920x1080x24",
  DISPLAY: ":1",
  WINDOW_MANAGER: "openbox --sm-disable",
  VNC_PORT: 5900,
  PREVIEW_PORT: 6080,
  NOVNC_DIR: "/usr/share/novnc",
  VNC_PASSWORD_CHARS: 8,
  PREVIEW_URL: "http://{host}:{port}/vnc.html?autoconnect=1&resize=scale&password={password}",
  START_S: 90,
  LOG_LINES: 40,
  TMP_DIR: "/tmp",
  EXEC_TIMEOUT_EXIT: 124,
  WORK_DIR: "/praca",
  PROJECT_DIR: "/projekt",
  HOME_DIR: "/home/studio",
  SETTINGS_DIR: "/run/studio",
  EXCHANGE_DIR: "/run/wymiana",
  RUN_STATE_DIR: "/tmp/studio",
  PROGRAM_PATH: "/usr/local/bin/studio-sesja",
  COMPOSITION_TOOL_PATH: "/usr/local/bin/hyperframes-studio",
  LANG: "C.UTF-8",
  EXEC_TIMEOUT_PROGRAM: "timeout",
  EXEC_KILL_AFTER_S: 10,
  EXEC_INTERPRETER: "bash -lc",
  UPLOAD_MAX_MB: 4096,
  RESULTS_MAX_MB: 16384,
  RESULTS_MAX_FILES: 200000,
  PATHS_MAX: 50,
  SKIPPED_MAX: 50,
  SHEET_SETTLE_S: 0.7,
  SHEET_SETTLE_MAX_S: 120,
  SHEET_MAX_MB: 32,
  SHEET_TILE: "480x300",
  SHEET_COLUMNS: 3,
  SHEET_PAGE_SIZES: "1440x900,768x1024,390x844",
  SHEET_VIDEO_FRAMES: 4,
  SHEET_DOCUMENT_PAGES: 4,
  SHEET_EDIT_FRAMES: "0,50,100,200",
  SHEET_BLEND_PERCENT: 25,
  SHEET_KEEP: 15,
  SHEET_DEPTH: 8,
  SHEET_TOOL_TIMEOUT_S: 120,
  RENDER_DIRECTORY: "renders",
  RENDER_INPUT_DIR: "/wejscie",
  RENDER_OUTPUT_DIR: "/wyniki",
  RENDER_STATE_DIR: "/stan",
  RENDER_ORDER_FILE: "/zlecenie.json",
  RENDER_LOCK_DIR: "/run/blokada",
  RENDER_THREADS: 8,
  RENDER_MAX_ACTIVE: 4,
  RENDER_MAX_S: 28800,
  RENDER_INPUT_MAX_MB: 8192,
  RENDER_RESULTS_MAX_MB: 32768,
  RENDER_HIDE_S: 3600,
  RENDER_KEEP_S: 259200,
  RENDER_RETENTION_S: 172800,
  RENDER_PRIORITY: "nice -n 19 ionice -c 3",
  RENDER_CPU_SHARES: 2,
  RENDER_CPUS: 0,
  RENDER_FPS: 24,
  RENDER_VIDEO_CRF: 16,
  RENDER_MELT_CRF: 18,
  RENDER_SAMPLES_MAX: 8192,
  RENDER_SIZE_MIN: 16,
  RENDER_SIZE_MAX: 8192,
  RENDER_FRAME_MAX: 1000000,
  RENDER_FPS_MAX: 240,
  RENDER_CRF_MAX: 51,
  RENDER_COMPOSITION_WORKERS: 4,
} as const;

/** Komplet ustawień sandboxa projektowego po odczytaniu wartości z gałęzi konfiguracji. */
type StudioSettings = Branch<typeof STUDIO>;

/**
 * Rodzaj sandboxa projektowego odpowiadający puli `design-studio-<rodzaj>`. Pola wskazują nazwę rodzaju oraz listę
 * profili publicznych w kolejności konfiguracji.
 */
interface StudioKind {
  name: string;
  profiles: string[];
}

/**
 * Odczytuje komplet ustawień sandboxa projektowego ze wskazanego źródła środowiska.
 *
 * @param env źródło zmiennych środowiskowych.
 * @returns Komplet ustawień sandboxa projektowego.
 */
function readStudioSettings(env: EnvSource): StudioSettings {
  return readBranch(env, STUDIO_PREFIX, STUDIO);
}

/**
 * Rozdziela wartość ustawienia na słowa według białych znaków; wartość złożona z pojedynczego łącznika oznacza
 * listę pustą.
 *
 * @param text Wartość ustawienia.
 * @returns Lista słów wyprowadzona z wartości.
 */
function words(text: string): string[] {
  return text.trim() === "-" ? [] : text.split(/\s+/).filter((word) => word !== "");
}

/**
 * Wyprowadza rodzaje sandboxa projektowego z ustawienia rodzajów, pomijając profile spoza wykazu publicznego.
 *
 * @param settings Ustawienia sandboxa projektowego wskazujące ustawienie rodzajów.
 * @returns Lista rodzajów sandboxa projektowego.
 */
function studioKinds(settings: StudioSettings): StudioKind[] {
  const kinds: StudioKind[] = [];
  for (const part of settings.KINDS.split(";")) {
    const [name = "", list = ""] = part.split("=").map((item) => item.trim());
    const profiles = list.split(",").map((item) => item.trim()).filter((item) => STUDIO_PROFILES[item] !== undefined);
    if (/^[a-z0-9-]+$/.test(name) && profiles.length > 0) kinds.push({ name, profiles });
  }
  return kinds;
}

/**
 * Wyznacza rodzaj sandboxa projektowego obejmujący wskazany profil publiczny.
 *
 * @param settings Ustawienia sandboxa projektowego.
 * @param profile Nazwa profilu publicznego.
 * @returns Rodzaj sandboxa projektowego albo wartość pusta, gdy profil nie należy do żadnego rodzaju.
 */
function kindOfProfile(settings: StudioSettings, profile: string): StudioKind | undefined {
  return studioKinds(settings).find((kind) => kind.profiles.includes(profile));
}

/**
 * Wyprowadza polecenie narzędzia głównego dla wskazanego profilu publicznego.
 *
 * @param settings Ustawienia sandboxa projektowego wskazujące polecenia narzędzi profili.
 * @param profile Nazwa profilu publicznego.
 * @returns Polecenie narzędzia głównego profilu albo lista pusta, gdy nie jest określone.
 */
function toolCommand(settings: StudioSettings, profile: string): string[] {
  const key = "TOOL_" + profile.toUpperCase();
  const value = (settings as Record<string, unknown>)[key];
  return typeof value === "string" ? words(value) : [];
}

/**
 * Rozpoznaje pary klucz-wartość rozdzielone średnikami w wartości ustawienia.
 *
 * @param text Wartość ustawienia.
 * @returns Odwzorowanie kluczy na wartości.
 */
function pairs(text: string): Record<string, string> {
  const found: Record<string, string> = {};
  for (const part of text.split(";")) {
    const [key = "", value = ""] = part.split("=").map((item) => item.trim());
    if (key !== "" && value !== "") found[key] = value;
  }
  return found;
}

/**
 * Rozpoznaje parę wymiarów zapisaną w postaci `<szerokość>x<wysokość>` z wartości ustawienia.
 *
 * @param text Wartość ustawienia.
 * @returns Para wymiarów albo wartość pusta, gdy zapis jest nieczytelny.
 */
function dimensions(text: string): [number, number] | null {
  const match = /^(\d+)x(\d+)/.exec(text.trim());
  return match === null ? null : [Number(match[1]), Number(match[2])];
}

export { STUDIO, STUDIO_PREFIX, readStudioSettings, words, studioKinds, kindOfProfile, toolCommand, pairs, dimensions };
export type { StudioSettings, StudioKind };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
