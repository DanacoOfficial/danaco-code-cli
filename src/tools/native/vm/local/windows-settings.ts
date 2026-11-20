// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0

import { join } from "node:path";
import type { EnvSource } from "../../core/index.ts";
import { LOCAL_PREFIX, readBranch } from "../branches.ts";
import type { Branch } from "../branches.ts";
import { allocate } from "./host.ts";
import type { Allocation } from "./host.ts";
import { argumentsOf, settingsOf } from "./settings.ts";
import type { LocalContext } from "./stack.ts";

/** Stos windows: dockur/windows (QEMU/KVM) na warstwie różnicowej qcow2 nad wzorcem zainstalowanym przy pierwszym starcie. */
const WINDOWS = {
  IMAGE: "docker.io/dockurr/windows@sha256:0cff9eb0e7aee9953e55bc682852ca4fdca233145a58ae1ec94f0b0c01a2ed30",
  ENV: "VERSION=11e REGION=pl-PL KEYBOARD=pl-PL RAM_CHECK=N DISK_FMT=qcow2 USER_PORTS=22 BALLOONING=Y BALLOONING_RAM_THRESHOLD=70 BALLOONING_RAM_THRESHOLD_HARD=85",
  RESOURCE_ENV: "RAM_SIZE={memory_gb}G CPU_CORES={cpus} BALLOONING_MIN_MEM={balloon_gb}G",
  RUN_ARGS: "--device /dev/net/tun --cap-add NET_ADMIN --stop-timeout 120",
  USER: "danaco",
  WORK_DIR: "C:\\praca",
  SHARE: "\\\\host.lan\\Data",
  STORAGE_MOUNT: "/storage",
  TEMPLATE_MOUNT: "/wzorzec",
  OEM_MOUNT: "/oem",
  SHARED_MOUNT: "/shared",
  DISK_FILE: "data.qcow2",
  STATE_FILES: "windows.base windows.boot windows.mac windows.rom windows.vars windows.ver",
  QEMU_IMG_PROGRAM: "qemu-img",
  AUTHORIZED_KEYS_FILE: "C:\\ProgramData\\ssh\\administrators_authorized_keys",
  SSH_SHELL: "C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe",
  TIMEOUT_CLEANUP_COMMAND: "dotnet build-server shutdown 2>$null | Out-Null",
  SSH_PORT: 22,
  VNC_PORT: 5900,
  WEB_PORT: 8006,
  RDP_PORT: 3389,
  MIN_CPUS: 2,
  MAX_CPUS: 16,
  MIN_MEMORY_MB: 4096,
  MAX_MEMORY_MB: 32768,
  BALLOON_MIN_MB: 4096,
  MIN_DISK_GB: 64,
  START_S: 300,
  DESKTOP_WAIT_S: 90,
  TEMPLATE_TIMEOUT_S: 7200,
  TEMPLATE_POLL_S: 30,
  STOP_GRACE_S: 180,
  PASSWORD_BYTES: 18,
  COMMAND_MAX_CHARS: 16000,
  OUTPUT_WIDTH: 4096,
  VNC_TIMEOUT_S: 60,
  CLIPBOARD_WAIT_S: 10,
} as const;

type WindowsSettings = Branch<typeof WINDOWS>;

const TEMPLATE_DIRECTORY = "template";
const OEM_DIRECTORY = "oem";
const ACCOUNT_FILE = "account.env";
const MEGABYTES_PER_GIGABYTE = 1024;

function readWindowsSettings(env: EnvSource): WindowsSettings {
  return readBranch(env, LOCAL_PREFIX + "WINDOWS_", WINDOWS);
}

function windowsTemplateDir(local: LocalContext): string {
  return join(local.stateDir, TEMPLATE_DIRECTORY);
}

function oemDir(local: LocalContext): string {
  return join(local.stateDir, OEM_DIRECTORY);
}

/** Plik konta Windows (`USERNAME`, `PASSWORD`) z prawami 0600 przekazywany kontenerowi przez `--env-file`. */
function accountFile(local: LocalContext): string {
  return join(local.stateDir, ACCOUNT_FILE);
}

function windowsAllocation(local: LocalContext, windows: WindowsSettings): Allocation {
  return allocate(local.host, settingsOf(local), { minCpus: windows.MIN_CPUS, maxCpus: windows.MAX_CPUS, minMemoryMb: windows.MIN_MEMORY_MB, maxMemoryMb: windows.MAX_MEMORY_MB });
}

/** Zmienne dockur: stałe z `ENV` i zasoby z przydziału (`RESOURCE_ENV`). */
function environmentArguments(local: LocalContext, windows: WindowsSettings): string[] {
  const allocation = windowsAllocation(local, windows);
  const gigabytes = (megabytes: number): number => Math.max(Math.floor(megabytes / MEGABYTES_PER_GIGABYTE), 1);
  const values = { memory_gb: gigabytes(allocation.memoryMb), cpus: allocation.cpus, balloon_gb: gigabytes(Math.min(windows.BALLOON_MIN_MB, allocation.memoryMb)) };
  return [...argumentsOf(windows.ENV), ...argumentsOf(windows.RESOURCE_ENV, values)].flatMap((pair) => ["-e", pair]);
}

/**
 * Skrypt PowerShell jako polecenie SSH: domyślna powłoka SSH Windows (PowerShell 5.1) oddaje tylko kod 0 albo 1,
 * więc kod programu przechodzi jawnym `exit $LASTEXITCODE`, a treść idzie w UTF-16 Base64 bez cytowania.
 */
function encodedScript(content: string): string {
  const script = "$ProgressPreference='SilentlyContinue'; [Console]::OutputEncoding=[Text.Encoding]::UTF8; $OutputEncoding=[Text.Encoding]::UTF8; " + content;
  return "powershell -NoProfile -NonInteractive -ExecutionPolicy Bypass -EncodedCommand " + Buffer.from(script, "utf16le").toString("base64") + "; exit $LASTEXITCODE";
}

export { WINDOWS, readWindowsSettings, windowsTemplateDir, oemDir, accountFile, windowsAllocation, environmentArguments, encodedScript };
export type { WindowsSettings };
