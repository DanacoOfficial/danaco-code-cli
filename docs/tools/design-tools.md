<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- https://github.com/DanacoOfficial | support@danaco-group.pl -->
<!-- -->
<!-- Module:           docs/tools/design-tools.md -->
<!-- Responsibility:   Documents design-tools.md. -->
<!-- Dependencies:     none -->
<!-- Author:           Danaco Official -->
<!-- Version:          1.0.0 -->
<!-- License:          see the LICENSE file or https://www.danaco-group.pl -->

# Narzędzia projektów graficznych: DesignSync i ClaudeDesign

`DesignSync` czyta i zapisuje projekty graficzne użytkownika w bramie danaco-code. `ClaudeDesign` (`operation`, `arguments`) wykonuje tę samą operację z parametrami w obiekcie `arguments`; oba narzędzia współdzielą plany zatwierdzone w sesji.

## Metody

| Metoda | Zgoda użytkownika | Parametry |
|---|---|---|
| `list_projects` | nie | — |
| `get_project` | nie | `projectId` |
| `list_files` | nie | `projectId`, `path` (prefiks) |
| `get_file` | nie | `projectId`, `path`, `localDir` (zapis na dysk; bez niego tekst do 200000 znaków) |
| `create_project` | tak | `name` |
| `finalize_plan` | tak (jedna zgoda na plan) | `projectId`, `localDir`, `writes[]`, `deletes[]` (wzorce glob) |
| `write_files` | tak, bez `planId` | `projectId`, `planId`, `files[]` |
| `delete_files` | tak, bez `planId` | `projectId`, `planId`, `paths[]` |
| `register_assets` | tak | `projectId`, `assets[]` (`name`, `path`, `subtitle`, `viewport {width, height}`, `group`) |
| `unregister_assets` | tak | `projectId`, `paths[]` |
| `report_validate` | nie | `projectId`, `counts` (`total`, `bad`, `thin`, `variantsIdentical`, `iterations`) |

## Plan

`finalize_plan` pyta użytkownika raz i zwraca `planId` (`plan-1`, `plan-2`, …) ważny do końca sesji. Plan wiąże projekt, katalog lokalny `localDir` oraz wzorce `writes` i `deletes`. `write_files` z `planId` nie pyta ponownie, ale odrzuca (`outside_plan`) ścieżki spoza wzorców `writes`, `localPath` poza `localDir` oraz `planId` innego projektu. `delete_files` z `planId` sprawdza wzorce `deletes`.

## Pliki

`files[]` przyjmuje `path` (względna, bez `..`, bez ukośnika początkowego) oraz `localPath` (względem `localDir` planu albo katalogu roboczego) albo `data` (tekst, a z `encoding: "base64"` bajty). Limit: 200 plików na wywołanie, 20 MiB na plik. Typ MIME wynika z rozszerzenia, jeśli `mimeType` nie jest podany.

## Ścieżki bramy (`/v1/design`)

- `GET /projects`, `POST /projects {name}`, `GET /projects/{id}`;
- `GET /projects/{id}/files?path=`, `GET /projects/{id}/files/content?path=` → `{data (base64), mime_type}`;
- `POST /projects/{id}/files {files: [{path, data, mime_type}]}`, `POST /projects/{id}/files/delete {paths}`;
- `POST /projects/{id}/assets {assets}`, `POST /projects/{id}/assets/unregister {paths}`;
- `POST /projects/{id}/validate-report {counts}`.

Błąd `unauthorized` zawiera polecenie logowania (`danaco-code login` albo `DANACO_CODE_CLI_ACCESS_KEY` w sesji bez terminala); narzędzie prosi o przekazanie go użytkownikowi. Brak punktu bramy daje błąd `unavailable`.

<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- Support: support@danaco-group.pl -->
