// Danaco Agent [danaco-agent-5-0] · Danaco Code CLI by Danaco Official
// -----------------------------------------------------------------------------
// Moduł: cloud/environments (sektor cloud Danaco Code).
// Odpowiedzialność: moduł obsługuje wybór środowiska Danaco Environments. Moduł formatuje listę
//   środowisk konta pobraną z bramy, wyszukuje środowisko po identyfikatorze, nazwie albo numerze na
//   liście, wybiera środowisko przy starcie sesji (flaga `--environment`, środowisko domyślne albo
//   pytanie w terminalu) i ustawia środowisko domyślne konta. Użytkownik nigdy nie wpisuje adresu
//   maszyny, bo maszyny wskazuje wyłącznie brama.
// Zależności: klient bramy, typy umowy oraz klasa błędu produktu.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import { DanacoError } from "../shared/index.ts";
import type { CodeApiClient } from "./client.ts";
import type { CloudEnvironment, EnvironmentList } from "./contract.ts";

/** Interfejs opisuje wejście i wyjście terminala używane do pytań o wybór. */
interface ChoiceIo {
  readonly write: (text: string) => void;
  readonly ask?: (question: string) => Promise<string>;
}

/** Klasa opisuje błąd wyboru środowiska, na przykład nieznane środowisko albo brak możliwości zapytania. */
class EnvironmentChoiceError extends DanacoError {
  constructor(message: string) {
    super("ERR_CLOUD_ENVIRONMENT", message);
    this.name = "EnvironmentChoiceError";
  }
}

/** Stała zawiera etykiety rodzajów maszyn Danaco przedstawiane użytkownikowi. */
const MACHINE_LABELS: Readonly<Record<string, string>> = {
  linux: "Linux",
  windows: "Windows",
  android: "Android",
  design_studio: "Design Studio",
};

/** Funkcja opisuje jedno środowisko w jednym wierszu z rodzajem, nazwą, stanem i opisem. */
function describeEnvironment(environment: CloudEnvironment, defaultId: string | undefined): string {
  const kind = environment.kind === "device" ? "urządzenie" : (MACHINE_LABELS[environment.machine ?? ""] ?? "maszyna Danaco");
  const marks = [environment.state === "available" ? undefined : environment.state, environment.id === defaultId ? "domyślne" : undefined].filter(
    (mark): mark is string => mark !== undefined,
  );
  const suffix = marks.length === 0 ? "" : ` (${marks.join(", ")})`;
  const description = environment.description === "" ? "" : ` — ${environment.description}`;
  return `${environment.name} [${kind}] ${environment.id}${suffix}${description}`;
}

/** Funkcja formatuje listę środowisk jako numerowane wiersze. */
function formatEnvironmentList(list: EnvironmentList): string {
  if (list.environments.length === 0) return "Konto nie ma żadnych środowisk Danaco Environments.";
  const defaultId = list.defaultEnvironmentId ?? list.environments.find((environment) => environment.isDefault)?.id;
  return list.environments.map((environment, index) => `${index + 1}. ${describeEnvironment(environment, defaultId)}`).join("\n");
}

/** Funkcja wyszukuje środowisko po identyfikatorze, nazwie bez rozróżniania wielkości liter albo numerze z listy. */
function findEnvironment(list: EnvironmentList, selector: string): CloudEnvironment | undefined {
  const wanted = selector.trim();
  const byId = list.environments.find((environment) => environment.id === wanted);
  if (byId !== undefined) return byId;
  const byName = list.environments.filter((environment) => environment.name.toLowerCase() === wanted.toLowerCase());
  if (byName.length === 1) return byName[0];
  return /^\d+$/.test(wanted) ? list.environments[Number(wanted) - 1] : undefined;
}

/** Funkcja wskazuje środowisko domyślne konta albo wartość pustą, gdy konto go nie ma. */
function defaultEnvironmentOf(list: EnvironmentList): CloudEnvironment | undefined {
  const id = list.defaultEnvironmentId;
  return list.environments.find((environment) => environment.id === id) ?? list.environments.find((environment) => environment.isDefault);
}

/** Funkcja pyta w terminalu o numer środowiska i zwraca wybrane środowisko albo błąd po rezygnacji. */
async function askForEnvironment(list: EnvironmentList, io: ChoiceIo & { ask: (question: string) => Promise<string> }): Promise<CloudEnvironment> {
  io.write(`Wybierz środowisko Danaco Environments:\n${formatEnvironmentList(list)}\n`);
  const answer = (await io.ask(`Numer środowiska [1-${list.environments.length}]: `)).trim();
  const chosen = findEnvironment(list, answer);
  if (chosen === undefined) throw new EnvironmentChoiceError("nie wybrano środowiska Danaco Environments");
  return chosen;
}

/**
 * Funkcja wybiera środowisko przy starcie sesji. Pierwszeństwo ma jawny wybór (`--environment`), potem
 * środowisko domyślne konta, a gdy go brak, pytanie w terminalu. Bez terminala i bez środowiska
 * domyślnego funkcja zgłasza błąd z podpowiedzią, jak wskazać środowisko.
 */
async function chooseEnvironment(api: CodeApiClient, io: ChoiceIo, selector: string | undefined, signal?: AbortSignal): Promise<CloudEnvironment> {
  const list = await api.listEnvironments(signal);
  if (list.environments.length === 0) throw new EnvironmentChoiceError("konto nie ma żadnych środowisk Danaco Environments");
  if (selector !== undefined && selector !== "") {
    const chosen = findEnvironment(list, selector);
    if (chosen === undefined) throw new EnvironmentChoiceError(`nie ma środowiska „${selector}”; dostępne środowiska:\n${formatEnvironmentList(list)}`);
    return chosen;
  }
  const preferred = defaultEnvironmentOf(list);
  if (preferred !== undefined) return preferred;
  if (io.ask !== undefined) return askForEnvironment(list, { write: io.write, ask: io.ask });
  throw new EnvironmentChoiceError("wskaż środowisko flagą --environment albo ustaw domyślne poleceniem /remote-env");
}

/** Funkcja ustawia środowisko domyślne konta wskazane identyfikatorem, nazwą albo numerem i zwraca wybrane środowisko. */
async function setDefaultEnvironment(api: CodeApiClient, selector: string, signal?: AbortSignal): Promise<CloudEnvironment> {
  const list = await api.listEnvironments(signal);
  const chosen = findEnvironment(list, selector);
  if (chosen === undefined) throw new EnvironmentChoiceError(`nie ma środowiska „${selector}”; dostępne środowiska:\n${formatEnvironmentList(list)}`);
  await api.setDefaultEnvironment(chosen.id, signal);
  return chosen;
}

export { EnvironmentChoiceError, chooseEnvironment, defaultEnvironmentOf, describeEnvironment, findEnvironment, formatEnvironmentList, setDefaultEnvironment };
export type { ChoiceIo };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
