// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
//
// Module:           packages/engine/src/tools/native/vm/local/snapshot.ts
// Responsibility:   Moduł snapshot.
// Dependencies:     brak
// Author:           Danaco Official
// Version:          1.1.0
// License:          see the LICENSE file or https://www.danaco-group.pl

/**
 * Moduł: native/vm/local/snapshot — migawki maszyn puli lokalnej: tworzenie, lista, przywrócenie i usunięcie.
 *
 * Odpowiedzialność: moduł realizuje cztery działania na migawkach maszyny dla dwóch rodzajów backendu. Maszyny z
 * dyskiem qcow2 uruchamianym przez qemu (pule linux i windows) korzystają z wewnętrznych migawek qcow2 programu
 * qemu-img; ponieważ obraz używany przez qemu jest zablokowany, tworzenie, przywrócenie i usunięcie zatrzymują
 * kontener maszyny na czas operacji i zawsze uruchamiają go ponownie, a lista jest odczytywana bez zatrzymania.
 * Maszyny działające jako zwykłe kontenery (pula design-studio) korzystają z zatwierdzenia obrazu kontenera
 * (commit): migawka jest obrazem o znaczniku nazwy migawki, a przywrócenie tworzy kontener na nowo z tego obrazu.
 * Migawka obejmuje stan dysku albo systemu plików kontenera w chwili zatrzymania; nie obejmuje pamięci maszyny.
 *
 * Zależności: moduł korzysta z typów kontekstu puli lokalnej, wyniku procesu i środowiska kontenerów, z obsługi błędów
 * stosu oraz z ustawień rdzenia puli lokalnej.
 *
 * Autor: Danaco Official — Danaco Agent.
 * Wersja: 1.1.0.
 * Licencja: oprogramowanie własnościowe Danaco; wszelkie prawa zastrzeżone.
 */

import type { SpawnOutcome } from "../../core/index.ts";
import type { VmResult } from "../backend.ts";
import type { SnapshotAction } from "../requests.ts";
import { publishedPort } from "./containers.ts";
import { jsonResult, writeSessionFile } from "./machine.ts";
import type { ActiveSession, SessionFile } from "./machine.ts";
import { outcomeText, runChecked, StackError } from "./runtime.ts";
import { settingsOf } from "./settings.ts";
import type { LocalContext } from "./stack.ts";

/** To dopuszczalna nazwa migawki: litery, cyfry, kropka, podkreślnik i myślnik, od litery albo cyfry, do 64 znaków. */
const SNAPSHOT_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
/** To czas oczekiwania kontenera na zatrzymanie przed zabiciem, w sekundach. */
const STOP_GRACE_S = 120;

/**
 * To opis pojedynczej migawki. Pole `name` zawiera nazwę, pole `created` czas utworzenia w zapisie środowiska, a pole
 * `size` rozmiar w zapisie środowiska albo ciąg pusty.
 */
interface SnapshotInfo {
  name: string;
  created: string;
  size: string;
}

/**
 * To backend migawek dysku qcow2 maszyny uruchamianej przez qemu. Pole `container` wskazuje kontener maszyny, pole
 * `disk` ścieżkę dysku w przestrzeni kontenera pomocniczego, pole `img` uruchamia program qemu-img w kontenerze
 * pomocniczym z zamontowanym dyskiem, a pole `ready` czeka na gotowość maszyny po ponownym uruchomieniu.
 */
interface Qcow2Backend {
  strategy: "qcow2";
  container: string;
  disk: string;
  img(args: readonly string[]): Promise<SpawnOutcome>;
  ready(): Promise<void>;
}

/**
 * To backend migawek kontenera. Pole `container` wskazuje kontener maszyny, pole `repository` nazwę repozytorium obrazów
 * migawek, pole `recreate` składa pełne argumenty uruchomienia kontenera z obrazu migawki, a pole `ready` czeka na
 * gotowość maszyny po odtworzeniu.
 */
interface ContainerBackend {
  strategy: "container";
  container: string;
  repository: string;
  recreate(reference: string): Promise<readonly string[]>;
  ready(): Promise<void>;
}

