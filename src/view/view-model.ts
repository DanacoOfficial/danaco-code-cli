// (c) 2026 Danaco Official. All rights reserved.
// Danaco Code
// Version: 1.1.0
//
// Moduł kontraktu `ViewModel`. Odpowiada za zamrożony w wersji 1 model widoku: typy węzłów
// (osiemnaście rodzajów) z właściwościami, model nadrzędny i poprawki. Wspólny dla sektorów.

// --- Wspólne typy, akcje i strumień węzła ---
/** Numer wersji kontraktu widoku; zamrożony na 1, zmiana wersji oznacza nowy kontrakt. */
type ViewVersion = 1;

/** Waga komunikatu węzła, sterująca kolorem i priorytetem w interfejsie. */
type Severity = "info" | "notice" | "warning" | "error" | "success";

/** Rodzaj węzła widoku; wybiera typ właściwościów i sposób renderowania. */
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

/** Tryb strumienia poprawek dla węzła: dołączanie, zastępowanie albo zmiana właściwości. */
type StreamMode = "append" | "replace" | "patch";

/** Powiązanie węzła ze strumieniem poprawek strumieniowych po nazwie kanału. */
interface ViewStream {
  channel: string;
  mode: StreamMode;
}

/** Pola wspólne każdego węzła: identyfikator, tytuł, waga, akcje, strumień i dzieci. */
interface ViewNodeBase {
  id?: string;
  title?: string;
  severity?: Severity;
  actions?: ViewAction[];
  stream?: ViewStream;
  children?: ViewNode[];
}

/** Para klucz–wartość z opcjonalną wagą, używana w listach i kartach. */
interface KeyValueEntry {
  key: string;
  value: string;
  severity?: Severity;
}

// --- Właściwości poszczególnych rodzajów węzłów ---
/** Wyrównanie zawartości kolumny tabeli. */
type TableAlign = "left" | "right" | "center";

/** Opis kolumny tabeli: klucz, etykieta, wyrównanie i szerokość. */
interface TableColumn {
  key: string;
  label: string;
  align?: TableAlign;
  width?: number;
}

/** Bogata komórka tabeli z wagą i opcjonalnym odnośnikiem. */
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

/** Stan sortowania tabeli: kolumna i kierunek. */
interface TableSort {
  column: string;
  direction: "asc" | "desc";
}

/** Właściwości panelu: opcjonalna treść tekstowa pod tytułem. */
interface PanelProps {
  body?: string;
}

/** Właściwości tabeli: kolumny, wiersze oraz opcjonalne stronicowanie i sortowanie. */
interface TableProps {
  columns: TableColumn[];
  rows: TableCell[][];
  page?: TablePage;
  sort?: TableSort;
}

/** Pozycja drzewa: etykieta, szczegół, waga, stan rozwinięcia i dzieci. */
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

/** Karta: tytuł, treść, waga, pola i akcje. */
interface Card {
  title: string;
  id?: string;
  body?: string;
  severity?: Severity;
  fields?: KeyValueEntry[];
  actions?: ViewAction[];
}

/** Właściwości zbioru kart. */
interface CardsProps {
  cards: Card[];
}

/** Rodzaj wiersza diffu: dodany, usunięty albo kontekstowy. */
type DiffLineKind = "add" | "del" | "ctx";

/** Pojedynczy wiersz diffu z rodzajem i treścią. */
interface DiffLine {
  kind: DiffLineKind;
  text: string;
}

/** Sekcja diffu: opcjonalny nagłówek i wiersze. */
interface DiffHunk {
  header?: string;
  lines: DiffLine[];
}

/** Właściwości diffu: sekcje zmian, opcjonalna ścieżka pliku i tryb prezentacji. */
interface DiffProps {
  hunks: DiffHunk[];
  path?: string;
  mode?: "unified" | "split";
}

/** Rodzaj podglądu: obraz, PDF, HTML, dźwięk, wideo albo tekst. */
type PreviewKind = "image" | "pdf" | "html" | "audio" | "video" | "text";

/** Właściwości podglądu: rodzaj oraz źródło jako URI albo tekst, z opcjonalnym rozmiarem. */
interface PreviewProps {
  previewKind: PreviewKind;
  uri?: string;
  text?: string;
  width?: number;
  height?: number;
}

/** Seria danych wykresu: etykieta i punkty. */
interface ChartSeries {
  label: string;
  points: number[];
}

/** Właściwości wykresu: rodzaj, serie i opcjonalne etykiety osi X. */
interface ChartProps {
  chartKind: "line" | "bar" | "area";
  series: ChartSeries[];
  xLabels?: string[];
}

/** Zdarzenie osi czasu: moment, etykieta, waga i szczegół. */
interface TimelineEntry {
  at: number;
  label: string;
  severity?: Severity;
  detail?: string;
}

/** Właściwości osi czasu: lista zdarzeń. */
interface TimelineProps {
  entries: TimelineEntry[];
}

/** Węzeł grafu: identyfikator, etykieta i waga. */
interface GraphNode {
  id: string;
  label: string;
  severity?: Severity;
}

/** Krawędź grafu: źródło, cel i opcjonalna etykieta. */
interface GraphEdge {
  from: string;
  to: string;
  label?: string;
}

