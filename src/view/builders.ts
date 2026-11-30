// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: view/builders (sektor view Danaco Code).
// Odpowiedzialność: moduł udostępnia konstruktory węzłów modelu widoku oraz modelu
//   nadrzędnego, a także pomocnicze funkcje przypisujące węzłowi identyfikator i akcje
//   oraz budujące węzeł prezentujący błąd interfejsu programistycznego usługi. Każdy
//   konstruktor zwraca węzeł zgodny z kontraktem modelu widoku w wersji pierwszej.
// Zależności: typy węzłów oraz właściwości z modułu `view-model` tego samego sektora.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

import type {
  Card,
  CardsNode,
  DiffHunk,
  DiffNode,
  KeyValueEntry,
  KeyValueNode,
  LogNode,
  MarkdownNode,
  PanelNode,
  PanelProps,
  ProgressNode,
  ProgressProps,
  TableCell,
  TableColumn,
  TableNode,
  TimelineEntry,
  TimelineNode,
  TreeItem,
  TreeNode,
  ViewAction,
  ViewModel,
  ViewModelMeta,
  ViewNode,
} from "./view-model.ts";

/**
 * Kształt błędu interfejsu programistycznego usługi przekazywanego z sektora SDK. Pola
 * `requestId` oraz `type` przyjmują wartość null, gdy usługa ich nie podała, a pole
 * `retryable` jest opcjonalne i oznacza, że żądanie można bezpiecznie ponowić.
 */
interface ErrorLike {
  status: number;
  requestId: string | null;
  type: string | null;
  message: string;
  retryable?: boolean;
}

/**
 * Składa model nadrzędny widoku w wersji pierwszej kontraktu.
 *
 * @param root Węzeł korzenia modelu widoku.
 * @param meta Opcjonalne metadane modelu; po ich pominięciu pole `meta` nie jest ustawiane.
 * @returns Model nadrzędny widoku z zadanym korzeniem i opcjonalnymi metadanymi.
 */
function viewModel(root: ViewNode, meta?: ViewModelMeta): ViewModel {
  return meta === undefined ? { version: 1, root } : { version: 1, root, meta };
}

/**
 * Tworzy węzeł panelu z tytułem i opcjonalną treścią.
 *
 * @param title Tytuł panelu wyświetlany w nagłówku.
 * @param body Opcjonalna treść panelu; po jej pominięciu panel nie otrzymuje treści.
 * @returns Węzeł panelu modelu widoku.
 */
function panel(title: string, body?: string): PanelNode {
  const props: PanelProps = body === undefined ? {} : { body };
  return { kind: "panel", title, props };
}

/**
 * Tworzy węzeł prezentujący tekst w formacie Markdown.
 *
 * @param text Tekst źródłowy w formacie Markdown.
 * @returns Węzeł Markdown modelu widoku.
 */
function markdown(text: string): MarkdownNode {
  return { kind: "markdown", props: { text } };
}

/**
 * Tworzy węzeł tabeli z definicją kolumn i wierszami danych. Stan stronicowania oraz
 * sortowania nie jest ustawiany przez ten konstruktor i dokładany jest osobno.
 *
 * @param columns Definicje kolumn tabeli.
 * @param rows Wiersze tabeli, każdy jako lista komórek odpowiadających kolumnom.
 * @returns Węzeł tabeli modelu widoku.
 */
function table(columns: TableColumn[], rows: TableCell[][]): TableNode {
  return { kind: "table", props: { columns, rows } };
}

/**
 * Tworzy węzeł drzewa z listą pozycji najwyższego poziomu. Zagnieżdżenie pozycji jest
 * reprezentowane polami potomnymi poszczególnych pozycji.
 *
 * @param nodes Pozycje drzewa najwyższego poziomu.
 * @returns Węzeł drzewa modelu widoku.
 */
function tree(nodes: TreeItem[]): TreeNode {
  return { kind: "tree", props: { nodes } };
}

/**
 * Tworzy węzeł par klucz–wartość prezentujący wykaz atrybutów.
 *
 * @param entries Wpisy par klucz–wartość prezentowane w węźle.
 * @returns Węzeł par klucz–wartość modelu widoku.
 */
function keyValue(entries: KeyValueEntry[]): KeyValueNode {
  return { kind: "keyvalue", props: { entries } };
}

