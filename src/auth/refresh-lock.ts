// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// -----------------------------------------------------------------------------
// Moduł: refresh-lock (sektor auth Danaco Code).
// Odpowiedzialność: moduł zapewnia blokadę międzyprocesową chroniącą operację odświeżenia tokenu
//   OAuth; ponieważ token odświeżenia jest jednorazowy, blokada zapobiega równoczesnej wymianie
//   tego samego tokenu przez wiele procesów. Blokada jest realizowana jako katalog, co gwarantuje
//   niepodzielność także na systemach plików sieciowych.
// Zależności: interfejsy operacji na systemie plików oraz łączenia ścieżek ze standardowej
//   biblioteki środowiska uruchomieniowego.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { mkdir, rmdir, stat, utimes } from "node:fs/promises";
import { join } from "node:path";

/** Nazwa katalogu pełniącego rolę blokady odświeżenia tokenu OAuth. */
const LOCK_NAME = ".oauth_refresh.lock";

/**
 * Wynik próby zajęcia blokady. Wariant z polem `acquired` równym prawdzie udostępnia funkcję
 * `release` zwalniającą blokadę; wariant z polem `acquired` równym fałszowi podaje przyczynę
 * niepowodzenia: zajętość blokady albo błąd operacji na systemie plików.
 */
type LockOutcome = { acquired: true; release: () => Promise<void> } | { acquired: false; reason: "lock_busy" | "lock_error" };

/**
 * Opcje sterujące zachowaniem blokady odświeżenia. Pole `staleMs` wyznacza wiek, po którym
 * blokada jest uznawana za porzuconą; pole `updateMs` okres odnawiania znacznika czasu; pole
 * `attempts` liczbę ponowień; pole `pause` funkcję opóźnienia między ponowieniami; pole `now`
 * źródło bieżącego znacznika czasu.
 */
interface RefreshLockOptions {
  staleMs?: number;
  updateMs?: number;
  attempts?: number;
  pause?: (attempt: number) => Promise<void>;
  now?: () => number;
}

/**
 * Zajmuje blokadę odświeżenia tokenu we wskazanym katalogu.
 *
 * Blokadą jest katalog, którego utworzenie jest operacją niepodzielną także na sieciowych
 * systemach plików. Proces trzymający blokadę odnawia jej znacznik czasu w odstępie wyznaczonym
 * przez opcję `updateMs` (domyślnie pięć sekund); blokada starsza niż wartość `staleMs`
 * (domyślnie sześćdziesiąt sekund) jest uznawana za porzuconą i usuwana.
 *
 * @param directory Katalog, w którym tworzona jest blokada.
 * @param options Opcje sterujące progami czasu, liczbą ponowień i źródłem czasu.
 * @returns Wynik zajęcia blokady: wariant udany z funkcją zwalniającą albo wariant nieudany z
 *   przyczyną zajętości lub błędu.
 * @throws Funkcja nie zgłasza wyjątków; niepowodzenia operacji na systemie plików są zwracane jako
 *   wariant nieudany wyniku.
 */
async function acquireRefreshLock(directory: string, options: RefreshLockOptions = {}): Promise<LockOutcome> {
  const staleMs = options.staleMs ?? 60_000;
  const updateMs = options.updateMs ?? 5_000;
  const attempts = options.attempts ?? 5;
  const now = options.now ?? Date.now;
  const pause = options.pause ?? (() => new Promise<void>((resolve) => setTimeout(resolve, 1000 + Math.random() * 1000)));
  const path = join(directory, LOCK_NAME);
  try {
    await mkdir(directory, { recursive: true, mode: 0o700 });
  } catch {
    return { acquired: false, reason: "lock_error" };
  }
  for (let attempt = 0; attempt <= attempts; attempt += 1) {
    try {
      await mkdir(path, { mode: 0o700 });
      const timer = setInterval(() => {
        const moment = new Date(now());
        utimes(path, moment, moment).catch(() => undefined);
      }, updateMs);
      timer.unref?.();
      let released = false;
      return {
        acquired: true,
        release: async () => {
          if (released) return;
          released = true;
          clearInterval(timer);
          await rmdir(path).catch(() => undefined);
        },
      };
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") return { acquired: false, reason: "lock_error" };
    }
    const info = await stat(path).catch(() => undefined);
    if (info && now() - info.mtimeMs > staleMs) {
      await rmdir(path).catch(() => undefined);
      continue;
    }
    if (attempt < attempts) await pause(attempt);
  }
  return { acquired: false, reason: "lock_busy" };
}

export { LOCK_NAME, acquireRefreshLock };
export type { LockOutcome, RefreshLockOptions };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
