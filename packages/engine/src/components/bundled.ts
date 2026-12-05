// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/components/bundled.ts
// Responsibility:   udostępnia manifest komponentów zapisany w repozytorium. Skrypt budowy generuje plik manifest.json, a ten moduł importuje go jako dane, dzięki czemu manifest znajduje się w pliku wykonywalnym i nie wymaga odczytu z dysku.
// Dependencies:     components/manifest oraz plik manifest.json.
// Author:           Danaco Official
// Version:          1.1.0, 2026-12-05
// License:          see the LICENSE file or https://www.danaco-group.pl

import { parseComponentManifest } from "./manifest.ts";
import type { ComponentManifest } from "./manifest.ts";
import manifestData from "./manifest.json" with { type: "json" };

/**
 * Zwraca zweryfikowany manifest komponentów zapisany w repozytorium.
 *
 * @returns Manifest komponentów.
 * @throws ComponentManifestError Gdy zapisany manifest narusza format.
 */
function bundledComponentManifest(): ComponentManifest {
  return parseComponentManifest(manifestData);
}

export { bundledComponentManifest };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