/** To backend migawek maszyny: dysk qcow2 albo kontener. */
type SnapshotBackend = Qcow2Backend | ContainerBackend;

/**
 * To wynik działania na migawkach. Pole `action` powtarza działanie, pole `name` nazwę migawki (pusta dla listy), pole
 * `strategy` rodzaj backendu, pole `snapshots` aktualną listę migawek, a pole `restarted` informuje, że maszyna
 * została zatrzymana i uruchomiona ponownie.
 */
interface SnapshotResult {
  action: SnapshotAction;
  name: string;
  strategy: SnapshotBackend["strategy"];
  snapshots: SnapshotInfo[];
  restarted: boolean;
}

/**
 * Wyznacza nazwę repozytorium obrazów migawek kontenera.
 *
 * @param local Kontekst puli lokalnej.
 * @param container Nazwa kontenera maszyny.
 * @returns Nazwa repozytorium zapisana małymi literami, jak wymaga środowisko kontenerów.
 */
function snapshotRepository(local: LocalContext, container: string): string {
  return (settingsOf(local).CONTAINER_PREFIX + "-migawka/" + container).toLowerCase();
}

/**
 * Sprawdza nazwę migawki.
 *
 * @param name Nazwa migawki.
 * @throws StackError, gdy nazwa jest pusta albo zawiera niedozwolone znaki.
 */
function requireName(name: string): void {
  if (!SNAPSHOT_NAME.test(name)) throw new StackError("nazwa migawki „" + name + "” jest niepoprawna: dozwolone litery, cyfry oraz . _ - (do 64 znaków, od litery albo cyfry)");
}

/**
 * Wyprowadza listę migawek z wyjścia polecenia `qemu-img snapshot -l`: po nagłówku kolejne wiersze niosą
 * identyfikator, nazwę, rozmiar i datę.
 *
 * @param text Wyjście programu qemu-img.
 * @returns Lista migawek w kolejności wyjścia.
 */
function parseQcow2List(text: string): SnapshotInfo[] {
  const rows: SnapshotInfo[] = [];
  for (const line of text.split("\n")) {
    const match = /^\s*\d+\s+(\S+)\s+(.+?)\s+(\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2})\s+\S+/.exec(line);
    if (match !== null) rows.push({ name: match[1] ?? "", size: (match[2] ?? "").trim(), created: match[3] ?? "" });
  }
  return rows;
}

/**
 * Wyprowadza listę migawek kontenera z wyjścia polecenia `images --format "{{.Tag}}|{{.CreatedAt}}|{{.Size}}"`.
 *
 * @param text Wyjście środowiska kontenerów.
 * @returns Lista migawek w kolejności wyjścia; obrazy bez znacznika są pomijane.
 */
function parseContainerList(text: string): SnapshotInfo[] {
  const rows: SnapshotInfo[] = [];
  for (const line of text.split("\n")) {
    const [name = "", created = "", size = ""] = line.trim().split("|");
    if (name !== "" && name !== "<none>") rows.push({ name, created: created.trim(), size: size.trim() });
  }
  return rows;
}

/**
 * Odczytuje listę migawek dysku qcow2 bez zatrzymywania maszyny (odczyt ze współdzieleniem obrazu).
 *
 * @param local Kontekst puli lokalnej.
 * @param backend Backend dysku qcow2.
 * @returns Lista migawek.
 * @throws StackError, gdy odczyt nie powiedzie się.
 */
async function listQcow2(local: LocalContext, backend: Qcow2Backend): Promise<SnapshotInfo[]> {
  const outcome = await backend.img(["snapshot", "-U", "-l", backend.disk]);
  if (outcome.exitCode !== 0) throw new StackError("lista migawek: " + outcomeText(outcome, settingsOf(local)));
  return parseQcow2List(outcome.stdout);
}

/**
 * Odczytuje listę migawek obrazów kontenera.
 *
 * @param local Kontekst puli lokalnej.
 * @param backend Backend kontenera.
 * @returns Lista migawek.
 * @throws StackError, gdy odczyt nie powiedzie się.
 */
