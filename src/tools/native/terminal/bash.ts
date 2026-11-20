// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// -----------------------------------------------------------------------------
// Moduł: bash (program Danaco Terminal w sektorze narzędzi natywnych Danaco Code).
// Odpowiedzialność: moduł definiuje narzędzie Bash, które wykonuje polecenie powłoki bash
//   w tle w ramach trwałej sesji terminala i doręcza wynik po zakończeniu polecenia.
// Zależności: funkcja defineTool z modułu wspólnego narzędzi natywnych, funkcja executeCommand
//   z modułu execute oraz definicja parametrów wspólnych z modułu request.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { defineTool } from "../core/index.ts";
import { executeCommand } from "./execute.ts";
import { commonProperties } from "./request.ts";
import type { Input } from "./request.ts";

const DESCRIPTION = [
  "Wykonuje polecenie bash w tle; wynik (wiersz stanu, istotna część wyjścia) zostaje doręczony samoczynnie po zakończeniu.",
  "Sesja terminala trwa między wywołaniami: katalog roboczy, zmienne, funkcje, aliasy, opcje i aktywowane środowiska przechodzą do kolejnych poleceń; session_name daje niezależną sesję, restart czyści stan.",
  "Polecenia jednej sesji wykonują się po kolei; polecenie dłuższe niż próg Operatora nie wstrzymuje następnych, a jego zmiany stanu nie wracają wtedy do sesji.",
  "Wiersz stanu: OK, EXIT n, SIG, TIMEOUT albo STOP, czas, liczba wierszy, liczniki i trafienia summary_regex. Przy błędzie treścią są wiersze błędów z otoczeniem; pełne wyjście leży w pliku sesji wskazanym w wyniku.",
  "Odrzucane są polecenia czekające (sleep, wait, watch, tail -f, read -t, pętle odpytujące), interaktywne (edytory, less, top, ssh bez polecenia, git rebase -i) oraz masowa edycja i usuwanie (sed -i, perl -pi, find -delete, rm); służą do tego Edit, Write i Delete. Nadpisanie istniejącego pliku wstrzymuje alarm do potwierdzenia w intended. Polecenie wymieniające ścieżkę chronioną (sekrety, klucze, pliki .env) kończy się błędem protected_path.",
  "notify=error albo none wycisza zdarzenie końcowe; wynik zostaje w pliku sesji i w wykazie Work.",
  "Do czytania i szukania w plikach służą Read, SearchFile i SearchContent. Poświadczeń nie wpisuje się w poleceniu ani w env.",
].join("\n");

/**
 * Definicja narzędzia Bash programu Danaco Terminal. Narzędzie wykonuje polecenie powłoki bash
 * w tle w ramach trwałej sesji terminala, zachowuje stan sesji między wywołaniami i doręcza
 * wynik po zakończeniu polecenia.
 */
const bash = defineTool<Input>({
  name: "Bash",
  title: "Bash",
  description: DESCRIPTION,
  sideEffects: "exec",
  annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true },
  limitParameter: "max_output_chars",
  inputSchema: { type: "object", properties: commonProperties("bash"), required: ["command"], additionalProperties: false },
  run: (input, context) => executeCommand("bash", input, context),
});

export { bash };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
