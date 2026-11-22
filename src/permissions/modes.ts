// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: modes (sektor uprawnień Danaco Code).
// Odpowiedzialność: moduł definiuje zbiór trybów uprawnień, ich aliasy zapisu, ranking zawężania
//   względem trybu nadrzędnego, ocenę dostępności trybu wobec ograniczeń polityki oraz skutek
//   żądania, które w danym trybie wymagałoby pytania Operatora.
// Zależności: moduł nie korzysta z innych modułów.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

/**
 * Zbiór trybów uprawnień sterujących rozstrzyganiem żądań narzędzi. Tryb „bubble” jest trybem
 * wewnętrznym stosowanym do zadań podagentów i nie jest przyjmowany z danych zewnętrznych.
 */
type PermissionMode = "default" | "plan" | "acceptEdits" | "dontAsk" | "auto" | "bypassPermissions" | "bubble";

/** Podzbiór trybów uprawnień dopuszczalnych w danych zewnętrznych, z pominięciem trybu wewnętrznego „bubble”. */
type ExternalPermissionMode = Exclude<PermissionMode, "bubble">;

/** Uporządkowana lista trybów uprawnień dopuszczalnych w danych zewnętrznych. */
const EXTERNAL_PERMISSION_MODES: readonly ExternalPermissionMode[] = [
  "default",
  "plan",
  "acceptEdits",
  "dontAsk",
  "auto",
  "bypassPermissions",
];

/** Pełna lista trybów uprawnień obejmująca tryby zewnętrzne oraz tryb wewnętrzny „bubble”. */
const PERMISSION_MODES: readonly PermissionMode[] = [...EXTERNAL_PERMISSION_MODES, "bubble"];

const MODE_ALIASES: Readonly<Record<string, ExternalPermissionMode>> = { manual: "default" };

/**
 * Mapa rang trybów uprawnień wyznaczająca kolejność zawężania. Tryb zadeklarowany zastępuje tryb
 * nadrzędny wyłącznie wtedy, gdy jego ranga nie jest wyższa od rangi trybu nadrzędnego.
 */
const MODE_RANK: Readonly<Record<PermissionMode, number>> = {
  plan: 0,
  bubble: 1,
  default: 1,
  dontAsk: 1,
  acceptEdits: 2,
  auto: 3,
  bypassPermissions: 4,
};

/**
 * Zestaw ograniczeń polityki wpływających na dostępność trybów uprawnień. Pola wskazują kolejno:
 * wyłączenie trybu obejścia, jego dostępność dla sesji, wykonanie zdalne, wyłączenie trybu
 * automatycznego oraz dostępność klasyfikatora bezpieczeństwa.
 */
interface ModeConstraints {
  bypassDisabled: boolean;
  bypassAvailable: boolean;
  forRemoteExecution: boolean;
  autoDisabled: boolean;
  classifierEnabled: boolean;
}

/**
 * Wynik oceny dostępności trybu uprawnień. Wariant dostępny nie niesie dodatkowych danych, a wariant
 * niedostępny niesie tekstowe uzasadnienie niedostępności.
 */
type ModeAvailability = { available: true } | { available: false; reason: string };

/**
 * Skutek żądania, które w danym trybie wymagałoby pytania. Wartości oznaczają kolejno: zapytanie,
 * odmowę, zezwolenie, skierowanie do klasyfikatora oraz przekazanie do rozstrzygnięcia nadrzędnego.
 */
type AskResolution = "ask" | "deny" | "allow" | "classify" | "forward";

/**
 * Sprawdza, czy podany łańcuch jest nazwą trybu uprawnień.
 *
 * @param value Łańcuch poddawany sprawdzeniu.
 * @returns Wartość logiczna „prawda”, gdy łańcuch jest nazwą trybu uprawnień.
 */
function isPermissionMode(value: string): value is PermissionMode {
  return (PERMISSION_MODES as readonly string[]).includes(value);
}

/**
 * Sprawdza, czy podany łańcuch jest nazwą trybu uprawnień dopuszczalnego w danych zewnętrznych.
 *
 * @param value Łańcuch poddawany sprawdzeniu.
 * @returns Wartość logiczna „prawda”, gdy łańcuch jest nazwą trybu zewnętrznego.
 */
function isExternalPermissionMode(value: string): value is ExternalPermissionMode {
  return (EXTERNAL_PERMISSION_MODES as readonly string[]).includes(value);
}

/**
 * Rozwija alias nazwy trybu do nazwy docelowej; łańcuch bez aliasu jest zwracany bez zmiany.
 *
 * @param value Nazwa trybu albo jej alias.
 * @returns Docelowa nazwa trybu albo niezmieniony łańcuch wejściowy.
 */
