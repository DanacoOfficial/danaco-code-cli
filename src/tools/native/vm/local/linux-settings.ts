// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0

import { join } from "node:path";
import type { EnvSource, SpawnOutcome } from "../../core/index.ts";
import { LOCAL_PREFIX, readBranch } from "../branches.ts";
import type { Branch } from "../branches.ts";
import { allocate } from "./host.ts";
import type { Allocation } from "./host.ts";
import { runHelper } from "./machine.ts";
import { argumentsOf, settingsOf } from "./settings.ts";
import type { LocalContext } from "./stack.ts";

/** Stos linux: QEMU/KVM w kontenerze, Debian 13 z obrazu chmurowego i cloud-init, warstwa różnicowa qcow2 sesji. */
const LINUX = {
  IMAGE: "docker.io/dockurr/windows@sha256:0cff9eb0e7aee9953e55bc682852ca4fdca233145a58ae1ec94f0b0c01a2ed30",
  RUN_ARGS: "--cap-drop ALL --security-opt no-new-privileges --pids-limit 512",
  QEMU_PROGRAM: "qemu-system-x86_64",
  QEMU_ARGS:
    "-machine q35,accel=kvm -cpu host -smp {cpus} -m {memory_mb}M -device virtio-balloon-pci,free-page-reporting=on -drive file={disk},if=virtio,discard=unmap,detect-zeroes=unmap -nic user,model=virtio-net-pci{network} -object rng-random,id=los,filename=/dev/urandom -device virtio-rng-pci,rng=los -display none -monitor none -serial file:{console}",
  QEMU_IMG_PROGRAM: "qemu-img",
  TEMPLATE_MOUNT: "/wzorzec",
  SESSION_MOUNT: "/sesja",
  DISK_FILE: "dysk.qcow2",
  CONSOLE_FILE: "konsola.log",
  FORWARD_PORT: 2222,
  GUEST_SSH_PORT: 22,
  USER: "danaco",
  WORK_DIR: "/home/danaco/praca",
  PROGRAMS_DIR: "/home/danaco/programy",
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

type LinuxSettings = Branch<typeof LINUX>;

const TEMPLATE_DIRECTORY = "template";

function readLinuxSettings(env: EnvSource): LinuxSettings {
  return readBranch(env, LOCAL_PREFIX + "LINUX_", LINUX);
}

function templateDir(local: LocalContext): string {
  return join(local.stateDir, TEMPLATE_DIRECTORY);
}

function linuxAllocation(local: LocalContext, linux: LinuxSettings): Allocation {
  return allocate(local.host, settingsOf(local), { minCpus: linux.MIN_CPUS, maxCpus: linux.MAX_CPUS, minMemoryMb: linux.MIN_MEMORY_MB, maxMemoryMb: linux.MAX_MEMORY_MB });
}

/** Argumenty QEMU maszyny z przydziałem zasobów, dyskiem, przekierowaniem sieci i plikiem konsoli w ścieżkach kontenera. */
function qemuArguments(linux: LinuxSettings, allocation: Allocation, disk: string, network: string): string[] {
  return argumentsOf(linux.QEMU_ARGS, { cpus: allocation.cpus, memory_mb: allocation.memoryMb, disk, network, console: linux.SESSION_MOUNT + "/" + linux.CONSOLE_FILE });
}

/** `qemu-img` z obrazu stosu w jednorazowym kontenerze bez sieci; katalogi hosta podpięte jako `[host, kontener, tylko odczyt]`. */
function qemuImg(local: LocalContext, linux: LinuxSettings, mounts: readonly (readonly [string, string, boolean])[], args: readonly string[], timeoutMs?: number): Promise<SpawnOutcome> {
  return runHelper(local, { image: linux.IMAGE, entrypoint: linux.QEMU_IMG_PROGRAM, args, mounts, what: "qemu-img " + (args[0] ?? ""), ...(timeoutMs === undefined ? {} : { timeoutMs }) });
}

export { LINUX, TEMPLATE_DIRECTORY, readLinuxSettings, templateDir, linuxAllocation, qemuArguments, qemuImg };
export type { LinuxSettings };
