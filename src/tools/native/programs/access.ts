// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// -----------------------------------------------------------------------------
// Moduł: access (grupa programów katalogu Danaco Code).
// Odpowiedzialność: moduł przygotowuje dostęp do indeksu katalogu programów dla pojedynczego
//   wywołania narzędzia. W trybie zdalnym odpowiada za odświeżenie kopii katalogu w obszarze
//   sesji z zachowaniem odstępów synchronizacji oraz pamięci o nieudanych próbach, a także za
//   dołączenie ostrzeżenia o nieudanym odświeżeniu do tekstu wyniku.
// Zależności: typ kontekstu narzędzia, otwarcie indeksu katalogu, odczyt ustawień grupy programów
//   oraz standardowe funkcje systemu plików.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { mkdirSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { ToolContext } from "../core/index.ts";
import { openCatalog } from "./catalog.ts";
import type { Catalog } from "./catalog.ts";
import { readProgramsSettings } from "./settings.ts";
import type { ProgramsSettings } from "./settings.ts";

/**
 * Wspólny zestaw argumentów klienta połączenia zdalnego stosowany przy synchronizacji katalogu
 * oraz wykonaniu zadań na serwerze programów. Wymusza tryb nieinteraktywny, limit czasu
 * nawiązania połączenia oraz okresowe potwierdzanie aktywności połączenia.
 */
const SSH = ["ssh", "-o", "BatchMode=yes", "-o", "ConnectTimeout=15", "-o", "ServerAliveInterval=30"];
const SYNC_TIMEOUT_MS = 300_000;
const SYNC_MARK = ".synced";

/**
 * Dostęp do indeksu katalogu programów przygotowany dla jednego wywołania narzędzia. Pole
 * `settings` niesie obowiązujące ustawienia grupy, pole `catalog` aktualny indeks katalogu,
 * a pole `warning` opis ostrzeżenia synchronizacji.
 */
interface CatalogAccess {
  settings: ProgramsSettings;
  catalog: Catalog;
  /** Ostrzeżenie o nieudanym odświeżeniu kopii katalogu w trybie zdalnym; puste, gdy kopia jest aktualna. */
  warning: string;
}

interface SyncFailure {
  at: number;
  warning: string;
}

const FAILURES = new Map<string, SyncFailure>();

function syncDue(settings: ProgramsSettings, now: number): boolean {
  const failure = FAILURES.get(settings.catalog);
  if (failure !== undefined && now - failure.at < settings.syncRetryMs) return false;
  try {
    return now - Math.floor(statSync(join(settings.catalog, SYNC_MARK)).mtimeMs) >= settings.syncIntervalMs;
  } catch {
    return true;
  }
}

/**
 * Odświeża kopię indeksu katalogu w obszarze sesji w trybie zdalnym. Synchronizacja odbywa się
 * nie częściej niż wynika to z odstępu synchronizacji oraz odstępu ponawiania po niepowodzeniu,
 * dzięki czemu nie wstrzymuje dalszej pracy. Po niepowodzeniu zapamiętuje ostrzeżenie, a po
 * powodzeniu je usuwa i odnotowuje znacznik aktualności.
 *
 * @param context Kontekst narzędzia udostępniający zegar, zdarzenia oraz wykonanie poleceń.
 * @param settings Obowiązujące ustawienia grupy programów.
 * @returns Opis ostrzeżenia o nieudanym odświeżeniu albo pusty napis, gdy kopia jest aktualna.
 * @sideeffect W trybie zdalnym zakłada katalog kopii, wykonuje synchronizację i aktualizuje
 *   znacznik aktualności oraz pamięć nieudanych prób.
 */
async function syncCatalog(context: ToolContext, settings: ProgramsSettings): Promise<string> {
  if (!settings.remote) return "";
  if (!syncDue(settings, context.clock.now())) return FAILURES.get(settings.catalog)?.warning ?? "";
  const includes = ["/registry/***", "/vms.json", "/categories.json", "/aliases.json", "/skills/", "/skills/*/", "/skills/*/SKILL.md", "/skills/*/references/***"];
  mkdirSync(settings.catalog, { recursive: true });
  context.emit("odświeżanie katalogu z " + settings.nexus);
  const outcome = await context.spawn({
    argv: ["rsync", "-a", "--delete", "-e", SSH.join(" "), ...includes.map((item) => "--include=" + item), "--exclude=*", settings.nexus + ":" + settings.nexusCatalog + "/", settings.catalog + "/"],
    timeoutMs: SYNC_TIMEOUT_MS,
  });
  if (outcome.exitCode !== 0) {
    const reason = outcome.stderr.trim().slice(-300) || "kod wyjścia " + String(outcome.exitCode);
    const warning = "(uwaga: nie udało się odświeżyć katalogu z " + settings.nexus + ": " + reason + ")";
    FAILURES.set(settings.catalog, { at: context.clock.now(), warning });
    return warning;
  }
  FAILURES.delete(settings.catalog);
  writeFileSync(join(settings.catalog, SYNC_MARK), "");
  return "";
}

/**
 * Przygotowuje dostęp do katalogu programów dla jednego wywołania narzędzia: odczytuje ustawienia,
 * w trybie zdalnym odświeża kopię katalogu, a następnie otwiera aktualny indeks katalogu.
 *
 * @param context Kontekst narzędzia udostępniający środowisko, obszar sesji oraz wykonanie
 *   poleceń.
 * @returns Zestaw złożony z ustawień, aktualnego indeksu katalogu oraz ostrzeżenia synchronizacji.
 * @sideeffect W trybie zdalnym może odświeżyć kopię katalogu w obszarze sesji.
 */
async function openAccess(context: ToolContext): Promise<CatalogAccess> {
  const settings = readProgramsSettings(context.env, context.session.area("programs"));
  const warning = await syncCatalog(context, settings);
  return { settings, catalog: openCatalog(settings), warning };
}

/**
 * Poprzedza tekst wyniku ostrzeżeniem synchronizacji, gdy ostrzeżenie wystąpiło. Gdy ostrzeżenie
 * jest puste, tekst pozostaje bez zmian.
 *
 * @param access Dostęp do katalogu zawierający ewentualne ostrzeżenie synchronizacji.
 * @param text Tekst wyniku narzędzia.
 * @returns Tekst wyniku poprzedzony ostrzeżeniem albo tekst niezmieniony, gdy ostrzeżenia brak.
 */
function withWarning(access: CatalogAccess, text: string): string {
  return access.warning === "" ? text : access.warning + "\n" + text;
}

export { SSH, openAccess, withWarning };
export type { CatalogAccess };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
