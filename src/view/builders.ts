// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Konstruktory węzłów `ViewModel` i widoku błędu API.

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

/** Kształt błędu API z sektora SDK; pola `requestId`, `type` i `retryable` bywają puste. */
interface ErrorLike {
  status: number;
  requestId: string | null;
  type: string | null;
  message: string;
  retryable?: boolean;
}

/** Składa model nadrzędny w wersji 1; bez metadanych pomija pole `meta`. */
function viewModel(root: ViewNode, meta?: ViewModelMeta): ViewModel {
  return meta === undefined ? { version: 1, root } : { version: 1, root, meta };
}

function panel(title: string, body?: string): PanelNode {
  const props: PanelProps = body === undefined ? {} : { body };
  return { kind: "panel", title, props };
}

function markdown(text: string): MarkdownNode {
  return { kind: "markdown", props: { text } };
}

/** Stronicowanie i sortowanie węzła tabeli dokłada się osobno. */
function table(columns: TableColumn[], rows: TableCell[][]): TableNode {
  return { kind: "table", props: { columns, rows } };
}

/** Zagnieżdżenie niosą pola children pozycji. */
function tree(nodes: TreeItem[]): TreeNode {
  return { kind: "tree", props: { nodes } };
}

function keyValue(entries: KeyValueEntry[]): KeyValueNode {
  return { kind: "keyvalue", props: { entries } };
}

/** Pole `follow` jest ustawiane tylko, gdy podano. */
function log(lines: string[], follow?: boolean): LogNode {
  return follow === undefined
    ? { kind: "log", props: { lines } }
    : { kind: "log", props: { lines, follow } };
}

/** Pola `total` i `label` są ustawiane tylko, gdy podano. */
function progress(value: number, total?: number, label?: string): ProgressNode {
  const props: ProgressProps = { value };
  if (total !== undefined) props.total = total;
  if (label !== undefined) props.label = label;
  return { kind: "progress", props };
}

function cards(items: Card[]): CardsNode {
  return { kind: "cards", props: { cards: items } };
}

/** Ścieżka pliku jest ustawiana tylko, gdy podano. */
function diff(hunks: DiffHunk[], path?: string): DiffNode {
  return path === undefined
    ? { kind: "diff", props: { hunks } }
    : { kind: "diff", props: { hunks, path } };
}

function timeline(entries: TimelineEntry[]): TimelineNode {
  return { kind: "timeline", props: { entries } };
}

/** Braki `type` i `requestId` są zastępowane wartościami „unknown” i „none”. */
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

function withId<N extends ViewNode>(node: N, id: string): N {
  return { ...node, id };
}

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
