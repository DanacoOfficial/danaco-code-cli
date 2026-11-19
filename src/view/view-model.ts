// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Kontrakt `ViewModel` zamrożony w wersji 1: osiemnaście rodzajów węzłów, model nadrzędny i
// poprawki; wspólny dla sektorów.

/** Wersja kontraktu widoku; zmiana numeru oznacza nowy kontrakt. */
type ViewVersion = 1;

/** Waga komunikatu węzła, sterująca kolorem i priorytetem w interfejsie. */
type Severity = "info" | "notice" | "warning" | "error" | "success";

/** Rodzaj węzła widoku; wybiera typ właściwości i sposób renderowania. */
type ViewKind =
  | "panel"
  | "table"
  | "tree"
  | "cards"
  | "diff"
  | "preview"
  | "chart"
  | "timeline"
  | "graph"
  | "log"
  | "form"
  | "progress"
  | "markdown"
  | "keyvalue"
  | "split"
  | "tabs"
  | "heatmap"
  | "sparkline";

/** Intencja akcji, wpływająca na wygląd przycisku (główna, niebezpieczna, neutralna). */
type ActionIntent = "primary" | "danger" | "neutral";

/** Akcja operatora osadzona w węźle; może wskazywać narzędzie i jego argumenty. */
interface ViewAction {
  id: string;
  label: string;
  intent?: ActionIntent;
  tool?: string;
  args?: Record<string, unknown>;
}

/** Tryb strumienia poprawek: dołączanie, zastępowanie albo zmiana właściwości. */
type StreamMode = "append" | "replace" | "patch";

/** Powiązanie węzła ze strumieniem poprawek po nazwie kanału. */
interface ViewStream {
  channel: string;
  mode: StreamMode;
}

/** Pola wspólne każdego węzła. */
interface ViewNodeBase {
  id?: string;
  title?: string;
  severity?: Severity;
  actions?: ViewAction[];
  stream?: ViewStream;
  children?: ViewNode[];
}

interface KeyValueEntry {
  key: string;
  value: string;
  severity?: Severity;
}

type TableAlign = "left" | "right" | "center";

interface TableColumn {
  key: string;
  label: string;
  align?: TableAlign;
  width?: number;
}

interface TableRichCell {
  text: string;
  severity?: Severity;
  href?: string;
}

/** Komórka tabeli: wartość prosta, null albo komórka bogata. */
type TableCell = string | number | boolean | null | TableRichCell;

/** Stan stronicowania tabeli: indeks strony, rozmiar i liczba wszystkich wierszy. */
interface TablePage {
  index: number;
  size: number;
  total: number;
}

interface TableSort {
  column: string;
  direction: "asc" | "desc";
}

interface PanelProps {
  body?: string;
}

interface TableProps {
  columns: TableColumn[];
  rows: TableCell[][];
  page?: TablePage;
  sort?: TableSort;
}

interface TreeItem {
  id: string;
  label: string;
  detail?: string;
  severity?: Severity;
  expanded?: boolean;
  children?: TreeItem[];
}

/** Właściwości drzewa: pozycje i opcjonalny limit głębokości renderowania. */
interface TreeProps {
  nodes: TreeItem[];
  maxDepth?: number;
}

interface Card {
  title: string;
  id?: string;
  body?: string;
  severity?: Severity;
  fields?: KeyValueEntry[];
  actions?: ViewAction[];
}

interface CardsProps {
  cards: Card[];
}

type DiffLineKind = "add" | "del" | "ctx";

interface DiffLine {
  kind: DiffLineKind;
  text: string;
}

interface DiffHunk {
  header?: string;
  lines: DiffLine[];
}

interface DiffProps {
  hunks: DiffHunk[];
  path?: string;
  mode?: "unified" | "split";
}

type PreviewKind = "image" | "pdf" | "html" | "audio" | "video" | "text";

interface PreviewProps {
  previewKind: PreviewKind;
  uri?: string;
  text?: string;
  width?: number;
  height?: number;
}

interface ChartSeries {
  label: string;
  points: number[];
}

interface ChartProps {
  chartKind: "line" | "bar" | "area";
  series: ChartSeries[];
  xLabels?: string[];
}

interface TimelineEntry {
  at: number;
  label: string;
  severity?: Severity;
  detail?: string;
}

interface TimelineProps {
  entries: TimelineEntry[];
}

interface GraphNode {
  id: string;
  label: string;
  severity?: Severity;
}

interface GraphEdge {
  from: string;
  to: string;
  label?: string;
}

interface GraphProps {
  nodes: GraphNode[];
  edges: GraphEdge[];
}

interface LogProps {
  lines: string[];
  follow?: boolean;
}

type FormFieldKind = "text" | "number" | "boolean" | "select" | "secret";

interface FormField {
  name: string;
  label: string;
  fieldKind: FormFieldKind;
  value?: string | number | boolean;
  options?: string[];
  readOnly?: boolean;
}

interface FormProps {
  fields: FormField[];
  submit?: ViewAction;
}

interface ProgressProps {
  value: number;
  total?: number;
  label?: string;
}

interface MarkdownProps {
  text: string;
}

interface KeyValueProps {
  entries: KeyValueEntry[];
}

