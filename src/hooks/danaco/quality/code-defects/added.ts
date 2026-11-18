// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł wyznaczania wierszy dodanych. Odpowiada za wskazanie, które wiersze nowej treści nie
// występowały w poprzedniej, żeby kontrola dotyczyła wyłącznie tego, co zapis dodaje, a plik
// z dawnymi wadami nie blokował każdej edycji.

// --- Wiersze dodane ---
/**
 * Zwraca numery wierszy (od jedynki) nowej treści, których nie ma w poprzedniej treści; wiersz
 * powtórzony tyle razy, ile razy był w poprzedniej treści, nie jest dodany. Brak poprzedniej
 * treści oznacza, że dodana jest cała treść, co wyraża wartość `null`.
 */
function addedLines(before: string | undefined, after: string): ReadonlySet<number> | null {
  if (before === undefined) return null;
  const remaining = new Map<string, number>();
  for (const row of before.split("\n")) remaining.set(row, (remaining.get(row) ?? 0) + 1);
  const added = new Set<number>();
  after.split("\n").forEach((row, index) => {
    const left = remaining.get(row) ?? 0;
    if (left > 0) remaining.set(row, left - 1);
    else added.add(index + 1);
  });
  return added;
}

export { addedLines };
