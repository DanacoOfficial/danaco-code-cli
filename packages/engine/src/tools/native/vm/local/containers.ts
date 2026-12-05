// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/tools/native/vm/local/containers.ts
// Responsibility:   Moduł containers.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0
// License:          see the LICENSE file or https://www.danaco-group.pl

/**
 * Moduł: native/vm/local/containers — nazwy, etykiety i operacje kontenerów puli lokalnej.
 *
 * Odpowiedzialność: moduł wyprowadza deterministyczne nazwy kontenerów, obrazów i katalogów, składa oraz
 * odczytuje etykiety kontenerów, wylicza kontenery puli, odczytuje opublikowane porty, sprawdza stan działania,
 * usuwa kontenery, uruchamia polecenia wewnątrz kontenera oraz zapewnia obecność obrazu po uzyskaniu uprawnienia
 * dostępu do sieci.
 *
 * Zależności: moduł korzysta z funkcji skrótu kryptograficznego, z typu wyniku procesu, z typów żądania oraz
 * identyfikatora puli, z obsługi środowiska uruchomieniowego i błędów, z konfiguracji lokalnej oraz z typów
 * kontekstu i opcji uruchomienia.
 *
 * Autor: Danaco Official — Danaco Agent.
 * Wersja: 1.1.0.
 * Licencja: oprogramowanie własnościowe Danaco; wszelkie prawa zastrzeżone.
 */

import { createHash } from "node:crypto";
import type { SpawnOutcome } from "../../core/index.ts";
import type { VmRequest } from "../requests.ts";
import type { Pool } from "../names.ts";
import { outcomeText, runChecked, StackError, succeeded } from "./runtime.ts";
import { settingsOf } from "./settings.ts";
import type { LocalSettings } from "./settings.ts";
import type { LocalContext, RuntimeOptions } from "./stack.ts";

/**
 * To tożsamość maszyny puli lokalnej. Pola wskazują pulę, sesję maszyny oraz publiczny profil, który w sandboksie
 * projektowym stanowi część nazwy.
 */
interface Identity {
  environment: Pool;
  vmSession: string;
  profile: string;
}

/**
 * To opis kontenera odczytany ze środowiska kontenerów. Pola niosą nazwę, etykiety, znacznik działania oraz czas
 * uruchomienia.
 */
interface ContainerRecord {
  name: string;
  labels: Readonly<Record<string, string>>;
  running: boolean;
  startedAt: number;
}

/** To wzorzec wierszy dziennika budowy obrazu oznaczających kolejny krok budowy w różnych środowiskach kontenerów. */
const BUILD_STEP = /^(Step \d+\/\d+|#\d+ \[|STEP \d+\/\d+)/;

/** Zbiór kluczy etykiet kontenera stosowanych do rozpoznawania oraz opisu maszyn puli lokalnej. */
type LabelKey = "form" | "environment" | "session" | "profile" | "slot" | "started" | "account" | "kind" | "state" | "root";

/** To długość skrótu katalogu stanu stosowanego w nazwach, rozdzielającego konta i hosty we wspólnym środowisku kontenerów. */
const STATE_HASH_CHARS = 8;
/** To rodzaj kontenera puli lokalnej: kontener sesji maszyny albo kontener budowy wzorca. */
type ContainerKind = "session" | "template";

/**
 * Wyprowadza tożsamość maszyny z żądania operacji.
 *
 * @param request Żądanie operacji.
 * @returns Tożsamość maszyny.
 */
function identityOf(request: VmRequest): Identity {
  return { environment: request.environment, vmSession: request.vmSession, profile: request.profile };
}

/**
 * Wyprowadza początek skrótu SHA-256 tekstu w zapisie szesnastkowym na potrzeby nazw kontenerów, obrazów i katalogów.
 *
 * @param text Tekst poddawany skrótowi.
 * @param length Długość zwracanego początku skrótu.
 * @returns Początek skrótu SHA-256 w zapisie szesnastkowym.
 */
function shortHash(text: string, length: number): string {
  return createHash("sha256").update(text).digest("hex").slice(0, length);
}

/**
 * Przekształca tekst w identyfikator złożony z małych liter, cyfr i łączników, ograniczony do zadanej długości.
 *
 * @param text Tekst źródłowy.
 * @param max Maksymalna długość identyfikatora.
 * @returns Identyfikator wyprowadzony z tekstu.
 */
function slug(text: string, max: number): string {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, max);
}