async function listContainer(local: LocalContext, backend: ContainerBackend): Promise<SnapshotInfo[]> {
  const outcome = await runChecked(local.runtime, settingsOf(local), "lista migawek", ["images", "--format", "{{.Tag}}|{{.CreatedAt}}|{{.Size}}", backend.repository]);
  return parseContainerList(outcome.stdout);
}

/**
 * Wykonuje działanie na dysku qcow2 w zatrzymanym kontenerze: kontener jest zatrzymywany przed działaniem i zawsze
 * uruchamiany ponownie po nim, także po błędzie; po uruchomieniu czeka na gotowość maszyny.
 *
 * @param local Kontekst puli lokalnej.
 * @param backend Backend dysku qcow2.
 * @param flag Przełącznik programu qemu-img: `-c` tworzy, `-a` przywraca, `-d` usuwa.
 * @param name Nazwa migawki.
 * @throws StackError, gdy działanie albo ponowne uruchomienie nie powiedzie się.
 */
async function changeQcow2(local: LocalContext, backend: Qcow2Backend, flag: "-c" | "-a" | "-d", name: string): Promise<void> {
  const settings = settingsOf(local);
  await runChecked(local.runtime, settings, "zatrzymanie maszyny", ["stop", "-t", String(STOP_GRACE_S), backend.container], { timeoutMs: (STOP_GRACE_S + settings.COMMAND_TIMEOUT_S) * 1000 });
  let failure: unknown;
  try {
    const outcome = await backend.img(["snapshot", flag, name, backend.disk]);
    if (outcome.exitCode !== 0) throw new StackError("migawka " + flag + " " + name + ": " + outcomeText(outcome, settings));
  } catch (error) {
    failure = error;
  }
  await runChecked(local.runtime, settings, "ponowne uruchomienie maszyny", ["start", backend.container]);
  if (failure !== undefined) throw failure;
  await backend.ready();
}

/**
 * Wykonuje działanie na migawkach dysku qcow2.
 *
 * @param local Kontekst puli lokalnej.
 * @param backend Backend dysku qcow2.
 * @param action Działanie.
 * @param name Nazwa migawki.
 * @returns Wynik działania.
 * @throws StackError, gdy nazwa jest niepoprawna, migawka istnieje (tworzenie) albo nie istnieje (przywrócenie i usunięcie).
 */
async function runQcow2(local: LocalContext, backend: Qcow2Backend, action: SnapshotAction, name: string): Promise<SnapshotResult> {
  if (action === "list") return { action, name: "", strategy: "qcow2", snapshots: await listQcow2(local, backend), restarted: false };
  requireName(name);
  const present = (await listQcow2(local, backend)).some((item) => item.name === name);
  if (action === "create" && present) throw new StackError("migawka " + name + " już istnieje");
  if (action !== "create" && !present) throw new StackError("migawka " + name + " nie istnieje");
  await changeQcow2(local, backend, action === "create" ? "-c" : action === "restore" ? "-a" : "-d", name);
  return { action, name, strategy: "qcow2", snapshots: await listQcow2(local, backend), restarted: true };
}

/**
 * Odtwarza kontener maszyny z obrazu migawki: usuwa bieżący kontener i uruchamia nowy z argumentami stosu.
 *
 * @param local Kontekst puli lokalnej.
 * @param backend Backend kontenera.
 * @param reference Pełny znacznik obrazu migawki.
 * @throws StackError, gdy usunięcie albo uruchomienie nie powiedzie się.
 */
async function recreateContainer(local: LocalContext, backend: ContainerBackend, reference: string): Promise<void> {
  const settings = settingsOf(local);
  await runChecked(local.runtime, settings, "usunięcie kontenera maszyny", ["rm", "-f", backend.container]);
  await runChecked(local.runtime, settings, "odtworzenie maszyny z migawki", [...(await backend.recreate(reference))]);
  await backend.ready();
}

