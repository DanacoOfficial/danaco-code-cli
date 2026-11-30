// Copyright (c) 2026 Danaco Official | Danaco Holding Group Sp. z o.o. All rights reserved.
// Use is subject to license terms: see the LICENSE file or https://www.danaco-group.pl
// https://github.com/DanacoOfficial | support@danaco-group.pl
// -----------------------------------------------------------------------------
// Moduł: view/view-model (sektor view Danaco Code).
// Odpowiedzialność: moduł definiuje kontrakt modelu widoku zamrożony w wersji pierwszej.
//   Obejmuje osiemnaście rodzajów węzłów prezentacji, model nadrzędny z metadanymi oraz
//   poprawki strumienia widoku opisujące przyrostowe zmiany modelu. Kontrakt jest wspólny
//   dla sektorów produktu i stanowi jedyne źródło prawdy dla struktur przekazywanych
//   między warstwą budującą widok a warstwą prezentacji.
// Zależności: moduł nie korzysta z zależności zewnętrznych; udostępnia wyłącznie typy.
// Autor: Danaco Official — Danaco Agent.
// Wersja: 1.1.0.
// Licencja: oprogramowanie własnościowe Danaco Code.
// -----------------------------------------------------------------------------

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

/** Pojedynczy wpis pary klucz–wartość z opcjonalną wagą komunikatu. */
interface KeyValueEntry {
  key: string;
  value: string;
  severity?: Severity;
}

/** Wyrównanie zawartości kolumny tabeli. */
type TableAlign = "left" | "right" | "center";

/** Definicja kolumny tabeli: klucz, etykieta oraz opcjonalne wyrównanie i szerokość. */
interface TableColumn {
  key: string;
  label: string;
  align?: TableAlign;
  width?: number;
}

/** Bogata komórka tabeli: tekst z opcjonalną wagą komunikatu i odnośnikiem. */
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

/** Stan sortowania tabeli: kolumna sortująca oraz kierunek sortowania. */
interface TableSort {
  column: string;
  direction: "asc" | "desc";
}

/** Właściwości panelu: opcjonalna treść tekstowa. */
interface PanelProps {
  body?: string;
}

/** Właściwości tabeli: kolumny, wiersze oraz opcjonalny stan stronicowania i sortowania. */
interface TableProps {
  columns: TableColumn[];
  rows: TableCell[][];
  page?: TablePage;
  sort?: TableSort;
}

/** Pozycja drzewa: identyfikator, etykieta, szczegóły, waga, stan rozwinięcia i potomkowie. */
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

/** Karta prezentacji: tytuł, treść, waga, pola oraz akcje operatora. */
interface Card {
  title: string;
  id?: string;
  body?: string;
  severity?: Severity;
  fields?: KeyValueEntry[];
  actions?: ViewAction[];
}

/** Właściwości zbioru kart: lista kart prezentacji. */
interface CardsProps {
  cards: Card[];
}

/** Rodzaj wiersza różnicy: dodanie, usunięcie albo wiersz kontekstu. */
type DiffLineKind = "add" | "del" | "ctx";

/** Wiersz różnicy: rodzaj zmiany oraz treść wiersza. */
interface DiffLine {
  kind: DiffLineKind;
  text: string;
}

/** Fragment różnicy: opcjonalny nagłówek oraz wiersze zmian. */
interface DiffHunk {
  header?: string;
  lines: DiffLine[];
}

/** Właściwości różnicy: fragmenty zmian, opcjonalna ścieżka pliku oraz tryb prezentacji. */
interface DiffProps {
  hunks: DiffHunk[];
  path?: string;
  mode?: "unified" | "split";
}

/** Rodzaj zawartości podglądu: obraz, dokument PDF, dokument HTML, dźwięk, obraz ruchomy albo tekst. */
type PreviewKind = "image" | "pdf" | "html" | "audio" | "video" | "text";

/** Właściwości podglądu: rodzaj zawartości, adres źródła albo tekst oraz wymiary. */
interface PreviewProps {
  previewKind: PreviewKind;
  uri?: string;
  text?: string;
  width?: number;
  height?: number;
}

/** Seria danych wykresu: etykieta oraz wartości punktów. */
interface ChartSeries {
  label: string;
  points: number[];
}

/** Właściwości wykresu: rodzaj wykresu, serie danych oraz opcjonalne etykiety osi odciętych. */
interface ChartProps {
  chartKind: "line" | "bar" | "area";
  series: ChartSeries[];
  xLabels?: string[];
}

/** Wpis osi czasu: znacznik czasu, etykieta, waga oraz opcjonalne szczegóły. */
interface TimelineEntry {
  at: number;
  label: string;
  severity?: Severity;
  detail?: string;
}

/** Właściwości osi czasu: lista wpisów zdarzeń. */
interface TimelineProps {
  entries: TimelineEntry[];
}

/** Wierzchołek grafu: identyfikator, etykieta oraz opcjonalna waga. */
interface GraphNode {
  id: string;
  label: string;
  severity?: Severity;
}

/** Krawędź grafu: wierzchołek źródłowy, docelowy oraz opcjonalna etykieta. */
interface GraphEdge {
  from: string;
  to: string;
  label?: string;
}

/** Właściwości grafu: wierzchołki oraz krawędzie. */
interface GraphProps {
  nodes: GraphNode[];
  edges: GraphEdge[];
}

/** Właściwości dziennika: wiersze tekstu oraz znacznik podążania za końcem dziennika. */
interface LogProps {
  lines: string[];
  follow?: boolean;
}