function resolveModeAlias(value: string): string {
  return Object.hasOwn(MODE_ALIASES, value) ? (MODE_ALIASES[value] ?? value) : value;
}

/**
 * Przekształca łańcuch w tryb uprawnień dopuszczalny w danych zewnętrznych, uwzględniając aliasy i
 * usuwając otaczające znaki odstępu.
 *
 * @param value Łańcuch opisujący tryb uprawnień.
 * @returns Rozpoznany tryb zewnętrzny albo wartość undefined, gdy łańcuch nie opisuje takiego trybu.
 */
function parseExternalMode(value: string): ExternalPermissionMode | undefined {
  const resolved = resolveModeAlias(value.trim());
  return isExternalPermissionMode(resolved) ? resolved : undefined;
}

/**
 * Przekształca łańcuch w tryb uprawnień, stosując tryb zastępczy, gdy łańcuch nie opisuje trybu
 * zewnętrznego. Tryb wewnętrzny nie jest przyjmowany z danych zewnętrznych.
 *
 * @param value Łańcuch opisujący tryb uprawnień.
 * @param fallback Tryb zwracany, gdy łańcuch nie opisuje trybu zewnętrznego.
 * @returns Rozpoznany tryb zewnętrzny albo tryb zastępczy.
 */
function toPermissionMode(value: string, fallback: PermissionMode = "default"): PermissionMode {
  return parseExternalMode(value) ?? fallback;
}

/**
 * Zwraca rangę zawężania przypisaną trybowi uprawnień.
 *
 * @param mode Tryb uprawnień, którego ranga jest odczytywana.
 * @returns Liczbowa ranga trybu.
 */
function modeRank(mode: PermissionMode): number {
  return MODE_RANK[mode];
}

/**
 * Zwraca tryb zadeklarowany wyłącznie wtedy, gdy nie poszerza on uprawnień trybu nadrzędnego; w
 * przeciwnym razie zwraca wartość undefined. W trybie nadrzędnym „dontAsk” każdy inny tryb
 * prowadziłby do pytania zamiast odmowy, dlatego nie jest dopuszczany.
 *
 * @param declared Tryb zadeklarowany przez zadanie albo wartość undefined.
 * @param parent Tryb nadrzędny wyznaczający górną granicę uprawnień.
 * @returns Dopuszczony tryb zadeklarowany albo wartość undefined.
 */
function narrowMode(declared: PermissionMode | undefined, parent: PermissionMode): PermissionMode | undefined {
  if (declared === undefined) return undefined;
  if (parent === "auto" && declared === "acceptEdits") return undefined;
  if (parent === "dontAsk" && declared !== "dontAsk") return undefined;
  return MODE_RANK[declared] <= MODE_RANK[parent] ? declared : undefined;
}

function unavailable(reason: string): ModeAvailability {
  return { available: false, reason };
}

/**
 * Ocenia dostępność trybu uprawnień wobec ograniczeń polityki. Tryb obejścia wymaga włączenia i
 * dostępności oraz wykonania lokalnego, a tryb automatyczny wymaga włączenia i dostępnego
 * klasyfikatora bezpieczeństwa.
 *
 * @param mode Oceniany tryb uprawnień.
 * @param constraints Zestaw ograniczeń polityki.
 * @returns Wynik oceny wskazujący dostępność trybu albo uzasadnienie niedostępności.
 */
function modeAvailability(mode: PermissionMode, constraints: ModeConstraints): ModeAvailability {
  if (mode === "bypassPermissions") {
    if (constraints.bypassDisabled) return unavailable("bypassPermissions is disabled by the disableBypassPermissionsMode setting");
    if (!constraints.bypassAvailable) return unavailable("bypassPermissions is not enabled for this session");
    if (constraints.forRemoteExecution) return unavailable("bypassPermissions is not available for remote execution");
  }
  if (mode === "auto") {
    if (constraints.autoDisabled) return unavailable("auto mode is disabled by the disableAutoMode setting");
    if (!constraints.classifierEnabled) return unavailable("auto mode needs the safety classifier, which is not enabled");
  }
  return { available: true };
}

/**
 * Zwraca tryb przeznaczony do zastosowania, zastępując tryb niedostępny trybem „default”.
 *
 * @param mode Żądany tryb uprawnień.
 * @param constraints Zestaw ograniczeń polityki.
 * @returns Żądany tryb, gdy jest dostępny, albo tryb „default”.
 */
