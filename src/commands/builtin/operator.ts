// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł: wbudowane polecenia Operatora wiersza poleceń „/” Danaco Code.
// Odpowiedzialność: moduł udostępnia polecenia roli Operatora obejmujące kolejkę promptów, okna
// asystentów, punkty kontrolne, ponowne wykonanie tury, przestrzeń roboczą, załączniki, głos oraz
// agenta debugowania; każde polecenie rozkłada argument na nazwę czynności narzędzia wraz z
// parametrami i zleca hostowi wywołanie odpowiedniego narzędzia z rolą Operatora. Definicje poleceń
// powstają na podstawie deklaratywnych specyfikacji.
// Zależności: moduł korzysta z typów Command oraz CommandResult modułu typów poleceń.

import type { Command, CommandResult } from "../types.ts";

/**
 * Odwzorowanie nazwy czynności narzędzia na listę jej parametrów pozycyjnych. Każdy parametr ma
 * postać `nazwa`, `nazwa:int` albo `nazwa:list`, a ostatni parametr tekstowy przyjmuje pozostałą
 * część wiersza.
 */
type Actions = Readonly<Record<string, readonly string[]>>;

/**
 * Deklaratywna specyfikacja polecenia Operatora. Pole `name` zawiera nazwę polecenia, pole `tool`
 * nazwę wywoływanego narzędzia, pole `description` opis przeznaczenia, pole `fallback` nazwę
 * czynności przy pustym argumencie, a pole `actions` zbiór dostępnych czynności z ich parametrami.
 * Opcjonalne pole `window` wskazuje okno asystenta bocznego, a opcjonalne pole `fixed` stałą nazwę
 * czynności narzędzia, dla której cały argument stanowi parametry.
 */
interface Spec {
  name: string;
  tool: string;
  description: string;
  /** Polecenie narzędzia przy pustym argumencie. */
  fallback: string;
  actions: Actions;
  /** Okno asystenta bocznego, do którego należy polecenie. */
  window?: string;
  /** Stałe polecenie narzędzia: cały argument to parametry. */
  fixed?: string;
}

/** Wspólny zbiór czynności okien asystentów nadzoru, współdzielony przez koordynatora oraz
 * weryfikatora. */
const GUARD_ACTIONS: Actions = {
  status: [],
  open: [],
  close: [],
  mode: ["mode", "autonomy"],
  trigger: ["trigger", "every_min:int"],
  assess: ["question"],
  tell: ["content"],
  approve: ["intervention_id"],
  dismiss: ["intervention_id", "reason"],
  interventions: ["scope"],
  ledger: ["scope"],
  ledger_confirm: ["agreement_id"],
  ledger_revoke: ["agreement_id", "reason"],
  events: ["after:int"],
};

