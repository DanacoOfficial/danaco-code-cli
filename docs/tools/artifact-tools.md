<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- https://github.com/DanacoOfficial | support@danaco-group.pl -->
<!-- -->
<!-- Module:           docs/tools/artifact-tools.md -->
<!-- Responsibility:   Documents artifact-tools.md. -->
<!-- Dependencies:     none -->
<!-- Author:           Danaco Official -->
<!-- Version:          1.0.0 -->
<!-- License:          see the LICENSE file or https://www.danaco-group.pl -->

# Narzędzia artefaktów

Artefakt to publikowana treść (HTML, Markdown, SVG, JSON, CSV, tekst, Mermaid) z wersjami, bazą dokumentów, wątkami komentarzy i kontekstem widżetów. Magazyn leży w `<DANACO_DATA_HOME>/artifacts/<id>/`.

## Układ magazynu

| Plik | Zawartość |
|---|---|
| `artifact.json` | metadane: tytuł, opis, ikona, typ, wersja, przypięcie, obserwacja, kontrakt, możliwości |
| `content/v<N>.<typ>` | treść wersji N |
| `db/<kolekcja>/<doc_id>.json` | dokument bazy: `id`, `version`, `data`, `createdAt`, `updatedAt` |
| `comments.json` | liczniki i wątki komentarzy |
| `assets/` | zasoby dostępne z REPL |
| `widgets.json` (w katalogu głównym) | ostatni kontekst każdego widżetu |

Adres artefaktu to `artifact://<id>`; narzędzia przyjmują też sam identyfikator albo tytuł.

## Narzędzia

- `Artifact` — akcje `publish`, `list`, `read`, `list_types`, `watch`, `unwatch`, `status`, `read_db`, `write_db`, `pin`, `unpin`. `publish` przyjmuje `file_path` albo `data`; z `url` dodaje wersję, a `edits` (`old_str`/`new_str`, każdy dokładnie raz) zmienia treść. Artefakt o istniejącym tytule wymaga `url` albo `force=true`. Limit treści: 5 MiB.
- `ArtifactData` — `get`, `list`, `query`, `set`, `update`, `delete`, `batch`, `profiles`.
- `ArtifactComments` — `read` (od kursora), `reply`, `resolve`, `watch`. Powtórzona odpowiedź jest odrzucana, chyba że `acknowledge_duplicate=true`.
- `ArtifactCheck` — `verify`: brakujące wersje treści, niepoprawny JSON, niezrównoważone znaczniki HTML, uszkodzone dokumenty i puste wątki. Nie zmienia danych.
- `AppifactRepl` — jednorazowy kod JavaScript jako funkcja asynchroniczna z obiektem `claude`: `claude.use("db")`, `claude.use("files")`, `claude.use("assets")`, `claude.see()`. Kod działa w osobnym procesie `bun`; wywołania wracają do rodzica jako ramki NDJSON w stdout (`\u0001artifact {id, verb, args}`), odpowiedzi w stdin. Limit czasu 60 s (1–300), wynik do 30000 znaków.
- `ReadWidgetContext` — kontekst widżetu zapisany przez interfejs (`ArtifactStore.setWidgetContext`).

## Baza dokumentów

- Zapytanie `query`: `where` to koniunkcja warunków `[pole, operator, wartość]` (`==`, `!=`, `<`, `<=`, `>`, `>=`, `in`, `contains`, `exists`), `order_by {field, direction}`, `limit` (1–500, domyślnie 50), `cursor` (`o:<przesunięcie>`).
- `batch` przyjmuje do 100 zapisów i stosuje je atomowo: wszystkie sprawdzenia przed pierwszym zapisem.
- `version` w zapisie wymaga zgodnej wersji dokumentu; konflikt kończy się błędem `version_mismatch`.
- `update` scala pola (wartość `null` usuwa pole); dokument do 1 MiB.
- Poziomy `as_level`: `view` (tylko odczyt), `interact`, `admin` (domyślnie); kolekcje o nazwie zaczynającej się od `_` wymagają `admin`.

## Porty hosta

`ArtifactPorts.root()` wskazuje katalog magazynu; `published(meta, context)` informuje host o nowej wersji. Komentarze widzów dodaje host przez `ArtifactStore.addComment`; bez hosta magazyn działa lokalnie.

<!-- Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved. -->
<!-- Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl -->
<!-- Support: support@danaco-group.pl -->