/**
 * Wykonuje działanie na migawkach kontenera.
 *
 * @param local Kontekst puli lokalnej.
 * @param backend Backend kontenera.
 * @param action Działanie.
 * @param name Nazwa migawki.
 * @returns Wynik działania.
 * @throws StackError, gdy nazwa jest niepoprawna, migawka istnieje (tworzenie) albo nie istnieje (przywrócenie i usunięcie).
 */
async function runContainer(local: LocalContext, backend: ContainerBackend, action: SnapshotAction, name: string): Promise<SnapshotResult> {
  const settings = settingsOf(local);
  if (action === "list") return { action, name: "", strategy: "container", snapshots: await listContainer(local, backend), restarted: false };
  requireName(name);
  const reference = backend.repository + ":" + name;
  const present = (await listContainer(local, backend)).some((item) => item.name === name);
  if (action === "create" && present) throw new StackError("migawka " + name + " już istnieje");
  if (action !== "create" && !present) throw new StackError("migawka " + name + " nie istnieje");
  if (action === "create") await runChecked(local.runtime, settings, "zatwierdzenie obrazu maszyny", ["commit", "--pause=true", backend.container, reference]);
  else if (action === "delete") await runChecked(local.runtime, settings, "usunięcie migawki", ["rmi", reference]);
  else await recreateContainer(local, backend, reference);
  return { action, name, strategy: "container", snapshots: await listContainer(local, backend), restarted: action === "restore" };
}

/**
 * Wykonuje działanie na migawkach maszyny: tworzenie, listę, przywrócenie albo usunięcie.
 *
 * @param local Kontekst puli lokalnej.
 * @param backend Backend migawek maszyny: dysk qcow2 albo kontener.
 * @param action Działanie.
 * @param name Nazwa migawki; dla listy ignorowana.
 * @returns Wynik działania z aktualną listą migawek.
 * @throws StackError, gdy działanie się nie powiedzie.
 */
function snapshotOperation(local: LocalContext, backend: SnapshotBackend, action: SnapshotAction, name: string): Promise<SnapshotResult> {
  return backend.strategy === "qcow2" ? runQcow2(local, backend, action, name) : runContainer(local, backend, action, name);
}

/**
 * Odświeża porty hosta sesji po ponownym uruchomieniu kontenera: porty efemeryczne mogą się zmienić, dlatego są
 * odczytywane na nowo i zapisywane w opisie sesji.
 *
 * @param local Kontekst puli lokalnej.
 * @param active Aktywna sesja maszyny.
 * @returns Opis sesji z aktualnymi portami.
 */
async function refreshSessionPorts(local: LocalContext, active: ActiveSession): Promise<SessionFile> {
  const ports: Record<string, number> = {};
  for (const port of Object.keys(active.file.ports)) ports[port] = await publishedPort(local, active.place.name, port);
  const file: SessionFile = { ...active.file, ports, ready: true };
  writeSessionFile(active.place.dir, file);
  return file;
}

/**
 * Składa pola odpowiedzi operacji migawki.
 *
 * @param result Wynik działania na migawkach.
 * @returns Pola odpowiedzi.
 */
function snapshotFields(result: SnapshotResult): Record<string, unknown> {
  return { migawka: result.name === "" ? null : result.name, dzialanie: result.action, backend: result.strategy, migawki: result.snapshots, uruchomiono_ponownie: result.restarted };
}

/**
 * Składa wynik operacji migawki w postaci dokumentu JSON wyniku maszyny.
 *
 * @param result Wynik działania na migawkach.
 * @returns Wynik operacji maszyny.
 */
function snapshotVmResult(result: SnapshotResult): VmResult {
  return jsonResult(snapshotFields(result));
}

export { SNAPSHOT_NAME, STOP_GRACE_S, snapshotRepository, parseQcow2List, parseContainerList, snapshotOperation, refreshSessionPorts, snapshotFields, snapshotVmResult };
export type { SnapshotInfo, Qcow2Backend, ContainerBackend, SnapshotBackend, SnapshotResult };

// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// Support: support@danaco-group.pl
