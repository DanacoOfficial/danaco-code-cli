// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł konstruktorów widoku. Odpowiada za wygodne tworzenie węzłów ViewModel i modelu
// nadrzędnego oraz za typowy widok błędu API, bez pól opcjonalnych ustawianych na undefined.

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

interface ErrorLike {
  status: number;
  requestId: string | null;
  type: string | null;
  message: string;
  retryable?: boolean;
}

function viewModel(root: ViewNode, meta?: ViewModelMeta): ViewModel {
  return meta === undefined ? { version: 1, root } : { version: 1, root, meta };
}

// --- Konstruktory węzłów widoku ---
function panel(title: string, body?: string): PanelNode {
  const props: PanelProps = body === undefined ? {} : { body };
  return { kind: "panel", title, props };
}

function markdown(text: string): MarkdownNode {
  return { kind: "markdown", props: { text } };
}

function table(columns: TableColumn[], rows: TableCell[][]): TableNode {
  return { kind: "table", props: { columns, rows } };
}

function tree(nodes: TreeItem[]): TreeNode {
  return { kind: "tree", props: { nodes } };
}

function keyValue(entries: KeyValueEntry[]): KeyValueNode {
  return { kind: "keyvalue", props: { entries } };
}

function log(lines: string[], follow?: boolean): LogNode {
  return follow === undefined
    ? { kind: "log", props: { lines } }
    : { kind: "log", props: { lines, follow } };
}

function progress(value: number, total?: number, label?: string): ProgressNode {
  const props: ProgressProps = { value };
  if (total !== undefined) props.total = total;
  if (label !== undefined) props.label = label;
  return { kind: "progress", props };
}

function cards(items: Card[]): CardsNode {
  return { kind: "cards", props: { cards: items } };
}

function diff(hunks: DiffHunk[], path?: string): DiffNode {
  return path === undefined
    ? { kind: "diff", props: { hunks } }
    : { kind: "diff", props: { hunks, path } };
}

function timeline(entries: TimelineEntry[]): TimelineNode {
  return { kind: "timeline", props: { entries } };
}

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