/**
 * Tworzy węzeł dziennika z listą wierszy tekstu.
 *
 * @param lines Wiersze dziennika prezentowane w węźle.
 * @param follow Opcjonalna flaga podążania za końcem dziennika; po jej pominięciu pole
 *   `follow` nie jest ustawiane.
 * @returns Węzeł dziennika modelu widoku.
 */
function log(lines: string[], follow?: boolean): LogNode {
  return follow === undefined
    ? { kind: "log", props: { lines } }
    : { kind: "log", props: { lines, follow } };
}

/**
 * Tworzy węzeł wskaźnika postępu.
 *
 * @param value Bieżąca wartość postępu.
 * @param total Opcjonalna wartość docelowa postępu; ustawiana tylko, gdy podano.
 * @param label Opcjonalna etykieta wskaźnika; ustawiana tylko, gdy podano.
 * @returns Węzeł wskaźnika postępu modelu widoku.
 */
function progress(value: number, total?: number, label?: string): ProgressNode {
  const props: ProgressProps = { value };
  if (total !== undefined) props.total = total;
  if (label !== undefined) props.label = label;
  return { kind: "progress", props };
}

/**
 * Tworzy węzeł zbioru kart.
 *
 * @param items Karty prezentowane w węźle.
 * @returns Węzeł zbioru kart modelu widoku.
 */
function cards(items: Card[]): CardsNode {
  return { kind: "cards", props: { cards: items } };
}

/**
 * Tworzy węzeł różnicy złożony z fragmentów zmian.
 *
 * @param hunks Fragmenty różnicy prezentowane w węźle.
 * @param path Opcjonalna ścieżka pliku, którego dotyczy różnica; ustawiana tylko, gdy podano.
 * @returns Węzeł różnicy modelu widoku.
 */
function diff(hunks: DiffHunk[], path?: string): DiffNode {
  return path === undefined
    ? { kind: "diff", props: { hunks } }
    : { kind: "diff", props: { hunks, path } };
}

/**
 * Tworzy węzeł osi czasu z listą wpisów zdarzeń.
 *
 * @param entries Wpisy osi czasu prezentowane w węźle.
 * @returns Węzeł osi czasu modelu widoku.
 */
function timeline(entries: TimelineEntry[]): TimelineNode {
  return { kind: "timeline", props: { entries } };
}

/**
 * Buduje węzeł par klucz–wartość prezentujący błąd interfejsu programistycznego usługi.
 * Brak pola `type` jest zastępowany wartością „unknown”, a brak pola `requestId` wartością
 * „none”; wiersz komunikatu otrzymuje wagę błędu.
 *
 * @param error Opis błędu usługi przeznaczony do prezentacji.
 * @returns Węzeł par klucz–wartość z wagą błędu modelu widoku.
 */
function errorPanel(error: ErrorLike): KeyValueNode {
  const entries: KeyValueEntry[] = [
    { key: "status", value: String(error.status) },
    { key: "type", value: error.type ?? "unknown" },
    { key: "requestId", value: error.requestId ?? "none" },
    { key: "retryable", value: String(error.retryable === true) },
    { key: "message", value: error.message, severity: "error" },
  ];
  return { kind: "keyvalue", severity: "error", title: "API error", props: { entries } };
}

/**
 * Zwraca kopię węzła uzupełnioną o identyfikator.
 *
 * @param node Węzeł źródłowy.
 * @param id Identyfikator przypisywany kopii węzła.
 * @returns Nowy węzeł o tym samym kształcie z ustawionym identyfikatorem.
 */
function withId<N extends ViewNode>(node: N, id: string): N {
  return { ...node, id };
}

/**
 * Zwraca kopię węzła uzupełnioną o listę akcji operatora.
 *
 * @param node Węzeł źródłowy.
 * @param actions Akcje przypisywane kopii węzła.
 * @returns Nowy węzeł o tym samym kształcie z ustawioną listą akcji.
 */
function withActions<N extends ViewNode>(node: N, actions: ViewAction[]): N {
  return { ...node, actions };
}

export {
  viewModel,
  panel,
  markdown,
  table,
  tree,
  keyValue,
  log,
  progress,
  cards,
  diff,
  timeline,
  errorPanel,
  withId,
  withActions,
};
export type { ErrorLike };

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