interface SplitProps {
  direction: "horizontal" | "vertical";
  panes: ViewNode[];
  sizes?: number[];
}

interface Tab {
  id: string;
  label: string;
  body: ViewNode;
}

interface TabsProps {
  tabs: Tab[];
  active?: string;
}

interface HeatmapProps {
  rows: string[];
  columns: string[];
  values: number[][];
  palette?: string;
}

interface SparklineProps {
  points: number[];
  label?: string;
}

interface PanelNode extends ViewNodeBase {
  kind: "panel";
  props: PanelProps;
}
interface TableNode extends ViewNodeBase {
  kind: "table";
  props: TableProps;
}
interface TreeNode extends ViewNodeBase {
  kind: "tree";
  props: TreeProps;
}
interface CardsNode extends ViewNodeBase {
  kind: "cards";
  props: CardsProps;
}
interface DiffNode extends ViewNodeBase {
  kind: "diff";
  props: DiffProps;
}
interface PreviewNode extends ViewNodeBase {
  kind: "preview";
  props: PreviewProps;
}
interface ChartNode extends ViewNodeBase {
  kind: "chart";
  props: ChartProps;
}
interface TimelineNode extends ViewNodeBase {
  kind: "timeline";
  props: TimelineProps;
}
interface GraphViewNode extends ViewNodeBase {
  kind: "graph";
  props: GraphProps;
}
interface LogNode extends ViewNodeBase {
  kind: "log";
  props: LogProps;
}
interface FormNode extends ViewNodeBase {
  kind: "form";
  props: FormProps;
}
interface ProgressNode extends ViewNodeBase {
  kind: "progress";
  props: ProgressProps;
}
interface MarkdownNode extends ViewNodeBase {
  kind: "markdown";
  props: MarkdownProps;
}
interface KeyValueNode extends ViewNodeBase {
  kind: "keyvalue";
  props: KeyValueProps;
}
interface SplitNode extends ViewNodeBase {
  kind: "split";
  props: SplitProps;
}
interface TabsNode extends ViewNodeBase {
  kind: "tabs";
  props: TabsProps;
}
interface HeatmapNode extends ViewNodeBase {
  kind: "heatmap";
  props: HeatmapProps;
}
interface SparklineNode extends ViewNodeBase {
  kind: "sparkline";
  props: SparklineProps;
}

/** Dyskryminowana unia wszystkich węzłów; pole kind wybiera typ właściwości. */
type ViewNode =
  | PanelNode
  | TableNode
  | TreeNode
  | CardsNode
  | DiffNode
  | PreviewNode
  | ChartNode
  | TimelineNode
  | GraphViewNode
  | LogNode
  | FormNode
  | ProgressNode
  | MarkdownNode
  | KeyValueNode
  | SplitNode
  | TabsNode
  | HeatmapNode
  | SparklineNode;

/** Metadane modelu: źródło, numer tury i moment utworzenia. */
interface ViewModelMeta {
  source?: string;
  turn?: number;
  createdAtMs?: number;
}

/** Model nadrzędny widoku: wersja kontraktu, korzeń i opcjonalne metadane. */
interface ViewModel {
  version: ViewVersion;
  root: ViewNode;
  meta?: ViewModelMeta;
}

/** Rodzaj poprawki: dołożenie, zastąpienie, zmiana właściwości albo usunięcie węzła. */
type ViewPatchOp = "append" | "replace" | "props" | "remove";

/** Poprawka strumienia: kanał, operacja, cel oraz węzeł albo właściwości zależnie od operacji. */
interface ViewPatch {
  channel: string;
  op: ViewPatchOp;
  targetId?: string;
  node?: ViewNode;
  props?: Record<string, unknown>;
}

export type {
  ViewVersion,
  Severity,
  ViewKind,
  ActionIntent,
  ViewAction,
  StreamMode,
  ViewStream,
  ViewNodeBase,
  KeyValueEntry,
  TableAlign,
  TableColumn,
  TableRichCell,
  TableCell,
  TablePage,
  TableSort,
  PanelProps,
  TableProps,
  TreeItem,
  TreeProps,
  Card,
  CardsProps,
  DiffLineKind,
  DiffLine,
  DiffHunk,
  DiffProps,
  PreviewKind,
  PreviewProps,
  ChartSeries,
  ChartProps,
  TimelineEntry,
  TimelineProps,
  GraphNode,
  GraphEdge,
  GraphProps,
  LogProps,
  FormFieldKind,
  FormField,
  FormProps,
  ProgressProps,
  MarkdownProps,
  KeyValueProps,
  SplitProps,
  Tab,
  TabsProps,
  HeatmapProps,
  SparklineProps,
  PanelNode,
  TableNode,
  TreeNode,
  CardsNode,
  DiffNode,
  PreviewNode,
  ChartNode,
  TimelineNode,
  GraphViewNode,
  LogNode,
  FormNode,
  ProgressNode,
  MarkdownNode,
  KeyValueNode,
  SplitNode,
  TabsNode,
  HeatmapNode,
  SparklineNode,
  ViewNode,
  ViewModelMeta,
  ViewModel,
  ViewPatchOp,
  ViewPatch,
};
