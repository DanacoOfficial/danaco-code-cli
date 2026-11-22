// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł: provisioning/index.
// Odpowiedzialność: udostępnia publiczny interfejs sektora obowiązkowego provisioningu komponentów,
//   obejmujący taksonomię błędów, opis manifestu, konfigurację źródła, pobieranie, weryfikację
//   podpisu, skład per-OS oraz orkiestrację kroku instalacji.
// Zależności: provisioning/errors, provisioning/manifest, provisioning/source, provisioning/download,
//   provisioning/verify, provisioning/store, provisioning/installer.
// Autor: Danaco Official — Danaco Agent.
// Licencja: licencja własnościowa Danaco.

export {
  ProvisioningError,
  ManifestError,
  DownloadError,
  ChecksumMismatchError,
  SizeMismatchError,
  SignatureRejectedError,
  InsecureSourceError,
  isProvisioningError,
} from "./errors.ts";

export { parseManifest, parseManifestText, componentFileName, loadManifest } from "./manifest.ts";
export type { ComponentChecksum, RequiredComponent, ProvisioningManifest, ManifestSourceDeps } from "./manifest.ts";

export { PROVISIONING, resolveProvisioningConfig, assertSecureUrl, componentUrl } from "./source.ts";
export type { ProvisioningConfig } from "./source.ts";

export { downloadBytes, downloadComponent, matchesChecksum, runPool } from "./download.ts";
export type { Fetcher, FetchResponseLike, DownloadDeps } from "./download.ts";

export { resolveVerification, verifyComponentSignature } from "./verify.ts";
export type { VerificationContext, ComponentVerification } from "./verify.ts";

export { componentPath, isComponentInstalled, writeComponent, DEFAULT_STORE_DEPS } from "./store.ts";
export type { StoreDeps } from "./store.ts";

export { install, ensureProvisioned } from "./installer.ts";
export type { InstallOptions, InstallReport, ComponentOutcome, ComponentStatus } from "./installer.ts";

export { DEFAULT_MANIFEST_DEPS, applyProvisioningPlan, manifestForPlan, provisionedProbe, tryLoadManifest } from "./plan.ts";
export type { ApplyPlanOptions, PlanOutcome } from "./plan.ts";

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Licencja własnościowa Danaco; użycie wyłącznie na warunkach licencji produktu Danaco Code.
// Wsparcie: support@danaco-group.pl
// Koniec pliku.