/** Właściwości grafu: węzły i krawędzie. */
interface GraphProps {
  nodes: GraphNode[];
  edges: GraphEdge[];
}

/** Właściwości logu: wiersze i opcjonalne podążanie za końcem strumienia. */
interface LogProps {
  lines: string[];
  follow?: boolean;
}

/** Rodzaj pola formularza: tekst, liczba, wartość logiczna, wybór albo sekret. */
type FormFieldKind = "text" | "number" | "boolean" | "select" | "secret";

/** Pole formularza: nazwa, etykieta, rodzaj, wartość, opcje i tryb tylko do odczytu. */
interface FormField {
  name: string;
  label: string;
  fieldKind: FormFieldKind;
  value?: string | number | boolean;
  options?: string[];
  readOnly?: boolean;
}

/** Właściwości formularza: pola i opcjonalna akcja zatwierdzenia. */
interface FormProps {
  fields: FormField[];
  submit?: ViewAction;
}

/** Właściwości postępu: wartość bieżąca, opcjonalna całość i etykieta. */
interface ProgressProps {
  value: number;
  total?: number;
  label?: string;
}

/** Właściwości treści markdown. */
interface MarkdownProps {
  text: string;
}

/** Właściwości listy par klucz–wartość. */
interface KeyValueProps {
  entries: KeyValueEntry[];
}

/** Właściwości podziału: kierunek, panele i opcjonalne proporcje rozmiarów. */
interface SplitProps {
  direction: "horizontal" | "vertical";
  panes: ViewNode[];
  sizes?: number[];
}

/** Zakładka: identyfikator, etykieta i węzeł treści. */
interface Tab {
  id: string;
  label: string;
  body: ViewNode;
}

/** Właściwości zakładek: lista zakładek i opcjonalna aktywna. */
interface TabsProps {
  tabs: Tab[];
  active?: string;
}

/** Właściwości mapy cieplnej: etykiety wierszy i kolumn, wartości oraz opcjonalna paleta. */
interface HeatmapProps {
  rows: string[];
  columns: string[];
  values: number[][];
  palette?: string;
}

/** Właściwości wykresu iskrowego: punkty i opcjonalna etykieta. */
interface SparklineProps {
  points: number[];
  label?: string;
}

// --- Węzły dyskryminowane i model nadrzędny ---
/** Węzeł panelu. */
interface PanelNode extends ViewNodeBase {
  kind: "panel";
  props: PanelProps;
}
/** Węzeł tabeli. */
interface TableNode extends ViewNodeBase {
  kind: "table";
  props: TableProps;
}
/** Węzeł drzewa. */
interface TreeNode extends ViewNodeBase {
  kind: "tree";
  props: TreeProps;
}
/** Węzeł zbioru kart. */
interface CardsNode extends ViewNodeBase {
  kind: "cards";
  props: CardsProps;
}
/** Węzeł diffu. */
interface DiffNode extends ViewNodeBase {
  kind: "diff";
  props: DiffProps;
}
/** Węzeł podglądu. */
interface PreviewNode extends ViewNodeBase {
  kind: "preview";
  props: PreviewProps;
}
/** Węzeł wykresu. */
interface ChartNode extends ViewNodeBase {
  kind: "chart";
  props: ChartProps;
}
/** Węzeł osi czasu. */
interface TimelineNode extends ViewNodeBase {
  kind: "timeline";
  props: TimelineProps;
}
/** Węzeł grafu. */
interface GraphViewNode extends ViewNodeBase {
  kind: "graph";
  props: GraphProps;
}
/** Węzeł logu. */
interface LogNode extends ViewNodeBase {
  kind: "log";
  props: LogProps;
}
/** Węzeł formularza. */
interface FormNode extends ViewNodeBase {
  kind: "form";
  props: FormProps;
}
/** Węzeł postępu. */
interface ProgressNode extends ViewNodeBase {
  kind: "progress";
  props: ProgressProps;
}
/** Węzeł treści markdown. */
interface MarkdownNode extends ViewNodeBase {
  kind: "markdown";
  props: MarkdownProps;
}
/** Węzeł listy par klucz–wartość. */
interface KeyValueNode extends ViewNodeBase {
  kind: "keyvalue";
  props: KeyValueProps;
}
/** Węzeł podziału na panele. */
interface SplitNode extends ViewNodeBase {
  kind: "split";
  props: SplitProps;
}
/** Węzeł zakładek. */
interface TabsNode extends ViewNodeBase {
  kind: "tabs";
  props: TabsProps;
}
/** Węzeł mapy cieplnej. */
interface HeatmapNode extends ViewNodeBase {
  kind: "heatmap";
  props: HeatmapProps;
}
/** Węzeł wykresu iskrowego. */
interface SparklineNode extends ViewNodeBase {
  kind: "sparkline";
  props: SparklineProps;
}

/** Dyskryminowana unia wszystkich węzłów; pole kind wybiera typ właściwościów. */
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

// --- Poprawki strumieniowe ---
/** Rodzaj poprawki: dołożenie, zastąpienie, zmiana właściwości albo usunięcie węzła. */
type ViewPatchOp = "append" | "replace" | "props" | "remove";

/** Patch strumienia: kanał, operacja, cel oraz węzeł albo właściwości zależnie od operacji. */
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
