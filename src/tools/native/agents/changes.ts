// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: changes (program agents narzędzi natywnych Danaco Code).
// Odpowiedzialność: moduł utrzymuje rejestr odbiorców zmian wpisów agentów w obrębie
//   pojedynczego procesu, umożliwia rejestrację i wyrejestrowanie odbiorcy oraz rozsyła
//   powiadomienia o zmianie wpisu do odbiorców przypisanych do wskazanego obszaru sesji.
// Zależności: moduł nie korzysta z zależności zewnętrznych.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

/** Odbiorca zmiany wpisu agenta, który otrzymuje zmieniony wpis jako argument wywołania. */
type ChangeListener<T> = (record: T) => void;

/**
 * Mapa wiąże obszar programu w katalogu sesji ze zbiorem odbiorców zmian wpisów agentów tej sesji.
 * Kluczem jest ścieżka obszaru, dzięki czemu odbiorcy różnych sesji jednego procesu pozostają rozdzieleni.
 */
const listenersByArea = new Map<string, Set<ChangeListener<never>>>();

/**
 * Rejestruje odbiorcę zmian wpisów agentów dla wskazanego obszaru sesji.
 *
 * @param area Ścieżka obszaru programu w katalogu sesji, dla którego rejestrowany jest odbiorca.
 * @param listener Funkcja wywoływana z każdym zmienionym wpisem agenta należącym do obszaru.
 * @returns Funkcja wyrejestrowania, która usuwa odbiorcę i zwalnia pusty wpis mapy.
 */
function subscribeChanges<T>(area: string, listener: ChangeListener<T>): () => void {
  const present = listenersByArea.get(area) ?? new Set<ChangeListener<never>>();
  listenersByArea.set(area, present);
  present.add(listener as ChangeListener<never>);
  return () => {
    present.delete(listener as ChangeListener<never>);
    if (present.size === 0 && listenersByArea.get(area) === present) listenersByArea.delete(area);
  };
}

/**
 * Rozsyła powiadomienie o zmianie wpisu agenta do wszystkich odbiorców wskazanego obszaru.
 * Wyjątek zgłoszony przez odbiorcę jest pomijany, aby nie przerwać powiadamiania pozostałych odbiorców.
 *
 * @param area Ścieżka obszaru programu w katalogu sesji, którego dotyczy zmiana.
 * @param record Zmieniony wpis agenta przekazywany każdemu odbiorcy.
 * @returns Funkcja nie zwraca wartości; jej efektem jest wywołanie zarejestrowanych odbiorców.
 */
function publishChange<T>(area: string, record: T): void {
  const present = listenersByArea.get(area);
  if (present === undefined) return;
  for (const listener of [...present]) {
    try {
      (listener as ChangeListener<T>)(record);
    } catch {
      continue;
    }
  }
}

/**
 * Podaje liczbę odbiorców zmian zarejestrowanych dla wskazanego obszaru sesji.
 *
 * @param area Ścieżka obszaru programu w katalogu sesji.
 * @returns Liczba odbiorców przypisanych do obszaru; wartość zero, gdy nie zarejestrowano żadnego.
 */
function changeListeners(area: string): number {
  return listenersByArea.get(area)?.size ?? 0;
}

export { changeListeners, publishChange, subscribeChanges };
export type { ChangeListener };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