/**
 * Wyprowadza część nazwy z wartości podanej przez wywołującego; wartość zmieniona przez normalizację otrzymuje
 * dodatkowo skrót oryginału, aby uniknąć zderzeń nazw.
 *
 * @param text Wartość źródłowa.
 * @param max Maksymalna długość części nazwy.
 * @returns Część nazwy wyprowadzona z wartości.
 */
function namePart(text: string, max: number): string {
  const part = slug(text, max);
  if (part === text) return part;
  return (part === "" ? "" : part + "-") + shortHash(text, 6);
}

/**
 * Składa nazwę kontenera maszyny z przedrostka, puli, skrótu katalogu stanu, sesji oraz opcjonalnego profilu.
 *
 * @param settings Ustawienia rdzenia puli lokalnej wskazujące przedrostek oraz granicę długości nazwy.
 * @param identity Tożsamość maszyny.
 * @param stateDir Katalog stanu uwzględniany w skrócie nazwy.
 * @returns Nazwa kontenera maszyny.
 */
function containerName(settings: LocalSettings, identity: Identity, stateDir: string): string {
  const parts = [settings.CONTAINER_PREFIX, identity.environment, shortHash(stateDir, STATE_HASH_CHARS), namePart(identity.vmSession, settings.NAME_MAX_CHARS)];
  if (identity.profile !== "") parts.push(namePart(identity.profile, settings.NAME_MAX_CHARS));
  return parts.join("-");
}

/**
 * Składa nazwę kontenera budowy wzorca puli z przedrostka, puli oraz skrótu katalogu stanu.
 *
 * @param settings Ustawienia rdzenia puli lokalnej wskazujące przedrostek.
 * @param environment Identyfikator puli.
 * @param stateDir Katalog stanu uwzględniany w skrócie nazwy.
 * @returns Nazwa kontenera budowy wzorca.
 */
function templateName(settings: LocalSettings, environment: Pool, stateDir: string): string {
  return [settings.CONTAINER_PREFIX, environment, shortHash(stateDir, STATE_HASH_CHARS), "template"].join("-");
}

/**
 * Składa pełną nazwę etykiety kontenera z przedrostka etykiet oraz klucza.
 *
 * @param settings Ustawienia rdzenia puli lokalnej wskazujące przedrostek etykiet.
 * @param key Klucz etykiety.
 * @returns Pełna nazwa etykiety.
 */
function labelKey(settings: LocalSettings, key: LabelKey): string {
  return settings.LABEL_PREFIX + "." + key;
}

/**
 * Składa odwzorowanie pełnych nazw etykiet na wartości z częściowego zestawu kluczy.
 *
 * @param settings Ustawienia rdzenia puli lokalnej wskazujące przedrostek etykiet.
 * @param values Częściowe odwzorowanie kluczy etykiet na wartości.
 * @returns Odwzorowanie pełnych nazw etykiet na wartości.
 */
function labelMap(settings: LocalSettings, values: Partial<Record<LabelKey, string>>): Record<string, string> {
  return Object.fromEntries(Object.entries(values).map(([key, value]) => [labelKey(settings, key as LabelKey), value]));
}

/**
 * Składa argumenty etykiet przekazywane środowisku kontenerów.
 *
 * @param labels Odwzorowanie nazw etykiet na wartości.
 * @returns Lista argumentów etykiet.
 */
function labelArguments(labels: Readonly<Record<string, string>>): string[] {
  return Object.entries(labels).flatMap(([key, value]) => ["--label", key + "=" + value]);
}

/**
 * Odczytuje wartość etykiety z opisu kontenera.
 *
 * @param settings Ustawienia rdzenia puli lokalnej wskazujące przedrostek etykiet.
 * @param record Opis kontenera.
 * @param key Klucz etykiety.
 * @returns Wartość etykiety albo ciąg pusty, gdy etykieta nie występuje.
 */
