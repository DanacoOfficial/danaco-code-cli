// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł: egzekwowanie stylu odpowiedzi w rozmowie z modelem.
// Odpowiedzialność: moduł składa część stałą konfiguracji systemowej ze stylem odpowiedzi, czyli dodaje
// do instrukcji bazowej wydzieloną sekcję stylu z zasadą pierwszeństwa, oraz buduje przypomnienia o
// stylu dołączane do rozmowy. Przypomnienie jest należne na początku każdej tury, po kompakcji kontekstu
// oraz po zmianie stylu; po zmianie model otrzymuje wiadomość odwołującą wytyczne poprzedniego stylu.
// Przypomnienie dla stylu domyślnego nie jest wysyłane, chyba że odwołuje styl poprzedni.
// Zależności: moduł korzysta z funkcji shouldKeepCodingInstructions modułu select, z nazwy stylu
// domyślnego oraz z typu OutputStyle modułu styles.

import { shouldKeepCodingInstructions } from "./select.ts";
import { DEFAULT_STYLE_NAME } from "./styles.ts";
import type { OutputStyle } from "./styles.ts";

/** Największa liczba znaków nazwy stylu powtarzana w przypomnieniu; dłuższa nazwa jest skracana. */
const NAME_LIMIT = 80;

/** Stała zawiera zasadę otwierającą sekcję stylu w konfiguracji systemowej, czyli zakres obowiązywania i pierwszeństwo. */
const STYLE_PRECEDENCE =
  "Niniejsza sekcja określa obowiązujący styl odpowiedzi. Stosuj go w każdej odpowiedzi w tej sesji, także po kompakcji kontekstu, aż do jego zmiany. " +
  "Styl kształtuje formę, szczegółowość i sposób pracy w rozmowie; nie znosi zasad bezpieczeństwa, uprawnień ani wymagań poprawności technicznej. " +
  "W razie sprzeczności z ogólnymi wytycznymi o formie odpowiedzi pierwszeństwo ma styl, a w razie sprzeczności z wyraźnym poleceniem użytkownika dotyczącym formy bieżącej odpowiedzi pierwszeństwo ma polecenie użytkownika.";

/** Stała zawiera przypomnienie stosowane, gdy styl nie definiuje własnego, jak styl własny z pliku. */
const GENERIC_REMINDER = "Stosuj wytyczne tego stylu zawarte w sekcji konfiguracji systemowej o tej samej nazwie.";

/**
 * Funkcja przygotowuje nazwę stylu do wstawienia w tekst przypomnienia: usuwa znaki sterujące, w tym
 * znaki nowego wiersza, które pozwoliłyby nazwie pochodzącej z pliku rozbić strukturę przypomnienia,
 * oraz skraca nazwę do ustalonego limitu.
 *
 * @param name Nazwa stylu.
 * @returns Nazwa bezpieczna do wstawienia w jednowierszowy tekst.
 */
function displayName(name: string): string {
  const cleaned = name.replace(/\p{Cc}+/gu, " ").trim();
  return cleaned.length > NAME_LIMIT ? cleaned.slice(0, NAME_LIMIT - 1) + "…" : cleaned;
}

/** Funkcja owija treść przypomnienia w znaczniki rozpoznawane przez model jako wiadomość systemowa. */
function wrapReminder(text: string): string {
  return "<system-reminder>\n" + text + "\n</system-reminder>";
}

/**
 * Składa część stałą konfiguracji systemowej ze stylem odpowiedzi. Styl domyślny zostawia instrukcję
 * bazową bez zmian. Styl jawny dodaje wydzieloną sekcję z nagłówkiem, zasadą pierwszeństwa i treścią
 * instrukcji stylu; instrukcja bazowa pozostaje przed sekcją tylko wtedy, gdy styl zachowuje instrukcje
 * kodu, a w przeciwnym razie sekcja stylu zastępuje ją w całości.
 *
 * @param base Instrukcja bazowa Code CLI, czyli instrukcje kodu.
 * @param style Aktywny styl odpowiedzi albo wartość null oznaczająca styl domyślny.
 * @returns Część stała konfiguracji systemowej.
 */