/** Zbiór specyfikacji poleceń Operatora, na podstawie których budowane są definicje poleceń. */
const SPECS: readonly Spec[] = [
  {
    name: "queue",
    tool: "PromptQuery",
    description: "Kolejka promptów: dodaje, pokazuje i porządkuje pozycje wydawane po jednej na turę.",
    fallback: "list",
    actions: {
      count: [],
      list: ["scope"],
      show: ["item"],
      add: ["content"],
      edit: ["item", "content"],
      move: ["item", "position:int"],
      first: ["item"],
      last: ["item"],
      swap: ["item", "other"],
      order: ["items:list"],
      remove: ["item"],
      skip: ["item"],
      requeue: ["item"],
      clear: ["scope"],
      pause: [],
      resume: [],
    },
  },
  {
    name: "subprom",
    tool: "SubpromAssist",
    window: "subprom",
    description: "Okno asystenta promptu: redakcja polecenia i wysyłka do kolejki albo agenta.",
    fallback: "status",
    actions: {
      status: [],
      open: [],
      close: [],
      compose: ["content"],
      revise: ["remarks"],
      edit: ["content"],
      approve: ["target", "position:int"],
      reject: ["reason"],
      answer: ["answer"],
      list: ["scope"],
      show: ["proposal_id", "version:int"],
      events: ["after:int"],
    },
  },
  { name: "subcor", tool: "SubcorAssist", window: "subcor", description: "Okno koordynatora: tryb, sposób uruchamiania ocen, interwencje i rejestr ustaleń.", fallback: "status", actions: { ...GUARD_ACTIONS, process: [], review: [] } },
  {
    name: "subver",
    tool: "SubverAssist",
    window: "subver",
    description: "Okno weryfikatora: tryb, sposób uruchamiania ocen, werdykty i dowody.",
    fallback: "status",
    actions: { ...GUARD_ACTIONS, verdicts: ["outcome"], evidence: ["turn:int"], recheck: ["ticket"] },
  },
  {
    name: "checkpoint",
    tool: "SessionCheckpoint",
    description: "Punkty kontrolne: tworzy, pokazuje, porównuje i przywraca stan plików.",
    fallback: "list",
    actions: {
      create: ["label"],
      list: ["limit:int"],
      show: ["checkpoint_id"],
      diff: ["checkpoint_id", "against"],
      restore: ["checkpoint_id", "plan_id"],
      pin: ["checkpoint_id"],
      label: ["checkpoint_id", "label"],
      remove: ["checkpoint_ids:list"],
      settings: ["mode"],
    },
  },
  { name: "retry", tool: "SessionRewind", description: "Powtórz inaczej: ponawia ostatnią turę ze wskazówką; „run <plan>” wykonuje podgląd.", fallback: "retry", fixed: "retry", actions: { run: ["plan_id"], retry: ["hint"] } },
  {
    name: "rewind-change",
    tool: "SessionRewind",
    description: "Wraca do wskazanej tury ze zmienioną treścią polecenia; „run <plan>” wykonuje podgląd.",
    fallback: "list",
    fixed: "change",
    actions: { run: ["plan_id"], list: [], change: ["turn:int", "message"] },
  },
  {
    name: "workspace",
    tool: "SessionWorkspace",
    description: "Przestrzeń robocza: korzenie repozytoriów, tryb zapisu i stan.",
    fallback: "list",
    actions: { add: ["path", "alias", "mode"], remove: ["alias"], list: [], status: [], set: ["alias", "mode"], resolve: ["address"], diff: [], checkpoint: ["label"] },
  },
  {
    name: "attach",
    tool: "SessionAttach",
    description: "Załączniki: przekazuje agentowi pliki, pokazuje i usuwa załączone.",
    fallback: "list",
    actions: { add: ["paths:list"], list: [], show: ["attachment_id"], remove: ["attachment_ids:list"], export: ["attachment_id", "target"] },
  },
  {
    name: "voice",
    tool: "MediaVoice",
    description: "Głos: dyktowanie, odczyt odpowiedzi, rozmowa i zatrzymanie.",
    fallback: "status",
    actions: { listen: ["file_path"], speak: ["text"], talk: ["file_path"], stop: ["session_id"], status: [], voices: [] },
  },
  {
    name: "debug",
    tool: "AgentDebug",
    description: "Agent debugowania z blokadą końca tury do pełnego pokrycia odczytu.",
    fallback: "list",
    actions: { start: ["repository", "goal"], status: ["run_id"], coverage: ["run_id"], findings: ["run_id"], stop: ["run_id", "reason"], list: [] },
  },
];

/**
 * Konwertuje wartość tekstową parametru na typ wskazany oznaczeniem. Oznaczenie `int` daje liczbę
 * całkowitą, oznaczenie `list` listę słów rozdzielonych znakami odstępu, a brak oznaczenia zachowuje
 * wartość tekstową.
 *
 * @param kind Oznaczenie typu parametru albo wartość undefined dla parametru tekstowego.
 * @param value Wartość tekstowa parametru do konwersji.
 * @returns Wartość parametru po konwersji do typu wskazanego oznaczeniem.
 */
function typed(kind: string | undefined, value: string): unknown {
  if (kind === "int") return Number.parseInt(value, 10);
  if (kind === "list") return value.split(/\s+/).filter((item) => item !== "");
  return value;
}

/**
 * Wiąże wartości z reszty wiersza z parametrami czynności i zwraca mapę parametrów narzędzia. Każdy
 * parametr poza ostatnim przyjmuje jedno słowo, a parametr ostatni przyjmuje pozostałą część
 * wiersza; brakujące parametry są pomijane, a ich obowiązkowość rozstrzyga narzędzie.
 *
 * @param fields Lista deklaracji parametrów czynności z opcjonalnym oznaczeniem typu.
 * @param rest Pozostała część wiersza polecenia zawierająca wartości parametrów.
 * @returns Mapa parametrów narzędzia z wartościami przekonwertowanymi do właściwych typów.
 */
function bind(fields: readonly string[], rest: string): Record<string, unknown> {
  const input: Record<string, unknown> = {};
  let remaining = rest.trim();
  fields.forEach((field, index) => {
    if (remaining === "") return;
    const [name = "", kind] = field.split(":");
    const cut = index === fields.length - 1 ? -1 : remaining.search(/\s/);
    const value = cut === -1 ? remaining : remaining.slice(0, cut);
    remaining = cut === -1 ? "" : remaining.slice(cut).trim();
    const parsed = typed(kind, value);
    if (typeof parsed !== "number" || Number.isFinite(parsed)) input[name] = parsed;
  });
  return input;
}