function labelOf(settings: LocalSettings, record: ContainerRecord, key: LabelKey): string {
  return record.labels[labelKey(settings, key)] ?? "";
}

/**
 * Składa argumenty publikacji portów kontenera wyłącznie na skonfigurowanym adresie, pod portami efemerycznymi hosta.
 *
 * @param settings Ustawienia rdzenia puli lokalnej wskazujące adres publikacji.
 * @param ports Lista portów kontenera do opublikowania.
 * @returns Lista argumentów publikacji portów.
 */
function publishArguments(settings: LocalSettings, ports: readonly string[]): string[] {
  return ports.flatMap((port) => ["-p", settings.BIND_ADDRESS + "::" + port]);
}

/**
 * Rozpoznaje opis kontenera z pozycji opisu środowiska kontenerów.
 *
 * @param item Pozycja opisu kontenera.
 * @returns Opis kontenera albo wartość pusta, gdy pozycja jest niepoprawna.
 */
function recordOf(item: unknown): ContainerRecord | null {
  if (typeof item !== "object" || item === null) return null;
  const value = item as { Name?: unknown; Config?: { Labels?: unknown }; State?: { Running?: unknown; StartedAt?: unknown } };
  if (typeof value.Name !== "string") return null;
  const labels = typeof value.Config?.Labels === "object" && value.Config.Labels !== null ? (value.Config.Labels as Record<string, string>) : {};
  const started = typeof value.State?.StartedAt === "string" ? Date.parse(value.State.StartedAt) : Number.NaN;
  return { name: value.Name.replace(/^\//, ""), labels, running: value.State?.Running === true, startedAt: Number.isFinite(started) ? started : 0 };
}

/**
 * Wylicza kontenery puli lokalnej dla danej puli i katalogu stanu rozpoznane po etykietach, w tym kontenery
 * zatrzymane; kontenery innych kont są pomijane.
 *
 * @param local Kontekst puli lokalnej.
 * @param environment Identyfikator puli.
 * @returns Lista opisów kontenerów puli.
 * @throws StackError, gdy opis kontenerów jest nieczytelny.
 */
async function listContainers(local: LocalContext, environment: Pool): Promise<ContainerRecord[]> {
  const runtime = local.runtime;
  const settings = settingsOf(local);
  const filters = ["--filter", "label=" + labelKey(settings, "environment") + "=" + environment, "--filter", "label=" + labelKey(settings, "root") + "=" + local.stateDir];
  const listed = await runChecked(runtime, settings, "wykaz kontenerów", ["ps", "-a", "-q", ...filters]);
  const ids = listed.stdout.split("\n").map((line) => line.trim()).filter((line) => line !== "");
  if (ids.length === 0) return [];
  // Kontener usunięty między wykazem a odczytem daje kod błędu, ale pozostałe opisy są na wyjściu.
  const described = await runtime.run(["inspect", ...ids]);
  let parsed: unknown;
  try {
    parsed = JSON.parse(described.stdout);
  } catch {
    throw new StackError("opis kontenerów nieczytelny: " + outcomeText(described, settings));
  }
  return (Array.isArray(parsed) ? parsed : []).map(recordOf).filter((record): record is ContainerRecord => record !== null && labelOf(settings, record, "form") === "local");
}

/**
 * Odczytuje port hosta publikujący wskazany port kontenera.
 *
 * @param local Kontekst puli lokalnej.
 * @param name Nazwa kontenera.
 * @param port Port kontenera, opcjonalnie z określeniem protokołu.
 * @returns Numer portu hosta.
 * @throws StackError, gdy port kontenera nie jest opublikowany.
 */
async function publishedPort(local: LocalContext, name: string, port: string): Promise<number> {
  const outcome = await runChecked(local.runtime, settingsOf(local), "port " + port + " kontenera " + name, ["port", name, port.includes("/") ? port : port + "/tcp"]);
  const found = /:(\d+)\s*$/m.exec(outcome.stdout.split("\n")[0] ?? "");
  if (found === null) throw new StackError("port " + port + " kontenera " + name + " nie jest opublikowany");
  return Number(found[1]);
}

/**
 * Sprawdza, czy kontener o podanej nazwie jest w stanie działania.
 *
 * @param local Kontekst puli lokalnej.
 * @param name Nazwa kontenera.
 * @returns Wartość prawda, gdy kontener działa.
 */
async function containerRunning(local: LocalContext, name: string): Promise<boolean> {
  const outcome = await local.runtime.run(["inspect", "-f", "{{.State.Running}}", name]);
  return succeeded(outcome) && outcome.stdout.trim() === "true";
}

/**
 * Usuwa kontener wraz z jego procesami; brak kontenera nie jest traktowany jako błąd.
 *
 * @param local Kontekst puli lokalnej.
 * @param name Nazwa kontenera.
 * @param signal Opcjonalny sygnał przerwania operacji.
 * @throws StackError, gdy usunięcie kontenera nie powiedzie się z przyczyny innej niż jego brak.
 */
async function removeContainer(local: LocalContext, name: string, signal?: AbortSignal): Promise<void> {
  const outcome = await local.runtime.run(["rm", "-f", name], signal === undefined ? {} : { signal });
  if (!succeeded(outcome) && !/no such|not found|no container/i.test(outcome.stderr + outcome.stdout)) throw new StackError("usunięcie kontenera " + name + ": " + outcomeText(outcome, settingsOf(local)));
}

/**
 * Uruchamia polecenie wewnątrz działającego kontenera; wynik zwracany jest bez kontroli kodu zakończenia.
 *
 * @param local Kontekst puli lokalnej.
 * @param name Nazwa kontenera.
 * @param command Polecenie wraz z argumentami.
 * @param options Opcje uruchomienia; domyślnie brak.
 * @returns Wynik uruchomienia polecenia.
 */
function execInContainer(local: LocalContext, name: string, command: readonly string[], options: RuntimeOptions = {}): Promise<SpawnOutcome> {
  return local.runtime.run(["exec", ...(options.stdin === undefined ? [] : ["-i"]), name, ...command], options);
}

/**
 * Sprawdza uprawnienie dostępu do sieci dla wskazanego celu; zwraca ciąg pusty przy zgodzie albo opis przyczyny odmowy.
 *
 * @param local Kontekst puli lokalnej.
 * @param target Cel dostępu do sieci.
 * @returns Ciąg pusty przy zgodzie albo opis przyczyny odmowy.
 */
async function networkRefusal(local: LocalContext, target: string): Promise<string> {
  const context = local.call.context;
  const decision = await context.permission({ tool: context.call.tool, sideEffects: "network", input: {}, target });
  return decision.behavior === "allow" ? "" : "odrzucone przez bramkę uprawnień" + (decision.reason === undefined ? "" : ": " + decision.reason);
}

/**
 * Zapewnia obecność obrazu kontenera na hoście; obraz brakujący jest pobierany po uzyskaniu uprawnienia dostępu do sieci.
 *
 * @param local Kontekst puli lokalnej.
 * @param image Nazwa obrazu kontenera.
 * @throws StackError, gdy dostęp do sieci zostanie odrzucony albo pobranie obrazu nie powiedzie się.
 */
async function ensureImage(local: LocalContext, image: string): Promise<void> {
  const { runtime, call } = local;
  const settings = settingsOf(local);
  if (succeeded(await runtime.run(["image", "inspect", image]))) return;
  const refused = await networkRefusal(local, image);
  if (refused !== "") throw new StackError("pobranie obrazu " + image + " " + refused);
  call.progress("Pobieranie obrazu " + image);
  await runChecked(runtime, settings, "pobranie obrazu " + image, ["pull", image], { timeoutMs: settings.PULL_TIMEOUT_S * 1000 });
}

export {
  BUILD_STEP, STATE_HASH_CHARS, identityOf, shortHash, slug, containerName, templateName, labelKey, labelMap, labelArguments, labelOf, publishArguments, listContainers, publishedPort, containerRunning, removeContainer, execInContainer, networkRefusal, ensureImage,
};
export type { Identity, ContainerRecord, LabelKey, ContainerKind };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