/** Rodzaj pola formularza: tekst, liczba, wartość logiczna, wybór albo pole poufne. */
type FormFieldKind = "text" | "number" | "boolean" | "select" | "secret";

/** Pole formularza: nazwa, etykieta, rodzaj, wartość, opcje oraz znacznik tylko do odczytu. */
interface FormField {
  name: string;
  label: string;
  fieldKind: FormFieldKind;
  value?: string | number | boolean;
  options?: string[];
  readOnly?: boolean;
}

/** Właściwości formularza: pola oraz opcjonalna akcja zatwierdzenia. */
interface FormProps {
  fields: FormField[];
  submit?: ViewAction;
}

/** Właściwości wskaźnika postępu: wartość bieżąca, wartość docelowa oraz etykieta. */
interface ProgressProps {
  value: number;
  total?: number;
  label?: string;
}

/** Właściwości węzła Markdown: tekst źródłowy. */
interface MarkdownProps {
  text: string;
}

/** Właściwości par klucz–wartość: lista wpisów. */
interface KeyValueProps {
  entries: KeyValueEntry[];
}

/** Właściwości podziału: kierunek, panele składowe oraz opcjonalne proporcje rozmiarów. */
interface SplitProps {
  direction: "horizontal" | "vertical";
  panes: ViewNode[];
  sizes?: number[];
}

/** Zakładka: identyfikator, etykieta oraz węzeł treści. */
interface Tab {
  id: string;
  label: string;
  body: ViewNode;
}

/** Właściwości zakładek: lista zakładek oraz opcjonalny identyfikator zakładki aktywnej. */
interface TabsProps {
  tabs: Tab[];
  active?: string;
}

/** Właściwości mapy ciepła: etykiety wierszy i kolumn, wartości oraz opcjonalna paleta. */
interface HeatmapProps {
  rows: string[];
  columns: string[];
  values: number[][];
  palette?: string;
}

/** Właściwości wykresu iskrowego: punkty danych oraz opcjonalna etykieta. */
interface SparklineProps {
  points: number[];
  label?: string;
}

/** Węzeł panelu prezentujący tytuł i opcjonalną treść. */
interface PanelNode extends ViewNodeBase {
  kind: "panel";
  props: PanelProps;
}
/** Węzeł tabeli prezentujący dane w kolumnach i wierszach. */
interface TableNode extends ViewNodeBase {
  kind: "table";
  props: TableProps;
}
/** Węzeł drzewa prezentujący hierarchiczny wykaz pozycji. */
interface TreeNode extends ViewNodeBase {
  kind: "tree";
  props: TreeProps;
}
/** Węzeł zbioru kart prezentujący niezależne karty. */
interface CardsNode extends ViewNodeBase {
  kind: "cards";
  props: CardsProps;
}
/** Węzeł różnicy prezentujący zmiany w postaci fragmentów. */
interface DiffNode extends ViewNodeBase {
  kind: "diff";
  props: DiffProps;
}
/** Węzeł podglądu prezentujący zawartość multimedialną albo tekstową. */
interface PreviewNode extends ViewNodeBase {
  kind: "preview";
  props: PreviewProps;
}
/** Węzeł wykresu prezentujący serie danych liczbowych. */
interface ChartNode extends ViewNodeBase {
  kind: "chart";
  props: ChartProps;
}
/** Węzeł osi czasu prezentujący uporządkowane zdarzenia. */
interface TimelineNode extends ViewNodeBase {
  kind: "timeline";
  props: TimelineProps;
}
/** Węzeł grafu prezentujący wierzchołki i krawędzie. */
interface GraphViewNode extends ViewNodeBase {
  kind: "graph";
  props: GraphProps;
}
/** Węzeł dziennika prezentujący wiersze tekstu. */
interface LogNode extends ViewNodeBase {
  kind: "log";
  props: LogProps;
}
/** Węzeł formularza prezentujący pola wejściowe i akcję zatwierdzenia. */
interface FormNode extends ViewNodeBase {
  kind: "form";
  props: FormProps;
}
/** Węzeł wskaźnika postępu prezentujący wartość bieżącą i docelową. */
interface ProgressNode extends ViewNodeBase {
  kind: "progress";
  props: ProgressProps;
}
/** Węzeł prezentujący tekst w formacie Markdown. */
interface MarkdownNode extends ViewNodeBase {
  kind: "markdown";
  props: MarkdownProps;
}
/** Węzeł par klucz–wartość prezentujący wykaz atrybutów. */
interface KeyValueNode extends ViewNodeBase {
  kind: "keyvalue";
  props: KeyValueProps;
}
/** Węzeł podziału prezentujący panele składowe w układzie poziomym albo pionowym. */
interface SplitNode extends ViewNodeBase {
  kind: "split";
  props: SplitProps;
}
/** Węzeł zakładek prezentujący wymienne panele treści. */
interface TabsNode extends ViewNodeBase {
  kind: "tabs";
  props: TabsProps;
}
/** Węzeł mapy ciepła prezentujący wartości w siatce wierszy i kolumn. */
interface HeatmapNode extends ViewNodeBase {
  kind: "heatmap";
  props: HeatmapProps;
}
/** Węzeł wykresu iskrowego prezentujący zwięzły przebieg wartości. */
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

// -----------------------------------------------------------------------------
// (c) 2026 Danaco Official. Wszelkie prawa zastrzeżone.
// Oprogramowanie własnościowe Danaco Code; kopiowanie, redystrybucja oraz
// modyfikacja wymagają pisemnej zgody Danaco Holding Group Sp. z o.o.
// Kontakt wsparcia: support@danaco-group.pl.
// Koniec pliku.
// -----------------------------------------------------------------------------
