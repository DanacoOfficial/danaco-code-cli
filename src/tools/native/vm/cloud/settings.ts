// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0

import type { EnvSource } from "../../core/index.ts";
import { CLOUD_PREFIX, readBranch } from "../branches.ts";
import type { Branch } from "../branches.ts";
import type { Pool } from "../names.ts";

/** Ustawienia wspólne czterech chmur (`DANACO_VM_CLOUD_<NAZWA>`). */
const CLOUD = {
  TOKEN_FILE: "",
  TLS_CA_FILE: "",
  CLIENT_NAME: "danaco-code",
  CLIENT_VERSION: "1.1.0",
  CONNECT_TIMEOUT_S: 15,
  AUTH_TIMEOUT_S: 15,
  CONNECT_RETRIES: 2,
  CONNECT_RETRY_DELAY_MS: 1000,
  HEADER_MAX_BYTES: 1048576,
  FRAME_MAX_BYTES: 16777216,
  UPLOAD_MAX_MB: 2048,
  PROJECT_MAX_MB: 2048,
  DOWNLOAD_MAX_MB: 4096,
  RENDER_DOWNLOAD_MAX_MB: 32768,
  IMAGE_MAX_MB: 64,
  ARCHIVE_MAX_FILES: 200000,
  LOGCAT_LINES: 500,
  SWIPE_MS: 300,
  SHEET_WAIT_S: 30,
  SHEET_FILE_WAIT_S: 90,
  SHEET_STATE_WAIT_S: 0,
  RENDER_FRAMES_LISTED: 3,
  POOLS_CACHE_S: 300,
  PROJECT_TRANSFER: "auto",
  FAILURE_CODE: 1,
  BILLING_FILE: "cloud-billing.jsonl",
} as const;

/** Ustawienia jednej chmury (`DANACO_VM_CLOUD_<ŚRODOWISKO>_<NAZWA>`); puste pliki tokenu i CA biorą wartość wspólną. */
const ENVIRONMENT = {
  ENDPOINT: "unix:///run/danaco-vm-broker/api.sock",
  TOKEN_FILE: "",
  TLS_CA_FILE: "",
  TLS_SERVER_NAME: "",
} as const;

type CloudCommon = Branch<typeof CLOUD>;

interface CloudSettings {
  common: CloudCommon;
  environment: Pool;
  prefix: string;
  endpoint: string;
  tokenFile: string;
  caFile: string;
  serverName: string;
}

/** Przedrostek gałęzi jednej chmury, na przykład `DANACO_VM_CLOUD_DESIGN_STUDIO_`. */
function environmentPrefix(environment: Pool): string {
  return CLOUD_PREFIX + environment.toUpperCase().replaceAll("-", "_") + "_";
}

function readCloudSettings(env: EnvSource, environment: Pool): CloudSettings {
  const common = readBranch(env, CLOUD_PREFIX, CLOUD);
  const prefix = environmentPrefix(environment);
  const own = readBranch(env, prefix, ENVIRONMENT);
  return {
    common,
    environment,
    prefix,
    endpoint: own.ENDPOINT.trim(),
    tokenFile: own.TOKEN_FILE || common.TOKEN_FILE,
    caFile: own.TLS_CA_FILE || common.TLS_CA_FILE,
    serverName: own.TLS_SERVER_NAME,
  };
}

function megabytes(value: number): number {
  return value * 1024 * 1024;
}

export { CLOUD, ENVIRONMENT, environmentPrefix, readCloudSettings, megabytes };
export type { CloudCommon, CloudSettings };
