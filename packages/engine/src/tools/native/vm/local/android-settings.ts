// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/tools/native/vm/local/android-settings.ts
// Responsibility:   Moduł android-settings.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

/**
 * Moduł: native/vm/local/android-settings — konfiguracja stosu Android puli lokalnej.
 *
 * Odpowiedzialność: moduł definiuje grupę ustawień stosu Android dla puli lokalnej, odczytuje jej wartości
 * ze źródła środowiska oraz rozpoznaje wymiary ekranu profilu urządzenia.
 *
 * Zależności: moduł korzysta z typu źródła środowiska z rdzenia oraz z przedrostka i funkcji odczytu gałęzi
 * konfiguracji.
 *
 * Autor: Danaco Official — Danaco Agent.
 * Wersja: 1.1.0.
 * Licencja: oprogramowanie własnościowe Danaco; wszelkie prawa zastrzeżone.
 */

import type { EnvSource } from "../../core/index.ts";
import { LOCAL_PREFIX, readBranch } from "../branches.ts";
import type { Branch } from "../branches.ts";

const ANDROID_PREFIX = LOCAL_PREFIX + "ANDROID_";

/**
 * Ustawienia stosu Android puli lokalnej odczytywane z gałęzi `DANACO_CODE_CLI_VM_LOCAL_ANDROID_<NAZWA>`. Każde pole
 * deklaruje wartość domyślną stosowaną przy braku odpowiedniej zmiennej środowiskowej.
 */
const ANDROID = {
  IMAGE: "danaco/vm-local-android:1",
  BASE_IMAGE: "debian:bookworm-slim@sha256:3783cc01769c7b2b1b83a5c5ad96c815348e28ed7da68e2e3687004faa906251",
  SYSTEM_PACKAGES: "libx11-6 libx11-xcb1 libxext6 libxrender1 libxfixes3 libxi6 libxkbcommon0 libnss3 libdrm2 libgbm1 libpulse0 ca-certificates socat curl unzip",
  JAVA_PACKAGE: "openjdk-17-jre-headless",
  CMDLINE_TOOLS_URL: "https://dl.google.com/android/repository/commandlinetools-linux-11076708_latest.zip",
  SDK_PACKAGES: "platform-tools emulator",
  SYSTEM_IMAGE: "system-images;android-35;google_apis;x86_64",
  BUNDLETOOL_URL: "https://github.com/google/bundletool/releases/download/1.18.3/bundletool-all-1.18.3.jar",
  BUILD_TIMEOUT_S: 3600,
  SDK_DIR: "",
  CONTAINER_SDK_DIR: "/sdk",
  CONTAINER_BUNDLETOOL: "/opt/bundletool/bundletool.jar",
  APK_ANALYZER: "cmdline-tools/latest/bin/apkanalyzer",
  CONTAINER_JAVA: "java",
  CONTAINER_KEYTOOL: "keytool",
  MOUNT_SESSION: "/sesja",
  MOUNT_TEMPLATE: "/wzorzec",
  MOUNT_EXCHANGE: "/wymiana",
  MOUNT_DEVICE_TOOLS: "/urzadzenie",
  PIDS_LIMIT: 4096,
  ADB_SERVER_PORT: 5037,
  CONSOLE_PORT: 5554,
  ADB_PUBLISH_PORT: 0,
  SLOTS: 2,
  CPUS: 4,
  MEMORY_MB: 4096,
  HEAP_MB: 512,
  DISK_GB: 24,
  DATA_PARTITION: "8G",
  GPU_MODE: "swiftshader_indirect",
  PHONE_SCREEN: "1080x2400@420",
  TABLET_SCREEN: "1600x2560@320",
  DEVICE_TOOLS_DIR: "",
  DEVICE_BIN_DIR: "/data/local/tmp/bin",
  LOCALE: "pl-PL",
  TIMEZONE: "Europe/Warsaw",
  NETWORK_PROBE_HOST: "example.org",
  NETWORK_PROBE_COMMAND: "ping -c 1 -W 3 {host}",
  NETWORK_WIFI_COMMAND: "svc wifi enable; cmd wifi connect-network AndroidWifi open",
  DOWNLOAD_BASE: "/sdcard/",
  RUN_TIMEOUT_S: 120,
  STEP_TIMEOUT_S: 120,
  PROBE_TIMEOUT_S: 15,
  BOOT_TIMEOUT_S: 240,
  TEMPLATE_BOOT_TIMEOUT_S: 300,
  LAUNCHER_WAIT_S: 60,
  NETWORK_WAIT_S: 60,
  ROOT_ATTEMPTS: 3,
  ROOT_WAIT_S: 30,
  LOG_LINES: 15,
  SHUTDOWN_WAIT_S: 120,
  SETTLE_S: 5,
  CONVERT_TIMEOUT_S: 1800,
  POLL_MS: 1000,
  EXEC_KILL_MARGIN_S: 5,
  COMMAND_MAX_CHARS: 16000,
  TYPE_MAX_CHARS: 500,
  SWIPE_MS: 300,
  MAX_COORDINATE: 8192,
  LOGCAT_LINES: 500,
  LOGCAT_LINES_MIN: 10,
  LOGCAT_LINES_MAX: 5000,
  CRASH_LINES: 200,
  LOG_MAX_CHARS: 400000,
  CRASH_MAX_CHARS: 50000,
  UI_MAX_ELEMENTS: 300,
  DOWNLOAD_PREFIXES: "/sdcard/ /storage/emulated/0/ /data/local/tmp/",
  DOWNLOAD_MAX_MATCHES: 200,
  LISTED_MAX: 50,
  DEBUG_KEYSTORE_PASS: "android",
} as const;

/** Komplet ustawień stosu Android puli lokalnej po odczytaniu wartości z gałęzi konfiguracji. */
type AndroidSettings = Branch<typeof ANDROID>;

/**
 * Odczytuje komplet ustawień stosu Android puli lokalnej ze wskazanego źródła środowiska.
 *
 * @param env źródło zmiennych środowiskowych.
 * @returns Komplet ustawień stosu Android.
 */
function readAndroidSettings(env: EnvSource): AndroidSettings {
  return readBranch(env, ANDROID_PREFIX, ANDROID);
}

/**
 * Rozpoznaje wymiary ekranu profilu zapisane w postaci `<szerokość>x<wysokość>@<gęstość>`.
 *
 * @param text Zapis wymiarów ekranu profilu.
 * @returns Struktura z szerokością, wysokością i gęstością albo wartość pusta, gdy zapis jest nieczytelny.
 */
function screenOf(text: string): { width: string; height: string; density: string } | null {
  const found = /^(\d+)x(\d+)@(\d+)$/.exec(text.trim());
  return found === null ? null : { width: found[1] ?? "", height: found[2] ?? "", density: found[3] ?? "" };
}

export { ANDROID, readAndroidSettings, screenOf };
export type { AndroidSettings };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
