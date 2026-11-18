// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł konstruktorów widoku. Odpowiada za wygodne tworzenie węzłów `ViewModel` i modelu
// nadrzędnego oraz za typowy widok błędu API; pól opcjonalnych nie ustawia na undefined.

// --- Typ błędu pomocniczego i model nadrzędny ---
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
 * Serializowalny kształt błędu API przyjmowany z sektora SDK. `requestId` i `type` bywają null,
 * `retryable` bywa nieobecne; widok błędu traktuje te braki jako wartości zastępcze.
 */
interface ErrorLike {
  status: number;
  requestId: string | null;
  type: string | null;
  message: string;
  retryable?: boolean;
}

/**
 * Składa model nadrzędny w wersji 1 z korzenia i opcjonalnych metadanych; bez metadanych nie
 * dodaje pola `meta`.
 */
function viewModel(root: ViewNode, meta?: ViewModelMeta): ViewModel {
  return meta === undefined ? { version: 1, root } : { version: 1, root, meta };
}

// --- Konstruktory węzłów widoku ---
/**
 * Tworzy węzeł panelu z tytułem i opcjonalną treścią; bez treści właściwości pozostaje pusty.
 */
function panel(title: string, body?: string): PanelNode {
  const props: PanelProps = body === undefined ? {} : { body };
  return { kind: "panel", title, props };
}

/**
 * Tworzy węzeł treści markdown.
 */
function markdown(text: string): MarkdownNode {
  return { kind: "markdown", props: { text } };
}

/**
 * Tworzy węzeł tabeli z kolumnami i wierszami; stronicowanie i sortowanie dokłada się osobno.
 */
function table(columns: TableColumn[], rows: TableCell[][]): TableNode {
  return { kind: "table", props: { columns, rows } };
}

/**
 * Tworzy węzeł drzewa z listy pozycji; zagnieżdżenie niosą pola children poszczególnych pozycji.
 */
function tree(nodes: TreeItem[]): TreeNode {
  return { kind: "tree", props: { nodes } };
}

/**
 * Tworzy węzeł listy par klucz–wartość.
 */
function keyValue(entries: KeyValueEntry[]): KeyValueNode {
  return { kind: "keyvalue", props: { entries } };
}

/**
 * Tworzy węzeł logu z wierszy; `follow` ustawia się tylko, gdy podano, aby nie wymuszać wartości.
 */
function log(lines: string[], follow?: boolean): LogNode {
  return follow === undefined
    ? { kind: "log", props: { lines } }
    : { kind: "log", props: { lines, follow } };
}

/**
 * Tworzy węzeł postępu; pola `total` i `label` ustawia tylko wtedy, gdy zostały podane.
 */
function progress(value: number, total?: number, label?: string): ProgressNode {
  const props: ProgressProps = { value };
  if (total !== undefined) props.total = total;
  if (label !== undefined) props.label = label;
  return { kind: "progress", props };
}

/**
 * Tworzy węzeł zbioru kart.
 */
function cards(items: Card[]): CardsNode {
  return { kind: "cards", props: { cards: items } };
}

/**
 * Tworzy węzeł diffu z sekcji zmian; ścieżkę pliku ustawia tylko, gdy została podana.
 */
function diff(hunks: DiffHunk[], path?: string): DiffNode {
  return path === undefined
    ? { kind: "diff", props: { hunks } }
    : { kind: "diff", props: { hunks, path } };
}

/**
 * Tworzy węzeł osi czasu ze zdarzeń.
 */
function timeline(entries: TimelineEntry[]): TimelineNode {
  return { kind: "timeline", props: { entries } };
}

/**
 * Buduje widok błędu API jako listę par z severity error; braki `type` i `requestId` zastępuje
 * wartościami „unknown” i „none”, a `retryable` sprowadza do łańcucha logicznego.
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

// --- Dekoratory węzła ---
/**
 * Zwraca kopię węzła z ustawionym identyfikatorem, zachowując jego rodzaj i pozostałe pola.
 */
function withId<N extends ViewNode>(node: N, id: string): N {
  return { ...node, id };
}

/**
 * Zwraca kopię węzła z ustawioną listą akcji, zachowując jego rodzaj i pozostałe pola.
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