function composeStyledSystem(base: string, style: OutputStyle | null): string {
  if (style === null) return base;
  const section = `# Styl odpowiedzi: ${displayName(style.name)}\n\n${STYLE_PRECEDENCE}\n\n${style.prompt}`;
  const coding = shouldKeepCodingInstructions(style) ? base : "";
  return [coding, section].filter((part) => part.trim() !== "").join("\n\n");
}

/**
 * Buduje treść przypomnienia o stylu dla jednej tury. Opis zmiany stylu poprzedza przypomnienie, gdy
 * styl różni się od tego, o którym model został poinformowany ostatnio.
 *
 * @param style Aktywny styl odpowiedzi; styl domyślny jest przypomnieniem wyłącznie odwołującym poprzedni.
 * @param previous Nazwa stylu, o którym model został poinformowany ostatnio.
 * @param waiting Wartość prawdziwa, gdy w turze pozostało wyłącznie oczekiwanie na zadania w tle.
 * @returns Treść przypomnienia albo undefined, gdy żadne przypomnienie nie jest należne.
 */
function reminderText(style: OutputStyle | null, previous: string, waiting: boolean): string | undefined {
  if (style === null) {
    if (previous === DEFAULT_STYLE_NAME) return undefined;
    return wrapReminder(`Styl odpowiedzi „${displayName(previous)}” został wyłączony. Obowiązuje styl domyślny, a wcześniejsze wytyczne stylu „${displayName(previous)}” przestają obowiązywać.`);
  }
  const name = displayName(style.name);
  const change =
    previous === style.name
      ? ""
      : previous === DEFAULT_STYLE_NAME
        ? `Włączono styl odpowiedzi „${name}”. `
        : `Zmieniono styl odpowiedzi z „${displayName(previous)}” na „${name}”; wcześniejsze wytyczne stylu „${displayName(previous)}” przestają obowiązywać. `;
  const reminder = (waiting ? style.waitingTurnReminder : undefined) ?? style.turnReminder ?? GENERIC_REMINDER;
  return wrapReminder(`${change}Obowiązuje styl odpowiedzi „${name}”. ${reminder}`);
}

/**
 * Klasa prowadzi stan przypomnień o stylu odpowiedzi w jednej sesji. Zapamiętuje nazwę stylu, o którym
 * model został poinformowany ostatnio, oraz informację, czy przypomnienie jest należne. Przypomnienie
 * staje się należne po wywołaniu metody markDue i jest wydawane jednokrotnie przez metodę take.
 */
class StyleReminders {
  #announced: string;
  #due = false;

  /**
   * Tworzy stan przypomnień.
   *
   * @param announced Nazwa stylu, o którym model został poinformowany przed utworzeniem stanu; dla nowej rozmowy jest to styl wybrany na starcie, a dla wznowionej styl zapisany w poprzednim przebiegu.
   */
  constructor(announced: string = DEFAULT_STYLE_NAME) {
    this.#announced = announced;
  }

  /** Metoda oznacza, że przy najbliższej okazji należy wydać przypomnienie o stylu. */
  markDue(): void {
    this.#due = true;
  }

  /**
   * Wydaje przypomnienie, jeżeli jest należne, i zapamiętuje styl, o którym model został poinformowany.
   * Gdy przypomnienia są wyłączone konfiguracją, metoda nie wydaje tekstu i nie zmienia zapamiętanego stylu.
   *
   * @param style Aktywny styl odpowiedzi albo wartość null oznaczająca styl domyślny.
   * @param enabled Wartość fałszywa, gdy przypomnienia wyłączono konfiguracją.
   * @param waiting Wartość prawdziwa, gdy w turze pozostało wyłącznie oczekiwanie na zadania w tle.
   * @returns Lista tekstów do dołączenia do rozmowy, pusta, gdy przypomnienie nie jest należne.
   */
  take(style: OutputStyle | null, enabled: boolean, waiting: boolean): string[] {
    if (!this.#due) return [];
    this.#due = false;
    if (!enabled) return [];
    const text = reminderText(style, this.#announced, waiting);
    this.#announced = style === null ? DEFAULT_STYLE_NAME : style.name;
    return text === undefined ? [] : [text];
  }
}

export { composeStyledSystem, reminderText, StyleReminders };

// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe produktu Danaco Code udostępniane na warunkach licencji własnościowej;
// redystrybucja oraz modyfikacja bez pisemnej zgody podmiotu uprawnionego są zabronione.
// Wsparcie: support@danaco-group.pl.
// Koniec pliku.
