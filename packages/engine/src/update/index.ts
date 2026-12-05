// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/update/index.ts
// Responsibility:   stanowi publiczny punkt wejścia sektora samoaktualizacji pliku wykonywalnego Code CLI: udostępnia sprawdzanie dostępności nowszej wersji, instalację z weryfikacją sumy SHA-256 i podpisu manifestu, format manifestu wydania oraz taksonomię błędów.
// Dependencies:     moduły składowe katalogu update wymienione w instrukcjach eksportu.
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

export { checkForUpdate, runUpdate } from "./updater.ts";
export type { UpdateCheck, UpdateOptions, UpdateResult } from "./updater.ts";
export { UpdateError, ReplaceError, isUpdateError } from "./errors.ts";
export type { UpdateErrorCode } from "./errors.ts";
export { MANIFEST_PRODUCT, MANIFEST_SCHEMA_VERSION, parseManifest, canonicalManifest, signManifest, verifyManifestSignature } from "./manifest.ts";
export type { ManifestArtifact, ManifestSignature, ReleaseManifest, UnsignedManifest } from "./manifest.ts";
export { UPDATE, resolveUpdateConfig, targetName } from "./settings.ts";
export type { UpdateConfig } from "./settings.ts";
export { CURRENT_VERSION, compareVersions, isValidVersion, parseVersion } from "./version.ts";
export { createVersionHealthCheck, replaceExecutable } from "./replace.ts";
export type { HealthCheck, ReplaceFs, ReplaceOptions, ReplaceResult } from "./replace.ts";
export type { FetchLike } from "./download.ts";

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