/**
 * Rozdziela argument na pierwsze słowo oraz pozostałą część wiersza.
 *
 * @param args Argument polecenia do rozdzielenia.
 * @returns Obiekt z polem `head` zawierającym pierwsze słowo oraz polem `rest` z pozostałą częścią
 *   wiersza.
 */
function split(args: string): { head: string; rest: string } {
  const trimmed = args.trim();
  const cut = trimmed.search(/\s/);
  return cut === -1 ? { head: trimmed, rest: "" } : { head: trimmed.slice(0, cut), rest: trimmed.slice(cut + 1) };
}

/**
 * Ustala nazwę czynności narzędzia oraz pozostałą część argumentu na podstawie specyfikacji. Pusty
 * argument daje czynność zastępczą, rozpoznana czynność daje własną nazwę, a w poleceniu ze stałą
 * czynnością pozostałe argumenty są kierowane do czynności stałej.
 *
 * @param spec Specyfikacja polecenia Operatora.
 * @param args Argument polecenia wskazujący czynność oraz jej parametry.
 * @returns Obiekt z nazwą czynności i pozostałą częścią argumentu albo wartość undefined, gdy
 *   czynność jest nierozpoznana i polecenie nie ma czynności stałej.
 */
function resolve(spec: Spec, args: string): { verb: string; rest: string } | undefined {
  const { head, rest } = split(args);
  if (head === "") return { verb: spec.fallback, rest: "" };
  if (Object.hasOwn(spec.actions, head) && (spec.fixed === undefined || head === "run" || head === "list")) return { verb: head, rest };
  return spec.fixed === undefined ? undefined : { verb: spec.fixed, rest: args };
}

/**
 * Wykonuje polecenie Operatora: ustala czynność, wiąże jej parametry i buduje efekt zlecający
 * hostowi wywołanie narzędzia z rolą Operatora. Nierozpoznana czynność bez czynności stałej zwraca
 * komunikat z wykazem dostępnych czynności.
 *
 * @param spec Specyfikacja polecenia Operatora.
 * @param args Argument polecenia wskazujący czynność oraz jej parametry.
 * @returns Wynik polecenia z efektem wywołania narzędzia albo komunikatem o dostępnych czynnościach.
 */
function run(spec: Spec, args: string): CommandResult {
  const resolved = resolve(spec, args);
  if (resolved === undefined) return { text: "Polecenia /" + spec.name + ": " + Object.keys(spec.actions).join(", ") + "." };
  const action = resolved.verb === "run" ? (spec.fixed ?? "run") : resolved.verb;
  const input = { action, ...bind(spec.actions[resolved.verb] ?? [], resolved.rest) };
  return { text: "", effect: { kind: "operatorTool", tool: spec.tool, input, ...(spec.window === undefined ? {} : { window: spec.window }) } };
}

/**
 * Buduje podpowiedź składni argumentów polecenia na podstawie jego specyfikacji. Polecenie bez
 * czynności stałej wymienia dostępne czynności, a polecenie ze stałą czynnością wymienia jej
 * parametry oraz wariant podglądu planu.
 *
 * @param spec Specyfikacja polecenia Operatora.
 * @returns Napis podpowiedzi składni argumentów prezentowany w pomocy polecenia.
 */
function hint(spec: Spec): string {
  return spec.fixed === undefined ? "<" + Object.keys(spec.actions).join("|") + "> […]" : "<" + (spec.actions[spec.fixed] ?? []).map((field) => field.split(":")[0]).join("> <") + "> | run <plan>";
}

/**
 * Buduje zestaw poleceń Operatora na podstawie deklaratywnych specyfikacji, nadając każdemu
 * poleceniu nazwę, opis, podpowiedź składni oraz procedurę wykonania opartą na jego specyfikacji.
 *
 * @returns Lista definicji poleceń Operatora gotowa do zarejestrowania.
 */
function operatorCommands(): Command[] {
  return SPECS.map((spec) => ({ name: spec.name, aliases: [], description: spec.description, argumentHint: hint(spec), kind: "local", run: (args) => run(spec, args) }));
}

export { operatorCommands };

// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe produktu Danaco Code udostępniane na warunkach licencji własnościowej;
// redystrybucja oraz modyfikacja bez pisemnej zgody podmiotu uprawnionego są zabronione.
// Wsparcie: support@danaco-group.pl.
// Koniec pliku.
