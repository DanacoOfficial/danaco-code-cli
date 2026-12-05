// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/tools/native/vm/local/linux-settings.ts
// Responsibility:   Moduł linux-settings.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

/**
 * Moduł: native/vm/local/linux-settings — konfiguracja stosu Linux puli lokalnej.
 *
 * Odpowiedzialność: moduł definiuje grupę ustawień stosu Linux puli lokalnej, odczytuje jej wartości,
 * wyznacza katalog wzorca, przydziela zasoby maszyny oraz składa argumenty uruchomienia maszyny i narzędzia
 * obrazu dysku.
 *
 * Zależności: moduł korzysta z operacji ścieżek, z typów źródła środowiska i wyniku procesu, z gałęzi
 * konfiguracji, z modułu przydziału zasobów hosta, z uruchomienia narzędzia w kontenerze oraz z funkcji
 * konfiguracji lokalnej i typu kontekstu puli.
 *
 * Autor: Danaco Official — Danaco Agent.
 * Wersja: 1.1.0.
 * Licencja: oprogramowanie własnościowe Danaco; wszelkie prawa zastrzeżone.
 */

import { join } from "node:path";
import type { EnvSource, SpawnOutcome } from "../../core/index.ts";
import { LOCAL_PREFIX, readBranch } from "../branches.ts";
import type { Branch } from "../branches.ts";
import { qemuValues } from "./acceleration.ts";
import type { Acceleration } from "./acceleration.ts";
import { allocate } from "./host.ts";
import type { Allocation } from "./host.ts";
import { runHelper } from "./machine.ts";
import { argumentsOf, settingsOf } from "./settings.ts";
import type { LocalContext } from "./stack.ts";

/**
 * Ustawienia stosu Linux puli lokalnej odczytywane z gałęzi `DANACO_CODE_CLI_VM_LOCAL_LINUX_<NAZWA>`. Stos uruchamia
 * maszynę z akceleracją sprzętową w kontenerze na warstwie różnicowej sesji nad wzorcem systemu bazowego;
 * każde pole deklaruje wartość domyślną stosowaną przy braku odpowiedniej zmiennej środowiskowej.
 */
const LINUX = {
  IMAGE: "docker.io/dockurr/windows@sha256:0cff9eb0e7aee9953e55bc682852ca4fdca233145a58ae1ec94f0b0c01a2ed30",
  RUN_ARGS: "--cap-drop ALL --security-opt no-new-privileges --pids-limit 512",
  QEMU_PROGRAM: "qemu-system-x86_64",
  QEMU_ARGS:
    "-machine q35,accel={accel} -cpu {cpu} -smp {cpus} -m {memory_mb}M -device virtio-balloon-pci,free-page-reporting=on -drive file={disk},if=virtio,discard=unmap,detect-zeroes=unmap -nic user,model=virtio-net-pci{network} -object rng-random,id=los,filename=/dev/urandom -device virtio-rng-pci,rng=los -display none -monitor none -serial file:{console}",
  QEMU_IMG_PROGRAM: "qemu-img",
  TEMPLATE_MOUNT: "/wzorzec",
  SESSION_MOUNT: "/sesja",
  DISK_FILE: "dysk.qcow2",
  CONSOLE_FILE: "konsola.log",
  FORWARD_PORT: 2222,
  GUEST_SSH_PORT: 22,
  USER: "danaco",
  WORK_DIR: "/users/danaco/praca",
  PROGRAMS_DIR: "/users/danaco/programy",
  PID_FILE: "/tmp/.danaco-exec-{id}.pid",
  TRANSFER_FILE: "/tmp/.danaco-transfer-{id}.tar.gz",
  DESCRIBE_COMMAND: ". /etc/os-release; echo \"$PRETTY_NAME\"; nproc; free -g | awk '/Mem/{print $2}'",
  KILL_MARGIN_S: 5,
  START_S: 180,
  MIN_CPUS: 2,
  MAX_CPUS: 16,
  MIN_MEMORY_MB: 2048,
  MAX_MEMORY_MB: 16384,
  MIN_DISK_GB: 20,
  DISK_GB: 40,
  COMMAND_MAX_CHARS: 64000,
  SOURCE_URL: "https://cloud.debian.org/images/cloud/trixie/latest/",
  SOURCE_IMAGE: "debian-13-genericcloud-amd64.qcow2",
  SOURCE_CHECKSUMS: "SHA512SUMS",
  DOWNLOAD_TIMEOUT_S: 3600,
  SEED_COMMAND: "python3 -m http.server {port} --bind 127.0.0.1",
  SEED_PORT: 8123,
  SEED_SMBIOS: "type=1,serial=ds=nocloud;s=http://10.0.2.2:{port}/",
  HOSTNAME: "srodowisko-linux",
  TIMEZONE: "Europe/Warsaw",
  LOCALE: "pl_PL.UTF-8",
  PACKAGES:
    "build-essential git curl wget ca-certificates python3 python3-venv python3-pip pipx unzip zip xz-utils zstd file rsync pkg-config cmake ninja-build jq patch quilt devscripts debhelper fakeroot strace gdb locales clang libgtk-3-dev libgtk-4-dev libglib2.0-dev qt6-base-dev qt6-base-dev-tools desktop-file-utils librsvg2-bin imagemagick dh-make lintian flatpak flatpak-builder appstream podman buildah uidmap slirp4netns fuse-overlayfs fuse3 libfuse2t64 libssl-dev zlib1g-dev sqlite3 libsqlite3-dev nodejs npm rustc cargo openjdk-21-jdk-headless maven golang-go",
  POWEROFF_TIMEOUT_S: 120,
  TEMPLATE_TIMEOUT_S: 1800,
  TEMPLATE_POLL_S: 5,
} as const;

