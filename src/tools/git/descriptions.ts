// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł opisów narzędzi git. Odpowiada za teksty opisów dla modelu w układzie pierwowzoru
// (zdanie wiodące, „# Instrukcje”, zakazy „NIE należy używać”, „Przykład:”) oraz schematy pól
// wspólnych (repo, paths) i adnotacje MCP.

import type { JsonSchemaProperty, ToolAnnotations } from "../tool.ts";

// --- Pola wspólne i adnotacje ---
/** Pole `repo`: katalog w repozytorium git, domyślnie katalog roboczy sesji. */
const REPO_PROPERTY: JsonSchemaProperty = { type: "string", description: "Katalog w repozytorium git (także podkatalog). Domyślnie katalog roboczy sesji." };
/** Pole `paths`: ścieżki zawężające wynik, względne wobec repozytorium albo bezwzględne. */
const PATHS_PROPERTY: JsonSchemaProperty = { type: "array", items: { type: "string" }, description: "Ścieżki zawężające wynik (względem repozytorium albo bezwzględne). Domyślnie całe repozytorium." };
/** Adnotacje narzędzi odczytu. */
const READ_ONLY: ToolAnnotations = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false };
/** Adnotacje narzędzi zapisu. */
const WRITE: ToolAnnotations = { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false };

// --- Opisy narzędzi ---
/** Opis GitStatus. */
const STATUS_DESCRIPTION = `Zwraca stan repozytorium git: gałąź, śledzenie zdalne (przód i tył), zmiany indeksowane, nieindeksowane, pliki nieśledzone i konflikty.

# Instrukcje
- Wynik zawiera liczbę zmian i listy plików z rodzajem zmiany (modified, added, deleted, renamed…); untracked=no pomija pliki nieśledzone, untracked=all rozwija katalogi.
- Stan trafia też do widoku operatora ze stanem gałęzi i liczbą zmian.
- Treść zmian pokazuje GitDiff, historię GitLog.

NIE należy używać do odczytu zawartości plików; służy do tego Read. NIE należy używać do poleceń zapisu git; służą do tego GitCommit i GitBranch.

Przykład: repo „/danaco-nexus/danaco-projects/danaco-code”, untracked „normal”.`;

/** Opis GitDiff. */
const DIFF_DESCRIPTION = `Zwraca diff w postaci unified (albo zestawienie stat) zmian roboczych, indeksowanych lub między rewizjami.

# Instrukcje
- Bez pól dodatkowych: zmiany robocze względem indeksu. staged=true: indeks względem HEAD. base: rewizja wyjściowa (z target: różnica base→target, bez target: base względem stanu roboczego albo indeksu przy staged).
- Pliki nieśledzone nie wchodzą do diffu; wykazuje je GitStatus. Pliki chronione polityką ścieżek są pomijane (hidden_by_policy), a base i target muszą wskazywać rewizje, nie pliki (bez postaci rewizja:ścieżka).
- stat=true zwraca samo zestawienie liczby zmienionych wierszy; context ustawia liczbę wierszy kontekstu (domyślnie 3).
- Pełny diff jest zapisywany jako plik .diff dla podglądu operatora (diff_ref); długi wynik jest ucinany, a pełna treść trafia do pliku wskazanego w wyniku.

NIE należy używać do historii rewizji; służy do tego GitLog. NIE należy używać do zawartości pojedynczej rewizji; służy do tego GitShow.

Przykład: staged true, paths [„src/view/builders.ts”].`;

/** Opis GitLog. */
const LOG_DESCRIPTION = `Zwraca historię rewizji z filtrami: zakres, ścieżki, autor, daty i fragment komunikatu.

# Instrukcje
- Każda pozycja ma hash, skrót, autora, adres e-mail, datę ISO 8601, temat i odwołania (gałęzie, znaczniki).
- range przyjmuje rewizję lub zakres (np. main..feat/e3); max_count (domyślnie 30, najwyżej 500) i skip stronicują wynik; next_skip wskazuje kolejną stronę.
- since i until przyjmują daty w postaci przyjmowanej przez git (2026-11-01, „2 weeks ago”).

NIE należy używać do treści zmian; służą do tego GitShow i GitDiff.

Przykład: max_count 10, author „Danaco”, paths [„src/tools”].`;

