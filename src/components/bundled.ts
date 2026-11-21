// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł: components/bundled.
// Odpowiedzialność: udostępnia manifest komponentów zapisany w repozytorium. Skrypt budowy generuje
//   plik manifest.json, a ten moduł importuje go jako dane, dzięki czemu manifest znajduje się w pliku
//   wykonywalnym i nie wymaga odczytu z dysku.
// Zależności: components/manifest oraz plik manifest.json.
// Autor: Danaco Official — Danaco Agent.
// Licencja: licencja własnościowa Danaco.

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

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Licencja własnościowa Danaco; użycie wyłącznie na warunkach licencji produktu Danaco Code.
// Wsparcie: support@danaco-group.pl
// Koniec pliku.
