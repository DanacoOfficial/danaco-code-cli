// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: narzędzie Status programu sesji (sektor narzędzi natywnych Danaco Code).
// Odpowiedzialność: moduł definiuje narzędzie Status, które w jednym wywołaniu składa
//   i zwraca pulpit sesji: pozycje wymagające uwagi, zadania, zadania w tle wraz z ich
//   stanem, agentów, dziennik aktywności, zmiany plików możliwe do cofnięcia, budżet, katalog
//   wyników oraz ostrzeżenia. Narzędzie działa w trybie odczytu, honoruje skrót stanu podany
//   przez wywołującego oraz utrwala złożony obiekt pulpitu w pliku stanu w obszarze sesji.
// Zależności: rdzeń sektora narzędzi natywnych (defineTool, ToolError, typy kontekstu i wyniku),
//   ustawienia Operatora programu sesji oraz moduły składania i prezentacji pulpitu.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { ToolError, defineTool } from "../core/index.ts";
import type { ToolContext, ToolResult } from "../core/index.ts";
import { OUTPUT_PROPERTIES, shapeOutput, verbosityOf } from "./common.ts";
import { sessionSettings } from "./settings.ts";
import { SECTIONS, buildSnapshot, fingerprint, gatherSources } from "./status-build.ts";
import type { Section } from "./status-build.ts";
import { renderStatus } from "./status-render.ts";

/** Pola wejściowe narzędzia Status sterujące zakresem pulpitu oraz postacią wyniku. */
interface StatusInput extends Record<string, unknown> {
  sections?: string[];
  activity_lines?: number;
  unchanged_since?: string;
  verbosity?: string;
  format?: string;
  fields?: string[];
}

/** Treść opisu narzędzia Status udostępniana Code CLI: cel, instrukcje użycia i przykłady wywołań. */
const DESCRIPTION =
  "Zwraca pulpit sesji w jednym wywołaniu: pozycje wymagające uwagi, zadania, zadania w tle (work) i ich timery, agenci, dziennik aktywności, zmiany plików możliwe do cofnięcia, budżet, katalog wyników i ostrzeżenia.\n\n" +
  "# Instrukcje\n" +
  "- Pierwszy wiersz to etag stanu i liczba pozycji wymagających uwagi; wiersze „!” wymieniają najpilniejsze (agent czekający na decyzję, błąd zadania w tle, zadanie zablokowane).\n" +
  "- unchanged_since z etagiem poprzedniego wyniku zwraca samo potwierdzenie braku zmian, dopóki stan sesji się nie zmienił; własne wywołania pulpitu nie zmieniają etagu.\n" +
  "- sections zawęża pulpit, activity_lines ustawia liczbę ostatnich zdarzeń dziennika, verbosity=verbose dodaje wykazy pozycji i ścieżki bezwzględne (domyślnie ścieżka zaczyna się od nazwy zmiennej katalogu sesji).\n" +
  "- Pełny obiekt pulpitu zwraca format=json; ten sam obiekt jest zapisywany w pliku status.json katalogu sesji.\n\n" +
  "NIE należy używać do odczytu treści zadania (TaskGet) ani wyjścia zadania w tle (Work). Wynik zadania w tle jest doręczany samoczynnie, pulpitu nie odpytuje się w oczekiwaniu na zakończenie.\n\n" +
  'Przykłady: {}; {sections: ["work", "agents"]}; {unchanged_since: "3f9c7a2b10de"}.';

/** Sekcje w kolejności pulpitu; brak albo pusta lista oznacza wszystkie. */
function parseSections(value: readonly string[] | undefined): Section[] {
  if (value === undefined || value.length === 0) return [...SECTIONS];
  return SECTIONS.filter((name) => value.includes(name));
}