function effectiveMode(mode: PermissionMode, constraints: ModeConstraints): PermissionMode {
  return modeAvailability(mode, constraints).available ? mode : "default";
}

/**
 * Ustala, czy tryb obejścia uprawnień jest w danym kontekście aktywny.
 *
 * @param mode Bieżący tryb uprawnień.
 * @param isBypassAvailable Wartość wskazująca, czy tryb obejścia jest dostępny dla sesji.
 * @param forRemoteExecution Wartość wskazująca, czy żądanie dotyczy wykonania zdalnego.
 * @returns Wartość logiczna „prawda”, gdy tryb obejścia jest aktywny.
 */
function bypassActive(mode: PermissionMode, isBypassAvailable: boolean, forRemoteExecution: boolean): boolean {
  return mode === "bypassPermissions" && isBypassAvailable && !forRemoteExecution;
}

/**
 * Sprawdza, czy podany tryb jest trybem planowania.
 *
 * @param mode Sprawdzany tryb uprawnień.
 * @returns Wartość logiczna „prawda”, gdy tryb jest trybem planowania.
 */
function isPlanMode(mode: PermissionMode): boolean {
  return mode === "plan";
}

/**
 * Sprawdza, czy podany tryb jest trybem automatycznym.
 *
 * @param mode Sprawdzany tryb uprawnień.
 * @returns Wartość logiczna „prawda”, gdy tryb jest trybem automatycznym.
 */
function isAutoMode(mode: PermissionMode): boolean {
  return mode === "auto";
}

/**
 * Sprawdza, czy podany tryb jest wewnętrznym trybem „bubble”.
 *
 * @param mode Sprawdzany tryb uprawnień.
 * @returns Wartość logiczna „prawda”, gdy tryb jest trybem „bubble”.
 */
function isBubbleMode(mode: PermissionMode): boolean {
  return mode === "bubble";
}

/**
 * Sprawdza, czy podany tryb automatycznie akceptuje operacje edycji plików.
 *
 * @param mode Sprawdzany tryb uprawnień.
 * @returns Wartość logiczna „prawda”, gdy tryb automatycznie akceptuje edycje.
 */
function autoAcceptsEdits(mode: PermissionMode): boolean {
  return mode === "acceptEdits";
}

/**
 * Sprawdza, czy podany tryb pomija pytanie o potwierdzenie. Tryb „dontAsk” odmawia zamiast pytać, a
 * tryb obejścia zezwala bez pytania.
 *
 * @param mode Sprawdzany tryb uprawnień.
 * @returns Wartość logiczna „prawda”, gdy tryb pomija pytanie o potwierdzenie.
 */
function skipsConfirmation(mode: PermissionMode): boolean {
  return mode === "dontAsk" || mode === "bypassPermissions";
}

/**
 * Wyznacza skutek żądania, które w danym trybie wymagałoby pytania. Tryb automatyczny kieruje
 * żądanie do klasyfikatora, tryb „dontAsk” odmawia, tryb wewnętrzny przekazuje żądanie do
 * rozstrzygnięcia nadrzędnego, a tryb obejścia zezwala, gdy jest w danym kontekście użyteczny.
 *
 * @param mode Bieżący tryb uprawnień.
 * @param bypassUsable Wynik oceny użyteczności trybu obejścia.
 * @returns Skutek żądania wyrażony wartością typu AskResolution.
 */
function resolveAsk(mode: PermissionMode, bypassUsable: boolean): AskResolution {
  if (mode === "auto") return "classify";
  if (mode === "dontAsk") return "deny";
  if (mode === "bubble") return "forward";
  if (mode === "bypassPermissions" && bypassUsable) return "allow";
  return "ask";
}

export {
  PERMISSION_MODES,
  EXTERNAL_PERMISSION_MODES,
  MODE_RANK,
  isPermissionMode,
  isExternalPermissionMode,
  resolveModeAlias,
  parseExternalMode,
  toPermissionMode,
  modeRank,
  narrowMode,
  modeAvailability,
  effectiveMode,
  bypassActive,
  isPlanMode,
  isAutoMode,
  isBubbleMode,
  autoAcceptsEdits,
  skipsConfirmation,
  resolveAsk,
};
export type { PermissionMode, ExternalPermissionMode, ModeConstraints, ModeAvailability, AskResolution };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------

// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe produktu Danaco Code udostępniane na warunkach licencji własnościowej;
// redystrybucja oraz modyfikacja bez pisemnej zgody podmiotu uprawnionego są zabronione.
// Wsparcie: support@danaco-group.pl.
// Koniec pliku.
