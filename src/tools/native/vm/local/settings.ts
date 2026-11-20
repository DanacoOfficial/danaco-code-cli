// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0

import { chmodSync, mkdirSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import type { EnvSource } from "../../core/index.ts";
import { LOCAL_PREFIX, readBranch } from "../branches.ts";
import type { Branch } from "../branches.ts";
import type { LocalContext } from "./stack.ts";

const CATALOG = {
  CATALOG_DIR: "/danaco-nexus/danaco-programs/catalog",
  CATALOG_HOST: "danaco-nexus",
  CATALOG_CACHE_DIR: "",
  CATALOG_SYNC_PROGRAM: "rsync",
  CATALOG_SYNC_SHELL: "ssh -o BatchMode=yes -o ConnectTimeout=15 -o ServerAliveInterval=30",
  CATALOG_SYNC_INTERVAL_S: 600,
  CATALOG_SYNC_TIMEOUT_S: 300,
} as const;

/** Rdzeń formy lokalnej: środowisko kontenerów, zasoby hosta, katalog stanu, nazwy, etykiety, porty i SSH. */
const LOCAL = {
  RUNTIME: "auto",
  RUNTIME_ORDER: "docker podman",
  RUNTIME_PROBE_TIMEOUT_S: 15,
  RUNTIME_PROBE_TTL_S: 300,
  DOCKER_HOST_ID: "{uid}:{gid}",
  PODMAN_HOST_ID: "0:0",
  DOCKER_KVM_ARGS: "--group-add {kvm_gid}",
  PODMAN_KVM_ARGS: "--group-add keep-groups",
  KVM_DEVICE: "/dev/kvm",
  STORAGE_DIR: "",
  CPU_SHARE_PCT: 75,
  MEMORY_SHARE_PCT: 50,
  SLOTS: 2,
  CONTAINER_PREFIX: "danaco-vm",
  LABEL_PREFIX: "pl.danaco.vm",
  NAME_MAX_CHARS: 40,
  BIND_ADDRESS: "127.0.0.1",
  COMMAND_TIMEOUT_S: 60,
  PULL_TIMEOUT_S: 1800,
  READY_INTERVAL_S: 2,
  HELPER_MOUNT: "/cel",
  PURGE_COMMAND: "find {mount} -mindepth 1 -delete",
  CHOWN_COMMAND: "chown -R {id} {mount}",
  ERROR_CODE: 1,
  ERROR_TAIL_CHARS: 300,
  SSH_PROGRAM: "ssh",
  SSH_KEYGEN_PROGRAM: "ssh-keygen",
  SCP_PROGRAM: "scp",
  SSH_KEY_FILE: "ssh/id_ed25519",
  SSH_KEY_COMMENT: "danaco-code@{host}",
  SSH_CONNECT_TIMEOUT_S: 10,
  SSH_ALIVE_INTERVAL_S: 30,
  SSH_PROBE_TIMEOUT_S: 15,
  UPLOAD_MAX_MB: 2048,
  RESULTS_MAX_MB: 2048,
  ARCHIVE_MAX_FILES: 20000,
  DOWNLOAD_MAX_PATHS: 50,
} as const;

type CatalogSettings = Branch<typeof CATALOG>;
type LocalSettings = Branch<typeof LOCAL>;

const MEGABYTE = 1024 * 1024;
const STATE_MODE = 0o700;

function readCatalogSettings(env: EnvSource): CatalogSettings {
  return readBranch(env, LOCAL_PREFIX, CATALOG);
}

function readLocalSettings(env: EnvSource): LocalSettings {
  return readBranch(env, LOCAL_PREFIX, LOCAL);
}

/** Rdzeń formy lokalnej kontekstu stosu; kontekst bez pola `settings` czyta gałąź ze środowiska wywołania. */
function settingsOf(local: Pick<LocalContext, "call" | "settings">): LocalSettings {
  return local.settings ?? readLocalSettings(local.call.context.env);
}

/** Sygnał przerwania operacji stosu; kontekst bez pola `signal` używa sygnału zadania. */
function signalOf(local: Pick<LocalContext, "call" | "signal">): AbortSignal {
  return local.signal ?? local.call.context.signal;
}

/** Katalog stanu formy lokalnej: `STORAGE_DIR`, a pusty — `$XDG_DATA_HOME/danaco-code/vm` albo `$HOME/.local/share/danaco-code/vm`. */
function storageRoot(env: EnvSource, settings: LocalSettings): string {
  if (settings.STORAGE_DIR !== "") return settings.STORAGE_DIR;
  const data = (env["XDG_DATA_HOME"] ?? "").trim() || join((env["HOME"] ?? "").trim() || homedir(), ".local", "share");
  return join(data, "danaco-code", "vm");
}

/** Katalog tylko dla konta Code CLI (0700); istniejący katalog tego konta z szerszymi prawami dostaje 0700. */
function privateDirectory(path: string): string {
  mkdirSync(path, { recursive: true, mode: STATE_MODE });
  const stat = statSync(path);
  if ((stat.mode & 0o077) !== 0 && stat.uid === process.getuid?.()) chmodSync(path, STATE_MODE);
  return path;
}

/** Limity archiwów przesyłu formy lokalnej. */
function transferLimits(settings: LocalSettings, kind: "upload" | "results"): { maxBytes: number; maxFiles: number } {
  return { maxBytes: (kind === "upload" ? settings.UPLOAD_MAX_MB : settings.RESULTS_MAX_MB) * MEGABYTE, maxFiles: settings.ARCHIVE_MAX_FILES };
}

/** Wartość ustawienia z polami `{nazwa}` zastąpionymi wartościami; pole nieznane zostaje bez zmian. */
function filled(template: string, values: Readonly<Record<string, string | number>>): string {
  return template.replace(/\{([a-z_]+)\}/g, (whole, name: string) => (values[name] === undefined ? whole : String(values[name])));
}

/** Argumenty z ustawienia: wartość po wypełnieniu pól dzielona na słowa białymi znakami. */
function argumentsOf(template: string, values: Readonly<Record<string, string | number>> = {}): string[] {
  return filled(template, values)
    .split(/\s+/)
    .filter((word) => word !== "");
}

export { CATALOG, LOCAL, MEGABYTE, STATE_MODE, readCatalogSettings, readLocalSettings, settingsOf, signalOf, storageRoot, privateDirectory, transferLimits, filled, argumentsOf };
export type { CatalogSettings, LocalSettings };