/**
 * Składa pulpit sesji na podstawie bieżącego stanu magazynów i zwraca go jako wynik narzędzia.
 *
 * Funkcja odczytuje ustawienia Operatora, ogranicza liczbę wierszy dziennika aktywności do limitu
 * Operatora, zbiera stan źródeł, wylicza odcisk stanu sesji, obsługuje warunkowe potwierdzenie
 * braku zmian, składa obiekt pulpitu dla wybranych sekcji i renderuje jego postać tekstową.
 *
 * @param input Parametry wywołania: wybór sekcji, liczba wierszy aktywności, warunek braku zmian
 *   oraz ustawienia postaci i szczegółowości wyniku.
 * @param context Kontekst wykonania narzędzia, udostępniający środowisko, magazyny i katalog sesji.
 * @returns Wynik narzędzia zawierający tekst pulpitu oraz obiekt danych pulpitu.
 * @throws ToolError o kodzie `disabled`, gdy Operator wyłączył narzędzie Status.
 * @sideEffect Zapisuje obiekt pulpitu do pliku stanu pulpitu w obszarze sesji.
 */
async function runStatus(input: StatusInput, context: ToolContext): Promise<ToolResult> {
  const settings = sessionSettings(context.env);
  if (!settings.STATUS_ENABLED) throw new ToolError("disabled", "Narzędzie Status jest wyłączone przez Operatora.");
  const requested = input.activity_lines ?? settings.ACTIVITY_LINES_DEFAULT;
  const lines = Math.min(requested, settings.ACTIVITY_LINES_MAX);
  const lowered = input.activity_lines !== undefined && lines < requested ? "\nactivity_lines: " + requested + " obniżono do limitu Operatora " + lines : "";
  const sources = await gatherSources(context);
  const etag = fingerprint(sources, settings.ETAG_LEN);
  if (input.unchanged_since !== undefined && input.unchanged_since === etag) return { text: "bez zmian etag=" + etag, data: { etag, unchanged: true } };
  const snapshot = await buildSnapshot(context, sources, { sections: parseSections(input.sections), activityLines: lines, settings, etag });
  const data = { ...(snapshot as unknown as Record<string, unknown>), activity_lines: lines };
  context.session.write("session/status.json", JSON.stringify(snapshot));
  return shapeOutput(input, renderStatus(snapshot, verbosityOf(input), context.session.dir) + lowered, data);
}

/**
 * Definicja narzędzia Status. Narzędzie składa pulpit sesji z wybranych sekcji, oblicza skrót
 * stanu i porównuje go z wartością unchanged_since, a wynik zwraca jako tekst albo obiekt danych;
 * złożony obiekt pulpitu jest utrwalany w pliku stanu w obszarze sesji. Działanie ogranicza się
 * do odczytu stanu sesji i jest idempotentne. Wywołanie zgłasza błąd, gdy Operator wyłączył
 * narzędzie konfiguracją systemową.
 */
const status = defineTool<StatusInput>({
  name: "Status",
  title: "Pulpit sesji",
  description: DESCRIPTION,
  sideEffects: "read",
  annotations: { readOnlyHint: true, idempotentHint: true },
  control: true,
  inputSchema: {
    type: "object",
    properties: {
      sections: {
        type: "array",
        items: { type: "string", enum: SECTIONS },
        maxItems: SECTIONS.length,
        description: "Sekcje pulpitu do zwrócenia: tasks, work, timers, agents, activity, changes, budget, results, warnings; najwyżej 9. Domyślnie wszystkie.",
      },
      activity_lines: { type: "integer", minimum: 0, maximum: 500, description: "Liczba ostatnich zdarzeń dziennika w sekcji activity; wartość ponad limit Operatora (domyślnie 50) jest obniżana do limitu z notą w wyniku. Domyślnie 3." },
      unchanged_since: { type: "string", minLength: 6, maxLength: 64, description: "Etag poprzedniego wyniku; zgodny daje potwierdzenie braku zmian bez treści. Domyślnie brak." },
      ...OUTPUT_PROPERTIES,
    },
    required: [],
    additionalProperties: false,
  },
  run: runStatus,
});

export { status };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