/** Komplet ustawień stosu Linux puli lokalnej po odczytaniu wartości z gałęzi konfiguracji. */
type LinuxSettings = Branch<typeof LINUX>;

const TEMPLATE_DIRECTORY = "template";

/**
 * Odczytuje komplet ustawień stosu Linux puli lokalnej ze wskazanego źródła środowiska.
 *
 * @param env źródło zmiennych środowiskowych.
 * @returns Komplet ustawień stosu Linux.
 */
function readLinuxSettings(env: EnvSource): LinuxSettings {
  return readBranch(env, LOCAL_PREFIX + "LINUX_", LINUX);
}

/**
 * Wyznacza katalog wzorca stosu Linux w katalogu stanu puli.
 *
 * @param local Kontekst puli lokalnej dostarczający katalog stanu.
 * @returns Ścieżka katalogu wzorca.
 */
function templateDir(local: LocalContext): string {
  return join(local.stateDir, TEMPLATE_DIRECTORY);
}

/**
 * Przydziela zasoby maszyny Linux na podstawie zasobów hosta oraz granic konfiguracji stosu.
 *
 * @param local Kontekst puli lokalnej dostarczający zasoby hosta oraz konfigurację.
 * @param linux Ustawienia stosu Linux wskazujące granice liczby rdzeni i rozmiaru pamięci.
 * @returns Przydział zasobów maszyny.
 */
function linuxAllocation(local: LocalContext, linux: LinuxSettings): Allocation {
  return allocate(local.host, settingsOf(local), { minCpus: linux.MIN_CPUS, maxCpus: linux.MAX_CPUS, minMemoryMb: linux.MIN_MEMORY_MB, maxMemoryMb: linux.MAX_MEMORY_MB });
}

/**
 * Składa argumenty uruchomienia maszyny Linux, uzupełniając wzorzec argumentów wartościami przydziału zasobów,
 * ścieżką dysku, konfiguracją sieci, ścieżką pliku konsoli w przestrzeni kontenera oraz mechanizmem akceleracji
 * z modelem procesora.
 *
 * @param linux Ustawienia stosu Linux wskazujące wzorzec argumentów oraz ścieżki kontenera.
 * @param allocation Przydział zasobów maszyny.
 * @param disk Ścieżka dysku maszyny w przestrzeni kontenera.
 * @param network Fragment konfiguracji sieci maszyny.
 * @param acceleration Wybrana akceleracja maszyny.
 * @returns Lista argumentów uruchomienia maszyny.
 */
function qemuArguments(linux: LinuxSettings, allocation: Allocation, disk: string, network: string, acceleration: Acceleration): string[] {
  return argumentsOf(linux.QEMU_ARGS, { cpus: allocation.cpus, memory_mb: allocation.memoryMb, disk, network, console: linux.SESSION_MOUNT + "/" + linux.CONSOLE_FILE, ...qemuValues(acceleration) });
}

/**
 * Uruchamia narzędzie obrazu dysku z obrazu stosu w jednorazowym kontenerze bez dostępu do sieci, podpinając
 * wskazane katalogi hosta jako montowania o postaci [ścieżka hosta, ścieżka kontenera, tylko do odczytu].
 *
 * @param local Kontekst puli lokalnej.
 * @param linux Ustawienia stosu Linux wskazujące obraz oraz program narzędzia obrazu dysku.
 * @param mounts Lista montowań katalogów hosta do przestrzeni kontenera.
 * @param args Argumenty narzędzia obrazu dysku.
 * @param timeoutMs Opcjonalny limit czasu wykonania wyrażony w milisekundach.
 * @returns Wynik uruchomienia narzędzia obrazu dysku.
 */
function qemuImg(local: LocalContext, linux: LinuxSettings, mounts: readonly (readonly [string, string, boolean])[], args: readonly string[], timeoutMs?: number): Promise<SpawnOutcome> {
  return runHelper(local, { image: linux.IMAGE, entrypoint: linux.QEMU_IMG_PROGRAM, args, mounts, what: "qemu-img " + (args[0] ?? ""), ...(timeoutMs === undefined ? {} : { timeoutMs }) });
}

export { LINUX, TEMPLATE_DIRECTORY, readLinuxSettings, templateDir, linuxAllocation, qemuArguments, qemuImg };
export type { LinuxSettings };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