/** Opis GitShow. */
const SHOW_DESCRIPTION = `Zwraca zawartość rewizji: metadane (hash, autor, data, temat, treść komunikatu) i diff zmian.

# Instrukcje
- rev domyślnie wskazuje HEAD i musi wskazywać rewizję (nie plik ani drzewo); paths zawęża diff do wybranych plików; stat=true pomija pełny diff i zwraca zestawienie. Pliki chronione polityką ścieżek są pomijane (hidden_by_policy).
- Pełny diff trafia do podglądu operatora jako plik .diff (diff_ref); długi wynik jest ucinany z odnośnikiem do pliku z pełną treścią.

NIE należy używać do wykazu wielu rewizji; służy do tego GitLog. NIE należy używać do zmian niezatwierdzonych; służy do tego GitDiff.

Przykład: rev „HEAD~1”, stat true.`;

/** Opis GitBranch. */
const BRANCH_DESCRIPTION = `Wykazuje, tworzy i przełącza gałęzie repozytorium git; nie usuwa gałęzi.

# Instrukcje
- action=list (domyślnie) zwraca gałęzie lokalne z gałęzią bieżącą, rewizją, śledzeniem zdalnym i tematem ostatniej rewizji.
- action=create tworzy gałąź name z rewizji start_point (domyślnie HEAD); switch=true przełącza na nią od razu.
- action=switch przełącza na istniejącą gałąź lokalną; zmiany robocze kolidujące z celem blokuje git.
- Nazwa gałęzi jest sprawdzana regułami git; usuwanie, push i wymuszenia nie są dostępne.

NIE należy używać do rewizji zmian; służy do tego GitCommit. NIE należy używać do stanu plików; służy do tego GitStatus.

Przykład: action „create”, name „feat/e3-poprawki”, switch true.`;

/** Opis GitCommit. */
const COMMIT_DESCRIPTION = `Tworzy rewizję z jawnej listy plików albo ze wszystkich zmian, z komunikatem zgodnym z Conventional Commits i stopką autorstwa Danaco Agent.

# Instrukcje
- Wymagane jest dokładnie jedno z pól: files (lista plików; rewizja obejmuje tylko je) albo all=true (wszystkie zmiany, także nieśledzone).
- message musi mieć nagłówek typ(zakres): opis (typy: feat, fix, docs, style, refactor, perf, test, build, ci, chore, revert); stopka „Co-Authored-By: Danaco Agent …” jest dopisywana, gdy jej brak.
- Polityka repozytoriów odmawia rewizji na gałęziach chronionych (main, master, release/*), plików z poświadczeniami (.env, *.pem, klucze prywatne) i ścieżek chronionych.
- Katalogi z files są rozwijane, a każdy plik rewizji przechodzi tę samą kontrolę; błąd przywraca indeks. Rewizja jest odrzucana przy odłączonym HEAD, w trakcie rebase, cherry-pick i revert oraz przy niescalonych konfliktach.
- Haki repozytorium są wykonywane (bez --no-verify); przekroczenie limitu czasu kończy cały proces z hakami. Push, force i przepisywanie historii nie są dostępne.
- Zmiany rewizji trafiają do podglądu operatora jako diff (diff_ref).

NIE należy używać do wysyłania zmian do repozytorium zdalnego; push wykonuje wyłącznie operator. NIE należy używać do tworzenia gałęzi; służy do tego GitBranch.

Przykład: message „fix(tools): popraw obliczanie terminu”, files [„src/tools/git/repo.ts”].`;

export { REPO_PROPERTY, PATHS_PROPERTY, READ_ONLY, WRITE, STATUS_DESCRIPTION, DIFF_DESCRIPTION, LOG_DESCRIPTION, SHOW_DESCRIPTION, BRANCH_DESCRIPTION, COMMIT_DESCRIPTION };
