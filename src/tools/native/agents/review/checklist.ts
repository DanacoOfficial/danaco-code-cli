// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: checklist (składowa przeglądu programu agents narzędzi natywnych Danaco Code).
// Odpowiedzialność: moduł definiuje punkty listy kontrolnej przeglądu, ich wagi i zakresy, wagi
//   oceny, schemat wyniku wymagany od recenzenta oraz składa samowystarczalne zadanie recenzenta
//   dla pojedynczego punktu listy kontrolnej.
// Zależności: typ schematu rdzenia narzędzi natywnych.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import type { JsonSchemaObject } from "../../core/index.ts";

/** Punkty listy kontrolnej przeglądu oceniane niezależnie przez recenzentów panelu. */
const ITEMS = ["correctness", "security", "coverage", "naming", "documentation"] as const;
/** Pojedynczy punkt listy kontrolnej przeglądu. */
type ChecklistItem = (typeof ITEMS)[number];

/** Wagi ustaleń przeglądu uszeregowane od najcięższej do informacyjnej. */
const SEVERITIES = ["critical", "high", "medium", "low", "info"] as const;
/** Pojedyncza waga ustalenia przeglądu. */
type Severity = (typeof SEVERITIES)[number];

/** Wagi punktów listy kontrolnej przeglądu używane przy wyznaczaniu oceny. */
const ITEM_WEIGHTS: Readonly<Record<ChecklistItem, number>> = { correctness: 3, security: 3, coverage: 2, naming: 1, documentation: 1 };
/** Polskie etykiety wag ustaleń przeglądu. */
const SEVERITY_LABELS: Readonly<Record<Severity, string>> = { critical: "krytyczna", high: "wysoka", medium: "średnia", low: "niska", info: "informacja" };

const ITEM_SCOPE: Readonly<Record<ChecklistItem, string>> = {
  correctness:
    "POPRAWNOŚĆ: błędy logiczne, warunki brzegowe, obsługa błędów, wyścigi, regresje zachowania, niezgodność z kontraktem wywołujących, martwe gałęzie, zmiany niepełne względem celu.",
  security:
    "BEZPIECZEŃSTWO: wstrzyknięcia poleceń i zapytań, przejścia po ścieżkach, sekrety w kodzie i dziennikach, brak walidacji wejścia, nadmierne uprawnienia, niebezpieczne wartości domyślne, wyciek danych w komunikatach.",
  coverage:
    "POKRYCIE: czy każda zmieniona ścieżka kodu ma test, czy testy sprawdzają zachowanie (a nie implementację), przypadki brzegowe i błędne bez testu, testy usunięte albo osłabione przez zmianę.",
  naming:
    "NAZEWNICTWO: nazwy opisujące funkcję, zgodność ze standardem nazw projektu, niespójność z istniejącym kodem, skróty i metafory, nazwy mylące co do skutku.",
  documentation:
    "DOKUMENTACJA: zgodność dokumentów, opisów parametrów i komentarzy ze zmienionym kodem, brak opisu nowego zachowania, nieaktualne przykłady, odwołania do usuniętych elementów.",
};

/** Schemat wyniku wymagany od każdego recenzenta panelu. */
const FINDINGS_SCHEMA: JsonSchemaObject = {
  type: "object",
  properties: {
    verdict: { type: "string", enum: ["pass", "concerns", "fail"], description: "Ocena zmiany w zakresie punktu listy kontrolnej." },
    summary: { type: "string", maxLength: 600, description: "Uzasadnienie oceny w jednym albo dwóch zdaniach." },
    findings: {
      type: "array",
      maxItems: 50,
      description: "Ustalenia; pusta tablica oznacza brak zastrzeżeń.",
      items: {
        type: "object",
        properties: {
          severity: { type: "string", enum: [...SEVERITIES], description: "Waga ustalenia." },
          file: { type: "string", description: "Ścieżka pliku względem katalogu repozytorium." },
          line: { type: "integer", minimum: 0, description: "Numer wiersza w pliku po zmianie; 0 gdy nie dotyczy." },
          title: { type: "string", minLength: 1, maxLength: 160, description: "Istota problemu w jednym zdaniu." },
          detail: { type: "string", maxLength: 2000, description: "Dowód: co i dlaczego jest błędne." },
          fix: { type: "string", maxLength: 600, description: "Konkretna naprawa." },
          confidence: { type: "number", minimum: 0, maximum: 1, description: "Pewność ustalenia od 0 do 1." },
        },
        required: ["severity", "title"],
        additionalProperties: false,
      },
    },
  },
  required: ["verdict", "findings"],
  additionalProperties: false,
};

/** Dane zadania recenzenta: punkt listy kontrolnej, katalog, ścieżka materiału i pozostałe dane. */
interface TaskInput {
  item: ChecklistItem;
  directory: string;
  materialPath: string;
  subject: string;
  files: readonly string[];
  focus: string;
  maskedSecrets: number;
}

const FILES_LISTED_MAX = 80;

/**
 * Składa samowystarczalne zadanie recenzenta obejmujące zakres jednego punktu listy kontrolnej,
 * wskazanie materiału, wykaz plików objętych zmianą, zakazy oraz wymaganą postać wyniku.
 *
 * @param input Dane wejściowe zadania recenzenta, w tym punkt listy kontrolnej i wykaz plików.
 * @returns Tekst zadania recenzenta gotowy do przekazania agentowi.
 */
function reviewerTask(input: TaskInput): string {
  const listed = input.files.slice(0, FILES_LISTED_MAX).map((file) => "- " + file);
  if (input.files.length > FILES_LISTED_MAX) listed.push("- … oraz " + String(input.files.length - FILES_LISTED_MAX) + " kolejnych (pełny wykaz w materiale)");
  const lines = [
    "Jesteś niezależnym recenzentem zmiany w repozytorium " + input.directory + ". Oceniasz wyłącznie jeden punkt listy kontrolnej i nie znasz ocen pozostałych recenzentów.",
    "Zakres oceny — " + ITEM_SCOPE[input.item],
    "Przedmiot przeglądu: " + input.subject + ".",
    "Materiał (różnica albo wykaz plików): " + input.materialPath + " — przeczytaj go w całości, a pliki źródłowe otwieraj dla kontekstu.",
    "Pliki objęte zmianą:",
    ...listed,
    "Zakazy: niczego nie zmieniaj, nie twórz plików, nie wykonuj rewizji ani poleceń zmieniających stan repozytorium. Praca wyłącznie do odczytu.",
    "Każde ustalenie musi wskazywać plik i wiersz oraz dowód z kodu; nie zgłaszaj przypuszczeń bez dowodu ani uwag spoza zakresu oceny.",
    "Wagi: critical (utrata danych, luka bezpieczeństwa, błąd blokujący), high (błąd zachowania), medium (ryzyko albo brak testu istotnej ścieżki), low (drobna usterka), info (uwaga bez skutku).",
    "Wynik zwróć narzędziem AgentHandback (polecenie submit) jako obiekt: verdict (pass, concerns, fail), summary, findings (severity, file, line, title, detail, fix, confidence).",
  ];
  if (input.maskedSecrets > 0) lines.push("Uwaga: w materiale zamaskowano " + String(input.maskedSecrets) + " wartości wyglądających na sekrety; sprawdź ich źródło w plikach.");
  if (input.focus !== "") lines.push("Dodatkowe wskazania zlecającego: " + input.focus);
  return lines.join("\n");
}

export { ITEMS, SEVERITIES, ITEM_WEIGHTS, SEVERITY_LABELS, FINDINGS_SCHEMA, reviewerTask };
export type { ChecklistItem, Severity, TaskInput };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
